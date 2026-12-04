import { randomUUID } from "node:crypto";
import {
  type BuilderPlanStep,
  type BuilderStateSnapshot,
  type DiagnosticItem,
  normalizePathSlashes,
  type StartBuilderTaskRequest,
} from "@picode/protocol";
import type { PiSessionHost } from "./session-host.js";
import type { TelemetryStore } from "./telemetry.js";

const DEFAULT_MAX_SELF_HEAL_ITERATIONS = 4;

export interface BuilderOrchestratorOptions {
  host: PiSessionHost;
  runDiagnostics: (targetFiles?: readonly string[]) => Promise<DiagnosticItem[]>;
  getModifiedFiles?: () => readonly string[];
  onStateChange?: (snapshot: BuilderStateSnapshot) => void;
  telemetryStore?: TelemetryStore;
}

/**
 * Parse `<plan>...</plan>` or markdown checklist steps emitted by Builder mode into UI plan steps.
 */
export function extractBuilderPlanSteps(assistantText: string): BuilderPlanStep[] {
  const planMatch = assistantText.match(/<plan>([\s\S]*?)<\/plan>/i);
  const block = planMatch?.[1] ?? assistantText;
  const steps: BuilderPlanStep[] = [];

  for (const rawLine of block.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^(?:[-*]|\d+[.)])\s+(?:\[[ xX]?\]\s*)?(.+)$/);
    const title = match?.[1]?.trim();
    if (title && title.length >= 3 && steps.length < 8) {
      steps.push({
        id: `step-${steps.length + 1}`,
        title: title.slice(0, 100),
        status: "done",
      });
    }
  }

  return steps;
}

function formatDiagnosticError(item: DiagnosticItem): string {
  const code =
    item.code !== undefined ? ` [${item.source} ${String(item.code)}]` : ` [${item.source}]`;
  return `- ${normalizePathSlashes(item.file)}:${item.line}:${item.column}${code}: ${item.message}`;
}

function cloneSnapshot(state: BuilderStateSnapshot): BuilderStateSnapshot {
  return {
    ...state,
    modifiedFiles: [...state.modifiedFiles],
    planSteps: state.planSteps.map((s) => ({ ...s })),
  };
}

/**
 * Coordinates Builder / SOLO multi-step execution and automatic LSP / CLI diagnostics
 * self-healing turns with a deterministic `maxIterations` circuit-breaker.
 */
export class BuilderOrchestrator {
  private readonly host: PiSessionHost;
  private readonly runDiagnostics: BuilderOrchestratorOptions["runDiagnostics"];
  private readonly getModifiedFiles?: BuilderOrchestratorOptions["getModifiedFiles"];
  private readonly onStateChange?: (snapshot: BuilderStateSnapshot) => void;
  private readonly telemetryStore?: TelemetryStore;

  private state: BuilderStateSnapshot = {
    taskId: null,
    active: false,
    goal: "",
    status: "idle",
    iteration: 0,
    maxIterations: DEFAULT_MAX_SELF_HEAL_ITERATIONS,
    modifiedFiles: [],
    remainingErrorCount: 0,
    planSteps: [],
  };

  private stopped = false;
  private activePromise: Promise<BuilderStateSnapshot> | null = null;

  constructor(options: BuilderOrchestratorOptions) {
    this.host = options.host;
    this.runDiagnostics = options.runDiagnostics;
    this.getModifiedFiles = options.getModifiedFiles;
    this.onStateChange = options.onStateChange;
    this.telemetryStore = options.telemetryStore;
  }

  getSnapshot(): BuilderStateSnapshot {
    return cloneSnapshot(this.state);
  }

  private publish(patch: Partial<BuilderStateSnapshot>): void {
    this.state = {
      ...this.state,
      ...patch,
      modifiedFiles: patch.modifiedFiles ? [...patch.modifiedFiles] : this.state.modifiedFiles,
      planSteps: patch.planSteps ? patch.planSteps.map((s) => ({ ...s })) : this.state.planSteps,
    };
    this.onStateChange?.(this.getSnapshot());
  }

