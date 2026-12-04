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
import type {
  AgentPermissionMode,
  AgentPromptRequest,
  AgentPromptResponse,
  AgentStateSnapshot,
  AgentStreamEvent,
  InlineEditRequest,
  InlineEditResponse,
  McpStateSnapshot,
  ThinkingLevel,
  UpdateAgentConfigRequest,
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

const DELTA_BATCH_MS = 16;
const MAX_PREVIEW_CHARS = 2000;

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

function clampThinking(value: string | undefined): ThinkingLevel {
  if (
    value === "off" ||
    value === "minimal" ||
    value === "low" ||
    value === "medium" ||
    value === "high" ||
    value === "xhigh"
  ) {
    return value;
  }
  return "medium";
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
  private readonly eventListeners = new Set<(event: AgentStreamEvent) => void>();
  private readonly pendingApprovals = new Map<string, PendingApprovalEntry>();

  private runtime: AgentSessionRuntime | null = null;
  private unsubSession: (() => void) | null = null;
  private activeRunPromise: Promise<void> | null = null;
  private disposed = false;
  private permissionMode: AgentPermissionMode;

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
    this.permissionMode = options.settingsService.getPermissionMode();
  }

  static async create(options: PiSessionHostOptions): Promise<PiSessionHost> {
    const host = new PiSessionHost(options);
    await host.rebuildRuntime(host.cwd);
    return host;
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
        thinkingLevel: clampThinking(settingsManager.getDefaultThinkingLevel()),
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
      case "agent_start":
        this.flushPendingDeltas();
        this.emitEvent({ type: "run_start", sessionId });
        break;

      case "message_update": {
        const ame = event.assistantMessageEvent;
        if (ame?.type === "text_delta" && typeof ame.delta === "string") {
          this.queueDelta("text", sessionId, ame.delta);
        } else if (ame?.type === "thinking_delta" && typeof ame.delta === "string") {
          this.queueDelta("thinking", sessionId, ame.delta);
        }
        break;
      }

      case "message_end": {
        const msg = event.message as {
          role?: string;
          stopReason?: string;
          errorMessage?: string;
        };
        if (msg?.role === "assistant" && msg.stopReason === "error" && msg.errorMessage) {
          this.flushPendingDeltas();
          this.emitEvent({
            type: "error",
            sessionId,
            message: msg.errorMessage,
          });
        }
        break;
      }

      case "tool_execution_start":
        this.flushPendingDeltas();
        this.emitEvent({
          type: "tool_start",
          sessionId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          argsPreview: summarizeArgs(event.args),
        });
        break;

      case "tool_execution_end": {
        const rawDuration = (event as { durationMs?: unknown }).durationMs;
        this.flushPendingDeltas();
        this.emitEvent({
          type: "tool_end",
          sessionId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          isError: event.isError,
          outputPreview: extractToolResultPreview(event.result),
          durationMs: typeof rawDuration === "number" ? rawDuration : undefined,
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
      sessionManager: SessionManager.inMemory(targetCwd),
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
          }
        : null,
      thinkingLevel: clampThinking(session.thinkingLevel),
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

    if (req.provider && req.modelId) {
      await this.settingsService.updateSettings({
        defaultProvider: req.provider,
        defaultModel: req.modelId,
      });
      const candidate = this.settingsService.getModelRuntime().getModel(req.provider, req.modelId);
      if (
        candidate &&
        this.settingsService.getModelRuntime().hasConfiguredAuth(candidate.provider)
      ) {
        await session.setModel(candidate);
      }
    }

    if (req.thinkingLevel !== undefined) {
      await this.settingsService.updateSettings({
        defaultThinkingLevel: req.thinkingLevel,
      });
      session.setThinkingLevel(req.thinkingLevel);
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
      req,
    });
  }

  async setWorkspaceRoot(cwd: string): Promise<AgentStateSnapshot> {
    if (cwd !== this.cwd || !this.runtime) {
      await this.rebuildRuntime(cwd);
    }
    return this.getStateSnapshot();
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
    if (this.runtime) {
      if (this.runtime.session.isStreaming) {
        await abortSessionRun(this.runtime.session).catch(() => undefined);
      }
      await this.runtime.dispose();
      this.runtime = null;
    }
  }
}
