import { homedir } from "node:os";
import { join } from "node:path";
import {
  type AgentSession,
  type AgentSessionEvent,
  type AgentSessionRuntime,
  type CreateAgentSessionRuntimeFactory,
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  createMcpExtension,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import {
  type AgentPermissionMode,
  type AgentPromptRequest,
  type AgentPromptResponse,
  type AgentStateSnapshot,
  type AgentStreamEvent,
  type ForkSessionRequest,
  type InlineEditRequest,
  type InlineEditResponse,
  type McpStateSnapshot,
  normalizeThinkingLevel,
  type SessionBranchMessage,
  type SessionTreeNodeItem,
  type SessionTreeSnapshot,
  THINKING_LEVEL_ORDER,
  type ThinkingLevel,
  type TraceRunMode,
  type UpdateAgentConfigRequest,
} from "@picode/protocol";
import { runPiInlineEdit } from "./inline-edit.js";
import { createCompactAnchorExtension } from "./inline-extensions/compact-anchor.js";
import { createMcpPolicyExtension } from "./inline-extensions/mcp-policy.js";
import { createRulesInjectorExtension } from "./inline-extensions/rules-injector.js";
import {
  createSafetyGuardExtension,
  type FileMutationHookEvent,
  type FileMutationResultHookEvent,
  type SafetyApprovalRequest,
} from "./inline-extensions/safety-guard.js";
import { McpConfigService } from "./mcp-service.js";
import type { SettingsCenterService } from "./settings-service.js";
import { abortSessionRun, dispatchSessionInput } from "./steering-adapter.js";
import type { TelemetryStore } from "./telemetry.js";

const DELTA_BATCH_MS = 16;
const MAX_PREVIEW_CHARS = 2000;

function extractEntryMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const textParts: string[] = [];
  const toolNames: string[] = [];
  for (const part of content) {
    if (!part || typeof part !== "object" || !("type" in part)) continue;
    const record = part as { type?: unknown; text?: unknown; name?: unknown };
    if (record.type === "text" && typeof record.text === "string" && record.text.trim()) {
      textParts.push(record.text);
    } else if (record.type === "toolCall" && typeof record.name === "string") {
      toolNames.push(record.name);
    }
  }
  if (textParts.length > 0) return textParts.join("\n");
  if (toolNames.length > 0) return `[Tool call: ${toolNames.join(", ")}]`;
  return "";
}

function summarizeTreeNode(entry: { type: string; message?: unknown; summary?: string }): {
  visible: boolean;
  role?: "user" | "assistant";
  preview: string;
} {
  if (entry.type === "message" && entry.message && typeof entry.message === "object") {
    const msg = entry.message as { role?: unknown; content?: unknown };
    if (msg.role === "user" || msg.role === "assistant") {
      const text = extractEntryMessageText(msg.content);
      return {
        visible: true,
        role: msg.role,
        preview: truncatePreview(text || `(${msg.role})`, 140),
      };
    }
    return { visible: false, preview: "" };
  }
  if (entry.type === "compaction") {
    return { visible: true, preview: truncatePreview(entry.summary || "Context Compaction", 140) };
  }
  if (entry.type === "branch_summary") {
    return { visible: true, preview: truncatePreview(entry.summary || "Branch Summary", 140) };
  }
  return { visible: false, preview: "" };
}

export interface PiSessionHostOptions {
  settingsService: SettingsCenterService;
  agentDir: string;
  cwd?: string;
  onEvent?: (event: AgentStreamEvent) => void;
  onBeforeFileMutation?: (
    event: FileMutationHookEvent & { sessionId: string },
  ) => void | Promise<void>;
  onAfterFileMutation?: (
    event: FileMutationResultHookEvent & { sessionId: string },
  ) => void | Promise<void>;
  onRunStarting?: (event: { sessionId: string; promptText: string }) => void | Promise<void>;
  /** Dynamic getter for open editor relative paths used for `.picode/rules` glob matching. */
  getOpenFiles?: () => readonly string[];
  /** Dynamic getter for formatted active workspace diagnostics (`@problems`). */
  getProblemsSummary?: () => string | undefined;
  /** Optional diagnostics lookup attached immediately after write/edit tool calls. */
  getAfterMutationDiagnostics?: (
    relPath: string,
  ) => Promise<string | undefined> | string | undefined;
  /** Dynamic getter for extra compaction anchors (pending ChangeSet files, active targets). */
  getWorkspaceAnchors?: () => readonly string[];
  /** Optional WASM SQLite telemetry store recording run/span waterfall & token usage metrics. */
  telemetryStore?: TelemetryStore;
}