  async stop(): Promise<BuilderStateSnapshot> {
    this.stopped = true;
    await this.host.abort().catch(() => undefined);
    if (this.state.active) {
      const updatedSteps = this.state.planSteps.map((step) =>
        step.status === "in_progress" ? { ...step, status: "failed" as const } : step,
      );
      this.publish({
        active: false,
        status: "stopped",
        planSteps: updatedSteps,
        summary: "Builder / SOLO task stopped by user.",
      });
    }
    return this.getSnapshot();
  }

  async startTask(req: StartBuilderTaskRequest): Promise<BuilderStateSnapshot> {
    if (this.state.active && this.activePromise) {
      await this.stop();
      await this.activePromise.catch(() => undefined);
    }

    const maxIterations = Math.max(1, req.maxIterations ?? DEFAULT_MAX_SELF_HEAL_ITERATIONS);
    const taskId = `builder-${randomUUID().slice(0, 8)}`;
    this.stopped = false;

    const initialSteps: BuilderPlanStep[] = [
      { id: "plan", title: "Analyze goal & inspect context", status: "in_progress" },
      { id: "implement", title: "Implement workspace changes", status: "pending" },
      { id: "verify", title: "Verify diagnostics & self-heal", status: "pending" },
    ];

    this.publish({
      taskId,
      active: true,
      goal: req.prompt.trim(),
      status: "planning",
      iteration: 1,
      maxIterations,
      modifiedFiles: [],
      remainingErrorCount: 0,
      planSteps: initialSteps,
      summary: undefined,
    });

    const runPromise = this.executeLoop(req, maxIterations);
    this.activePromise = runPromise;
    try {
      return await runPromise;
    } finally {
      if (this.activePromise === runPromise) {
        this.activePromise = null;
      }
    }
  }

  private async executeLoop(
    req: StartBuilderTaskRequest,
    maxIterations: number,
  ): Promise<BuilderStateSnapshot> {
    const touchedFiles = new Set<string>();
    const pendingToolPaths = new Map<string, string>();
    let streamedAssistantText = "";
    const unsubEvents = this.host.subscribeEvents((event) => {
      if (event.type === "text_delta") {
        streamedAssistantText += event.delta;
      } else if (
        event.type === "tool_start" &&
        (event.toolName === "write" || event.toolName === "edit") &&
        event.argsPreview
      ) {
        try {
          const parsed = JSON.parse(event.argsPreview) as { path?: unknown };
          if (typeof parsed.path === "string" && parsed.path.trim()) {
            pendingToolPaths.set(event.toolCallId, normalizePathSlashes(parsed.path));
          }
        } catch {
          // Ignore non-JSON truncated previews; regex fallback handles simple quoted path fields.
          const pathMatch = event.argsPreview.match(/"path"\s*:\s*"([^"]+)"/);
          if (pathMatch?.[1]) {
            pendingToolPaths.set(event.toolCallId, normalizePathSlashes(pathMatch[1]));
          }
        }
      } else if (event.type === "tool_end") {
        const trackedPath = pendingToolPaths.get(event.toolCallId);
        pendingToolPaths.delete(event.toolCallId);
        if (!event.isError && trackedPath) {
          touchedFiles.add(trackedPath);
        }
      }
    });