interface PendingApprovalEntry {
  sessionId: string;
  toolCallId: string;
  resolve: (approved: boolean) => void;
}

function truncatePreview(text: string, maxChars = MAX_PREVIEW_CHARS): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars)}\n... [truncated]`;
}

function summarizeArgs(args: unknown): string | undefined {
  if (args === undefined || args === null) return undefined;
  try {
    const serialized = typeof args === "string" ? args : JSON.stringify(args);
    return truncatePreview(serialized, 240);
  } catch {
    return undefined;
  }
}

function extractToolResultPreview(result: unknown): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return undefined;
  const textParts = content
    .filter(
      (part): part is { type: "text"; text: string } =>
        Boolean(part) &&
        typeof part === "object" &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string",
    )
    .map((part) => part.text);
  if (textParts.length === 0) return undefined;
  return truncatePreview(textParts.join("\n"));
}

function extractActiveSupportedThinkingLevels(session: AgentSession): ThinkingLevel[] {
  const model = session.model;
  if (!model) {
    return [...THINKING_LEVEL_ORDER];
  }
  const available = new Set<string>(session.getAvailableThinkingLevels());
  const ordered = THINKING_LEVEL_ORDER.filter((level) => available.has(level));
  if (ordered.length > 0) {
    return [...ordered];
  }
  return model.reasoning ? ["off", "minimal", "low", "medium", "high"] : ["off"];
}

export class PiSessionHost {
  private readonly settingsService: SettingsCenterService;
  private readonly agentDir: string;
  private cwd: string;
  private readonly onEvent?: (event: AgentStreamEvent) => void;
  private readonly onBeforeFileMutation?: PiSessionHostOptions["onBeforeFileMutation"];
  private readonly onAfterFileMutation?: PiSessionHostOptions["onAfterFileMutation"];
  private readonly onRunStarting?: PiSessionHostOptions["onRunStarting"];
  private readonly mcpConfigService: McpConfigService;
  private readonly getOpenFiles?: PiSessionHostOptions["getOpenFiles"];
  private readonly getProblemsSummary?: PiSessionHostOptions["getProblemsSummary"];
  private readonly getAfterMutationDiagnostics?: PiSessionHostOptions["getAfterMutationDiagnostics"];
  private readonly getWorkspaceAnchors?: PiSessionHostOptions["getWorkspaceAnchors"];
  private readonly telemetryStore?: TelemetryStore;
  private readonly eventListeners = new Set<(event: AgentStreamEvent) => void>();
  private readonly pendingApprovals = new Map<string, PendingApprovalEntry>();

  private runtime: AgentSessionRuntime | null = null;
  private unsubSession: (() => void) | null = null;
  private activeRunPromise: Promise<void> | null = null;
  private disposed = false;
  private permissionMode: AgentPermissionMode;
  private telemetryMode: TraceRunMode = "chat";
  private pendingPromptText = "";
  private activeTrace: {
    runId: string;
    hasError: boolean;
    errorMessage: string | null;
    toolSpans: Map<string, string>;
  } | null = null;

  private pendingTextDelta = "";
  private pendingThinkingDelta = "";
  private pendingDeltaSessionId = "";
  private deltaTimer: NodeJS.Timeout | null = null;

  private constructor(options: PiSessionHostOptions) {
    this.settingsService = options.settingsService;
    this.agentDir = options.agentDir;
    this.mcpConfigService = new McpConfigService({ agentDir: options.agentDir });
    this.cwd = options.cwd ?? homedir();
    this.onEvent = options.onEvent;
    this.onBeforeFileMutation = options.onBeforeFileMutation;
    this.onAfterFileMutation = options.onAfterFileMutation;
    this.onRunStarting = options.onRunStarting;
    this.getOpenFiles = options.getOpenFiles;
    this.getProblemsSummary = options.getProblemsSummary;
    this.getAfterMutationDiagnostics = options.getAfterMutationDiagnostics;
    this.getWorkspaceAnchors = options.getWorkspaceAnchors;
    this.telemetryStore = options.telemetryStore;
    this.permissionMode = options.settingsService.getPermissionMode();
  }

  static async create(options: PiSessionHostOptions): Promise<PiSessionHost> {
    const host = new PiSessionHost(options);
    await host.rebuildRuntime(host.cwd);
    return host;
  }

  setTelemetryMode(mode: TraceRunMode): void {
    this.telemetryMode = mode;
  }

  subscribeEvents(listener: (event: AgentStreamEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  private emitEvent(event: AgentStreamEvent): void {
    if (this.disposed) return;
    this.onEvent?.(event);
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }

  private flushPendingDeltas(): void {
    if (this.deltaTimer) {
      clearTimeout(this.deltaTimer);
      this.deltaTimer = null;
    }

    const sessionId = this.pendingDeltaSessionId || this.runtime?.session.sessionId || "";
    if (this.pendingThinkingDelta && sessionId) {
      const delta = this.pendingThinkingDelta;
      this.pendingThinkingDelta = "";
      this.emitEvent({ type: "thinking_delta", sessionId, delta });
    }
    if (this.pendingTextDelta && sessionId) {
      const delta = this.pendingTextDelta;
      this.pendingTextDelta = "";
      this.emitEvent({ type: "text_delta", sessionId, delta });
    }
  }

  private queueDelta(kind: "text" | "thinking", sessionId: string, delta: string): void {
    if (!delta) return;
    if (this.pendingDeltaSessionId && this.pendingDeltaSessionId !== sessionId) {
      this.flushPendingDeltas();
    }
    this.pendingDeltaSessionId = sessionId;

    if (kind === "text") {
      this.pendingTextDelta += delta;
    } else {
      this.pendingThinkingDelta += delta;
    }

    if (!this.deltaTimer) {
      this.deltaTimer = setTimeout(() => {
        this.flushPendingDeltas();
      }, DELTA_BATCH_MS);
    }
  }

  private resolveConfiguredModel() {
    const modelRuntime = this.settingsService.getModelRuntime();
    const settingsManager = this.settingsService.getSettingsManager();
    const prefProvider = settingsManager.getDefaultProvider();
    const prefModel = settingsManager.getDefaultModel();

    if (prefProvider && prefModel) {
      const configured = modelRuntime.getModel(prefProvider, prefModel);
      if (configured) return configured;
    }

    // Prioritize providers explicitly configured in Pi-Code's vault over ambient OS env keys.
    for (const vaultProviderId of this.settingsService.getVaultProviderIds()) {
      if (modelRuntime.hasConfiguredAuth(vaultProviderId)) {
        const firstModel = modelRuntime.getModels(vaultProviderId)[0];
        if (firstModel) return firstModel;
      }
    }

    // Fallback to the first provider that has configured auth and at least one chat model.
    for (const provider of modelRuntime.getProviders()) {
      if (modelRuntime.hasConfiguredAuth(provider.id)) {
        const firstModel = modelRuntime.getModels(provider.id)[0];
        if (firstModel) return firstModel;
      }
    }

    return undefined;
  }

  private createRuntimeFactory(): CreateAgentSessionRuntimeFactory {
    return async ({ cwd, agentDir, sessionManager, sessionStartEvent }) => {
      const modelRuntime = this.settingsService.getModelRuntime();
      const settingsManager = this.settingsService.getSettingsManager();

      const requestApproval = async (
        req: SafetyApprovalRequest,
        fallbackSessionId: string,
      ): Promise<boolean> => {
        const sessionId = this.runtime?.session.sessionId ?? fallbackSessionId;
        if (this.disposed) {
          return false;
        }
        this.flushPendingDeltas();
        return new Promise<boolean>((resolve) => {
          this.pendingApprovals.set(req.approvalId, {
            sessionId,
            toolCallId: req.toolCallId,
            resolve,
          });
          this.emitEvent({
            type: "approval_requested",
            sessionId,
            approval: {
              approvalId: req.approvalId,
              sessionId,
              toolCallId: req.toolCallId,
              toolName: req.toolName,
              riskLevel: "confirm",
              reason: req.reason,
              ...(req.command !== undefined ? { command: req.command } : {}),
              ...(req.targetPath !== undefined ? { targetPath: req.targetPath } : {}),
              createdAt: Date.now(),
            },
          });
        });
      };

      const emitBlocked = (
        blocked: { toolCallId: string; toolName: string; reason: string },
        fallbackSessionId: string,
      ) => {
        const sessionId = this.runtime?.session.sessionId ?? fallbackSessionId;
        this.flushPendingDeltas();
        if (this.telemetryStore && this.activeTrace) {
          const existingSpanId = this.activeTrace.toolSpans.get(blocked.toolCallId);
          if (existingSpanId) {
            this.activeTrace.toolSpans.delete(blocked.toolCallId);
            this.telemetryStore.finishSpan(existingSpanId, {
              status: "blocked",
              summary: blocked.reason,
              durationMs: 0,
            });
          } else {
            const blockedSpanId = this.telemetryStore.startSpan({
              runId: this.activeTrace.runId,
              kind: "tool_call",
              name: blocked.toolName,
              summary: blocked.reason,
            });
            this.telemetryStore.finishSpan(blockedSpanId, {
              status: "blocked",
              summary: blocked.reason,
              durationMs: 0,
            });
          }
        }
        this.emitEvent({
          type: "tool_blocked",
          sessionId,
          toolCallId: blocked.toolCallId,
          toolName: blocked.toolName,
          reason: blocked.reason,
        });
      };

      const mcpLoaded = this.mcpConfigService.toLoadedMcpConfig(cwd);
      const extensionFactories = [
        createSafetyGuardExtension({
          workspaceRoot: cwd,
          getPermissionMode: () => this.permissionMode,
          onApprovalRequired: (req) => requestApproval(req, sessionManager.getSessionId()),
          onBeforeFileMutation: async (ev) => {
            const sessionId = this.runtime?.session.sessionId ?? sessionManager.getSessionId();
            await this.onBeforeFileMutation?.({ ...ev, sessionId });
          },
          onAfterFileMutation: async (ev) => {
            const sessionId = this.runtime?.session.sessionId ?? sessionManager.getSessionId();
            await this.onAfterFileMutation?.({ ...ev, sessionId });
          },
          getAfterMutationDiagnostics: (relPath) => this.getAfterMutationDiagnostics?.(relPath),
          onBlocked: (blocked) => emitBlocked(blocked, sessionManager.getSessionId()),
        }),
        createMcpPolicyExtension({
          getPermissionMode: () => this.permissionMode,
          onApprovalRequired: (req) => requestApproval(req, sessionManager.getSessionId()),
          onBlocked: (blocked) => emitBlocked(blocked, sessionManager.getSessionId()),
        }),
        createRulesInjectorExtension({
          workspaceRoot: cwd,
          agentDir,
          getTargetPaths: () => this.getOpenFiles?.() ?? [],
          getProblemsSummary: () => this.getProblemsSummary?.(),
        }),
        createCompactAnchorExtension({
          workspaceRoot: cwd,
          getWorkspaceAnchors: () => this.getWorkspaceAnchors?.() ?? [],
        }),
        ...(mcpLoaded.servers.some((s) => s.config.enabled !== false)
          ? [
              {
                name: "mcp",
                factory: createMcpExtension({
                  logPath: join(agentDir, "mcp.log"),
                  startupWaitMs: 4000,
                  loadConfig: () => this.mcpConfigService.toLoadedMcpConfig(cwd),
                }),
              },
            ]
          : []),
      ];

      const services = await createAgentSessionServices({
        cwd,
        agentDir,
        modelRuntime,
        settingsManager,
        resourceLoaderOptions: {
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          extensionFactories,
        },
      });

      const resolvedModel = this.resolveConfiguredModel();
      const result = await createAgentSessionFromServices({
        services,
        sessionManager,
        sessionStartEvent,
        ...(resolvedModel ? { model: resolvedModel } : {}),
        thinkingLevel: normalizeThinkingLevel(settingsManager.getDefaultThinkingLevel()),
      });

      return {
        ...result,
        services,
        diagnostics: [...services.diagnostics],
      };
    };
  }

  private attachSessionListeners(session: AgentSession): void {
    this.unsubSession?.();
    this.unsubSession = session.subscribe((event: AgentSessionEvent) => {
      this.handleSessionEvent(session.sessionId, event);
    });
  }

  private handleSessionEvent(sessionId: string, event: AgentSessionEvent): void {
    switch (event.type) {
      case "agent_start": {
        this.flushPendingDeltas();
        if (this.telemetryStore && !this.activeTrace) {
          const activeModel = this.runtime?.session.model;
          const runId = this.telemetryStore.startRun({
            sessionId,
            mode: this.telemetryMode,
            provider: activeModel?.provider ?? "unknown",
            modelId: activeModel?.id ?? "unknown",
            promptText: this.pendingPromptText,
          });
          this.pendingPromptText = "";
          this.activeTrace = {
            runId,
            hasError: false,
            errorMessage: null,
            toolSpans: new Map(),
          };
        }
        this.emitEvent({ type: "run_start", sessionId });
        break;
      }

      case "message_update": {
        const ame = event.assistantMessageEvent;
        if (ame?.type === "text_delta" && typeof ame.delta === "string") {
          if (this.activeTrace) {
            this.telemetryStore?.recordFirstToken(this.activeTrace.runId);
          }
          this.queueDelta("text", sessionId, ame.delta);
        } else if (ame?.type === "thinking_delta" && typeof ame.delta === "string") {
          if (this.activeTrace) {
            this.telemetryStore?.recordFirstToken(this.activeTrace.runId);
          }
          this.queueDelta("thinking", sessionId, ame.delta);
        }
        break;
      }

      case "message_end": {
        const msg = event.message as {
          role?: string;
          stopReason?: string;
          errorMessage?: string;
          usage?: {
            input?: number;
            output?: number;
            cacheRead?: number;
            cacheWrite?: number;
            totalTokens?: number;
            cost?: { total?: number };
          };
        };
        if (msg?.role === "assistant" && msg.usage && this.activeTrace) {
          this.telemetryStore?.addUsage(this.activeTrace.runId, {
            inputTokens: msg.usage.input,
            outputTokens: msg.usage.output,
            cacheReadTokens: msg.usage.cacheRead,
            cacheWriteTokens: msg.usage.cacheWrite,
            totalTokens: msg.usage.totalTokens,
            costUsd: msg.usage.cost?.total,
          });
        }
        if (msg?.role === "assistant" && msg.stopReason === "error" && msg.errorMessage) {
          if (this.activeTrace) {
            this.activeTrace.hasError = true;
            this.activeTrace.errorMessage = msg.errorMessage;
          }
          this.flushPendingDeltas();
          this.emitEvent({
            type: "error",
            sessionId,
            message: msg.errorMessage,
          });
        }
        break;
      }

      case "tool_execution_start": {
        this.flushPendingDeltas();
        const argsPreview = summarizeArgs(event.args);
        if (this.telemetryStore && this.activeTrace) {
          const spanId = this.telemetryStore.startSpan({
            runId: this.activeTrace.runId,
            kind: "tool_call",
            name: event.toolName,
            summary: argsPreview ?? "",
          });
          this.activeTrace.toolSpans.set(event.toolCallId, spanId);
        }
        this.emitEvent({
          type: "tool_start",
          sessionId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          argsPreview,
        });
        break;
      }

      case "tool_execution_end": {
        const rawDuration = (event as { durationMs?: unknown }).durationMs;
        const durationMs = typeof rawDuration === "number" ? rawDuration : undefined;
        const outputPreview = extractToolResultPreview(event.result);
        this.flushPendingDeltas();
        if (this.telemetryStore && this.activeTrace) {
          const spanId = this.activeTrace.toolSpans.get(event.toolCallId);
          if (spanId) {
            this.activeTrace.toolSpans.delete(event.toolCallId);
            this.telemetryStore.finishSpan(spanId, {
              status: event.isError ? "error" : "ok",
              summary: outputPreview ?? "",
              durationMs,
            });
          }
        }
        this.emitEvent({
          type: "tool_end",
          sessionId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          isError: event.isError,
          outputPreview,
          durationMs,
        });
        break;
      }

      case "queue_update":
        this.flushPendingDeltas();
        this.emitEvent({
          type: "queue_update",
          sessionId,
          steering: [...event.steering],
          followUp: [...event.followUp],
        });
        break;

      case "agent_settled":
        this.flushPendingDeltas();
        if (this.telemetryStore && this.activeTrace) {
          const trace = this.activeTrace;
          this.activeTrace = null;
          for (const leftoverSpanId of trace.toolSpans.values()) {
            this.telemetryStore.finishSpan(leftoverSpanId, {
              status: event.aborted ? "error" : "ok",
            });
          }
          this.telemetryStore.finishRun(trace.runId, {
            status: event.aborted ? "aborted" : trace.hasError ? "error" : "success",
            errorMessage: trace.errorMessage,
          });
        }
        this.emitEvent({
          type: "run_end",
          sessionId,
          aborted: event.aborted,
        });
        break;

      default:
        break;
    }
  }

  private rejectAllPendingApprovals(): void {
    for (const [approvalId, pending] of Array.from(this.pendingApprovals.entries())) {
      this.pendingApprovals.delete(approvalId);
      pending.resolve(false);
      this.emitEvent({
        type: "approval_resolved",
        sessionId: pending.sessionId,
        approvalId,
        toolCallId: pending.toolCallId,
        approved: false,
      });
    }
  }

  resolveApproval(approvalId: string, approved: boolean): boolean {
    const pending = this.pendingApprovals.get(approvalId);
    if (!pending) {
      return false;
    }
    this.pendingApprovals.delete(approvalId);
    pending.resolve(approved);
    this.emitEvent({
      type: "approval_resolved",
      sessionId: pending.sessionId,
      approvalId,
      toolCallId: pending.toolCallId,
      approved,
    });
    return true;
  }

  private async rebuildRuntime(targetCwd: string): Promise<void> {
    this.rejectAllPendingApprovals();
    this.flushPendingDeltas();
    this.unsubSession?.();
    this.unsubSession = null;
    if (this.telemetryStore && this.activeTrace) {
      const trace = this.activeTrace;
      this.activeTrace = null;
      this.telemetryStore.finishRun(trace.runId, { status: "aborted" });
    }

    if (this.runtime) {
      if (this.runtime.session.isStreaming) {
        await abortSessionRun(this.runtime.session);
      }
      await this.runtime.dispose();
      this.runtime = null;
    }

    this.cwd = targetCwd;
    const factory = this.createRuntimeFactory();
    const runtime = await createAgentSessionRuntime(factory, {
      cwd: targetCwd,
      agentDir: this.agentDir,
      sessionManager: SessionManager.create(targetCwd, join(this.agentDir, "sessions")),
    });

    runtime.setRebindSession(async (nextSession) => {
      await nextSession.bindExtensions({});
      this.attachSessionListeners(nextSession);
    });

    await runtime.session.bindExtensions({});
    this.attachSessionListeners(runtime.session);
    this.runtime = runtime;
  }

  private requireRuntime(): AgentSessionRuntime {
    if (!this.runtime) {
      throw new Error("AgentSessionRuntime is not initialized");
    }
    return this.runtime;
  }

  getStateSnapshot(): AgentStateSnapshot {
    const runtime = this.requireRuntime();
    const session = runtime.session;
    const model = session.model;

    let contextUsage: AgentStateSnapshot["contextUsage"] = null;
    try {
      const raw = session.getContextUsage();
      if (raw) {
        contextUsage = {
          tokens: raw.tokens ?? null,
          contextWindow: raw.contextWindow,
          percent: raw.percent ?? null,
        };
      }
    } catch {
      contextUsage = null;
    }

    const supportedThinkingLevels = extractActiveSupportedThinkingLevels(session);

    return {
      sessionId: session.sessionId,
      cwd: this.cwd,
      isStreaming: session.isStreaming,
      activeModel: model
        ? {
            provider: model.provider,
            id: model.id,
            name: model.name || model.id,
            supportsImageInput: Boolean(model.input?.includes("image")),
            supportedThinkingLevels,
          }
        : null,
      thinkingLevel: normalizeThinkingLevel(
        session.thinkingLevel,
        model?.reasoning ? "medium" : "off",
      ),
      permissionMode: this.permissionMode,
      activeTools: session.getActiveToolNames(),
      pendingSteering: [...session.getSteeringMessages()],
      pendingFollowUp: [...session.getFollowUpMessages()],
      contextUsage,
    };
  }

  async updateConfig(req: UpdateAgentConfigRequest): Promise<AgentStateSnapshot> {
    const runtime = this.requireRuntime();
    const session = runtime.session;

    let preferredThinking = req.thinkingLevel;

    if (req.provider && req.modelId) {
      const updatedSettings = await this.settingsService.updateSettings({
        defaultProvider: req.provider,
        defaultModel: req.modelId,
      });
      if (preferredThinking === undefined) {
        preferredThinking = updatedSettings.defaultThinkingLevel;
      }
      const candidate = this.settingsService.getModelRuntime().getModel(req.provider, req.modelId);
      if (
        candidate &&
        this.settingsService.getModelRuntime().hasConfiguredAuth(candidate.provider)
      ) {
        await session.setModel(candidate);
      }
    }

    if (req.thinkingLevel !== undefined) {
      session.setThinkingLevel(req.thinkingLevel);
      const effectiveLevel = normalizeThinkingLevel(session.thinkingLevel, req.thinkingLevel);
      await this.settingsService.updateSettings({
        defaultThinkingLevel: effectiveLevel,
      });
    } else if (preferredThinking !== undefined) {
      // Re-apply latest settings preference after model switch so session.settingsManager cache cannot lag.
      session.setThinkingLevel(preferredThinking);
    }

    if (req.permissionMode !== undefined) {
      this.permissionMode = req.permissionMode;
      await this.settingsService.setPermissionMode(req.permissionMode);
    }

    return this.getStateSnapshot();
  }

  getMcpState(): McpStateSnapshot {
    const activeTools = this.runtime?.session.getActiveToolNames() ?? [];
    return this.mcpConfigService.getSnapshot(this.cwd, activeTools);
  }

  async runInlineEdit(req: InlineEditRequest): Promise<InlineEditResponse> {
    const activeModel = this.runtime?.session.model;
    return runPiInlineEdit({
      settingsService: this.settingsService,
      workspaceRoot: this.cwd,
      agentDir: this.agentDir,
      preferredProvider: activeModel?.provider,
      preferredModelId: activeModel?.id,
      telemetryStore: this.telemetryStore,
      req,
    });
  }

  async setWorkspaceRoot(cwd: string): Promise<AgentStateSnapshot> {
    if (cwd !== this.cwd || !this.runtime) {
      await this.rebuildRuntime(cwd);
    }
    return this.getStateSnapshot();
  }

  private buildSessionTreeSnapshot(
    session: AgentSession,
    editorText?: string,
  ): SessionTreeSnapshot {
    const branchEntries = session.sessionManager.getBranch();
    const activeIds = new Set(branchEntries.map((entry) => entry.id));
    const treeRoots = session.sessionManager.getTree();
    const nodes: SessionTreeNodeItem[] = [];

    const countVisibleDescendants = (
      children: ReturnType<AgentSession["sessionManager"]["getTree"]>,
    ): number => {
      let count = 0;
      for (const child of children) {
        const info = summarizeTreeNode(child.entry);
        if (info.visible) {
          count += 1;
        } else {
          count += countVisibleDescendants(child.children);
        }
      }
      return count;
    };

    const walk = (
      treeNodes: ReturnType<AgentSession["sessionManager"]["getTree"]>,
      visibleParentId: string | null,
      visibleDepth: number,
    ): void => {
      for (const node of treeNodes) {
        const info = summarizeTreeNode(node.entry);
        if (info.visible) {
          const visibleChildCount = countVisibleDescendants(node.children);
          nodes.push({
            id: node.entry.id,
            parentId: visibleParentId,
            depth: visibleDepth,
            entryType: node.entry.type,
            ...(info.role ? { role: info.role } : {}),
            preview: info.preview,
            timestamp: node.entry.timestamp,
            ...(node.label ? { label: node.label } : {}),
            childCount: visibleChildCount,
            isOnActiveBranch: activeIds.has(node.entry.id),
            isLeaf: visibleChildCount === 0,
          });
          walk(node.children, node.entry.id, visibleDepth + 1);
        } else {
          walk(node.children, visibleParentId, visibleDepth);
        }
      }
    };

    walk(treeRoots, null, 0);

    const activeMessages: SessionBranchMessage[] = [];
    for (const entry of branchEntries) {
      if (entry.type !== "message") continue;
      const msg = entry.message as { role?: unknown; content?: unknown; timestamp?: unknown };
      if (msg.role !== "user" && msg.role !== "assistant") continue;
      const text = extractEntryMessageText(msg.content);
      const parsedTs =
        typeof msg.timestamp === "number"
          ? msg.timestamp
          : Number(new Date(entry.timestamp)) || Date.now();
      activeMessages.push({
        id: entry.id,
        role: msg.role,
        text: text || `(${msg.role})`,
        timestamp: parsedTs,
      });
    }

    const branchCount = nodes.filter((n) => n.isLeaf).length;
    return {
      sessionId: session.sessionId,
      sessionFile: session.sessionFile ?? null,
      leafId: session.sessionManager.getLeafId(),
      branchCount: Math.max(branchCount, nodes.length > 0 ? 1 : 0),
      nodes,
      activeMessages,
      ...(editorText !== undefined ? { editorText } : {}),
    };
  }

  getSessionTree(): SessionTreeSnapshot {
    const runtime = this.requireRuntime();
    return this.buildSessionTreeSnapshot(runtime.session);
  }

  async navigateSessionTree(targetId: string): Promise<SessionTreeSnapshot> {
    const runtime = this.requireRuntime();
    const session = runtime.session;
    if (session.isStreaming) {
      throw new Error("Wait for the current response to finish before switching branches.");
    }
    this.rejectAllPendingApprovals();
    this.flushPendingDeltas();
    const res = await session.navigateTree(targetId, { summarize: false });
    return this.buildSessionTreeSnapshot(session, res.editorText);
  }

  async forkSession(
    entryId: string,
    position: ForkSessionRequest["position"] = "at",
  ): Promise<SessionTreeSnapshot> {
    const runtime = this.requireRuntime();
    if (runtime.session.isStreaming) {
      throw new Error("Wait for the current response to finish before forking a session.");
    }
    this.rejectAllPendingApprovals();
    this.flushPendingDeltas();
    const res = await runtime.fork(entryId, { position });
    return this.buildSessionTreeSnapshot(runtime.session, res.selectedText);
  }

  async syncFromSettings(): Promise<AgentStateSnapshot> {
    this.permissionMode = this.settingsService.getPermissionMode();
    const runtime = this.requireRuntime();
    if (runtime.session.isStreaming) {
      return this.getStateSnapshot();
    }

    // Rebuilding binds the latest ModelRuntime + SettingsManager while preserving workspace cwd.
    await this.rebuildRuntime(this.cwd);
    return this.getStateSnapshot();
  }

  async newSession(): Promise<AgentStateSnapshot> {
    const runtime = this.requireRuntime();
    this.rejectAllPendingApprovals();
    this.flushPendingDeltas();
    if (runtime.session.isStreaming) {
      await abortSessionRun(runtime.session);
    }
    await runtime.newSession();
    return this.getStateSnapshot();
  }

  async sendPrompt(req: AgentPromptRequest): Promise<AgentPromptResponse> {
    const runtime = this.requireRuntime();
    const session = runtime.session;

    if (!session.isStreaming && !session.model) {
      const candidate = this.resolveConfiguredModel();
      if (
        candidate &&
        this.settingsService.getModelRuntime().hasConfiguredAuth(candidate.provider)
      ) {
        await session.setModel(candidate);
      }
    }

    if (!session.isStreaming) {
      this.pendingPromptText = req.text;
      await this.onRunStarting?.({
        sessionId: session.sessionId,
        promptText: req.text,
      });
    }

    const { response, runPromise } = await dispatchSessionInput({
      session,
      modelRuntime: this.settingsService.getModelRuntime(),
      text: req.text,
      mode: req.mode,
      images: req.images,
      attachments: req.attachments,
      onBackgroundError: (sessionId, err) => {
        this.flushPendingDeltas();
        this.emitEvent({
          type: "error",
          sessionId,
          message: err instanceof Error ? err.message : String(err),
        });
      },
    });

    if (runPromise) {
      this.activeRunPromise = runPromise;
      void runPromise.finally(() => {
        if (this.activeRunPromise === runPromise) {
          this.activeRunPromise = null;
        }
      });
    }

    return response;
  }

  async sendPromptAndWait(req: AgentPromptRequest): Promise<AgentPromptResponse> {
    const res = await this.sendPrompt(req);
    if (this.activeRunPromise) {
      await this.activeRunPromise;
    }
    return res;
  }

  async abort(): Promise<void> {
    const runtime = this.requireRuntime();
    this.rejectAllPendingApprovals();
    this.flushPendingDeltas();
    await abortSessionRun(runtime.session);
    if (this.activeRunPromise) {
      await this.activeRunPromise.catch(() => undefined);
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.rejectAllPendingApprovals();
    this.flushPendingDeltas();
    this.unsubSession?.();
    this.unsubSession = null;
    if (this.telemetryStore && this.activeTrace) {
      const trace = this.activeTrace;
      this.activeTrace = null;
      this.telemetryStore.finishRun(trace.runId, { status: "aborted" });
    }
    if (this.runtime) {
      if (this.runtime.session.isStreaming) {
        await abortSessionRun(this.runtime.session).catch(() => undefined);
      }
      await this.runtime.dispose();
      this.runtime = null;
    }
  }
}