    this.host.setTelemetryMode("builder");
    try {
      const builderPrompt = [
        "[Pi-Code Builder / SOLO Mode]",
        "Start with a concise <plan> numbered list (2-5 steps), then immediately apply changes with tools.",
        "User task:",
        req.prompt.trim(),
      ].join("\n");

      this.publish({
        status: "executing",
        planSteps: [
          { id: "plan", title: "Analyze goal & inspect context", status: "done" },
          { id: "implement", title: "Implement workspace changes", status: "in_progress" },
          { id: "verify", title: "Verify diagnostics & self-heal", status: "pending" },
        ],
      });

      await this.host.sendPromptAndWait({
        text: builderPrompt,
        mode: "prompt",
        ...(req.images ? { images: req.images } : {}),
        ...(req.attachments ? { attachments: req.attachments } : {}),
      });

      const parsedSteps = extractBuilderPlanSteps(streamedAssistantText);
      const baseSteps: BuilderPlanStep[] =
        parsedSteps.length > 0
          ? parsedSteps
          : [
              { id: "plan", title: "Analyze goal & inspect context", status: "done" },
              { id: "implement", title: "Implement workspace changes", status: "done" },
            ];

      const collectAllTouched = (): string[] => {
        for (const f of this.getModifiedFiles?.() ?? []) {
          touchedFiles.add(normalizePathSlashes(f));
        }
        return [...touchedFiles];
      };

      for (let round = 1; round <= maxIterations; round++) {
        if (this.stopped) {
          return this.getSnapshot();
        }

        const modifiedList = collectAllTouched();
        this.publish({
          status: "verifying",
          iteration: round,
          modifiedFiles: modifiedList,
          planSteps: [
            ...baseSteps,
            {
              id: `verify-${round}`,
              title: `Run LSP/CLI diagnostics (round ${round}/${maxIterations})`,
              status: "in_progress",
            },
          ],
        });

        const diagnostics = await this.runDiagnostics(modifiedList);
        if (this.stopped) {
          return this.getSnapshot();
        }

        const errors = diagnostics.filter((item) => item.severity === "error");
        if (errors.length === 0) {
          if (round > 1) {
            this.telemetryStore?.recordOutcome("builder_heal_success", 1);
          }
          this.publish({
            active: false,
            status: "completed",
            iteration: round,
            modifiedFiles: modifiedList,
            remainingErrorCount: 0,
            planSteps: [
              ...baseSteps,
              {
                id: "verify-pass",
                title: "Diagnostics verified (0 errors)",
                status: "done",
              },
            ],
            summary: `Completed cleanly with 0 diagnostics errors after ${round} verification pass(es).`,
          });
          return this.getSnapshot();
        }

        if (round >= maxIterations) {
          this.publish({
            active: false,
            status: "failed",
            iteration: round,
            modifiedFiles: modifiedList,
            remainingErrorCount: errors.length,
            planSteps: [
              ...baseSteps,
              {
                id: `verify-limit`,
                title: `Circuit breaker reached (${errors.length} error(s) remaining)`,
                status: "failed",
              },
            ],
            summary: `Circuit-breaker stopped Builder after ${maxIterations} self-heal pass(es): ${errors.length} error(s) remain.`,
          });
          return this.getSnapshot();
        }

        const nextRound = round + 1;
        this.telemetryStore?.recordOutcome("builder_heal_attempt", 1);
        this.publish({
          status: "healing",
          iteration: nextRound,
          modifiedFiles: modifiedList,
          remainingErrorCount: errors.length,
          planSteps: [
            ...baseSteps,
            {
              id: `heal-${nextRound}`,
              title: `Self-heal ${errors.length} diagnostics error(s) (round ${nextRound}/${maxIterations})`,
              status: "in_progress",
            },
          ],
        });

        const errorLines = errors.slice(0, 15).map(formatDiagnosticError).join("\n");
        const healPrompt = [
          `[Builder Auto Self-Heal Round ${nextRound}/${maxIterations}]`,
          `Verification detected ${errors.length} compiler/LSP error(s). Fix them directly in the workspace without removing intended behavior:`,
          errorLines,
        ].join("\n");

        await this.host.sendPromptAndWait({
          text: healPrompt,
          mode: "prompt",
        });
      }

      return this.getSnapshot();
    } catch (err) {
      if (!this.stopped) {
        this.publish({
          active: false,
          status: "failed",
          summary: err instanceof Error ? err.message : String(err),
        });
      }
      return this.getSnapshot();
    } finally {
      this.host.setTelemetryMode("chat");
      unsubEvents();
    }
  }
}
