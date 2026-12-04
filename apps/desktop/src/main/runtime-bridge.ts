import { homedir } from "node:os";
import { join } from "node:path";
import {
  BuilderOrchestrator,
  listWorkspaceContextMentions,
  McpConfigService,
  PiSessionHost,
  TelemetryStore,
  type TraceOutcomeKind,
} from "@picode/agent-runtime";
import {
  type AgentPromptRequest,
  type AgentPromptResponse,
  type AgentStateSnapshot,
  type AgentStreamEvent,
  type BuilderStateSnapshot,
  type DeleteMcpServerRequest,
  type ForkSessionRequest,
  type InlineEditRequest,
  type InlineEditResponse,
  type InsightsSummary,
  isSameNormalizedPath,
  type ListContextMentionsResponse,
  type McpStateSnapshot,
  type ResolveApprovalRequest,
  type SaveMcpServerRequest,
  type SessionTreeSnapshot,
  type StartBuilderTaskRequest,
  type ToggleMcpServerRequest,
  type UpdateAgentConfigRequest,
} from "@picode/protocol";
import type { CheckpointStore } from "./checkpoint-store.js";
import type { DesktopCredentialsStore } from "./credentials-store.js";
import type { DesktopDiagnosticsService } from "./diagnostics-service.js";

export interface DesktopRuntimeBridgeOptions {
  credentialsStorePromise: Promise<DesktopCredentialsStore>;
  checkpointStore: CheckpointStore;
  diagnosticsService: DesktopDiagnosticsService;
  initialCwd?: string;
  onEvent?: (event: AgentStreamEvent) => void;
  onBuilderStateUpdated?: (snapshot: BuilderStateSnapshot) => void;
  onTelemetryUpdated?: (summary: InsightsSummary) => void;
}

/**
 * Coordinates lazy initialization and lifecycle of `PiSessionHost` inside Electron Main,
 * deferring heavy AgentSession construction until first use without blocking window creation.
 */
export class DesktopRuntimeBridge {
  private readonly credentialsStorePromise: Promise<DesktopCredentialsStore>;
  private readonly checkpointStore: CheckpointStore;
  private readonly diagnosticsService: DesktopDiagnosticsService;
  private readonly onEvent?: (event: AgentStreamEvent) => void;
  private readonly onBuilderStateUpdated?: (snapshot: BuilderStateSnapshot) => void;
  private readonly onTelemetryUpdated?: (summary: InsightsSummary) => void;
  private currentCwd: string;
  private hostPromise: Promise<PiSessionHost> | null = null;
  private telemetryPromise: Promise<TelemetryStore> | null = null;
  private builderOrchestrator: BuilderOrchestrator | null = null;
  private disposed = false;

  constructor(options: DesktopRuntimeBridgeOptions) {
    this.credentialsStorePromise = options.credentialsStorePromise;
    this.checkpointStore = options.checkpointStore;
    this.diagnosticsService = options.diagnosticsService;
    this.currentCwd = options.initialCwd ?? homedir();
    this.onEvent = options.onEvent;
    this.onBuilderStateUpdated = options.onBuilderStateUpdated;
    this.onTelemetryUpdated = options.onTelemetryUpdated;
  }

  private async ensureTelemetryStore(): Promise<TelemetryStore> {
    if (this.disposed) {
      throw new Error("Runtime bridge has been disposed");
    }
    if (!this.telemetryPromise) {
      this.telemetryPromise = (async () => {
        const credentialsStore = await this.credentialsStorePromise;
        return TelemetryStore.create({
          dbPath: join(credentialsStore.getAgentDir(), "telemetry", "traces.sqlite"),
          getExtraSecrets: () => {
            const secrets: string[] = [];
            for (const [k, v] of Object.entries(process.env)) {
              if (v && v.length >= 10 && /(_KEY|_TOKEN|_SECRET|PASSWORD)/i.test(k)) {
                secrets.push(v);
              }
            }
            return secrets;
          },
          onSummaryUpdated: (summary) => {
            if (!this.disposed) {
              this.onTelemetryUpdated?.(summary);
            }
          },
        });
      })();
    }
    return this.telemetryPromise;
  }

  private async ensureHost(): Promise<PiSessionHost> {
    if (this.disposed) {
      throw new Error("Runtime bridge has been disposed");
    }
    if (!this.hostPromise) {
      this.hostPromise = (async () => {
        const [credentialsStore, telemetryStore] = await Promise.all([
          this.credentialsStorePromise,
          this.ensureTelemetryStore(),
        ]);
        return PiSessionHost.create({
          settingsService: credentialsStore.getService(),
          agentDir: credentialsStore.getAgentDir(),
          cwd: this.currentCwd,
          telemetryStore,
          onEvent: this.onEvent,
          onRunStarting: ({ sessionId, promptText }) => {
            this.checkpointStore.beginRun(sessionId, promptText);
          },
          onBeforeFileMutation: ({ relPath }) => {
            this.checkpointStore.recordBeforeMutation(relPath);
          },
          onAfterFileMutation: ({ relPath, isError }) => {
            this.checkpointStore.recordAfterMutation(relPath, isError);
            if (!isError) {
              this.diagnosticsService.notifyFilesystemMutation(relPath);
            }
          },
          getAfterMutationDiagnostics: async (relPath) => {
            const snap = await this.diagnosticsService.runChecks({});
            const matching = snap.items.filter(
              (item) => item.severity === "error" && isSameNormalizedPath(item.file, relPath),
            );
            if (matching.length === 0) return undefined;
            return matching
              .slice(0, 10)
              .map(
                (item) =>
                  `${item.file}:${item.line}:${item.column} [${item.source}] ${item.message}`,
              )
              .join("\n");
          },
          getOpenFiles: () => this.diagnosticsService.getOpenRelPaths(),
          getProblemsSummary: () => {
            const items = this.diagnosticsService.getSnapshot().items;
            if (items.length === 0) return "No active workspace diagnostics.";
            return items
              .slice(0, 20)
              .map(
                (item) =>
                  `${item.file}:${item.line}:${item.column} [${item.severity}] ${item.message}`,
              )
              .join("\n");
          },
          getWorkspaceAnchors: () => {
            const snapshot = this.checkpointStore.getSnapshot();
            if (snapshot.files.length === 0) return [];
            return [
              `Pending ChangeSet files: ${snapshot.files.map((f) => `${f.relPath} (${f.status})`).join(", ")}`,
            ];
          },
        });
      })();
    }
    return this.hostPromise;
  }

  async setWorkspaceRoot(cwd: string): Promise<void> {
    this.currentCwd = cwd;
    if (!this.hostPromise) return;
    const host = await this.hostPromise;
    await host.setWorkspaceRoot(cwd);
  }

  async syncFromSettings(): Promise<void> {
    if (!this.hostPromise) return;
    const host = await this.hostPromise;
    await host.syncFromSettings();
  }

  async getState(): Promise<AgentStateSnapshot> {
    const host = await this.ensureHost();
    return host.getStateSnapshot();
  }

  async sendPrompt(req: AgentPromptRequest): Promise<AgentPromptResponse> {
    const host = await this.ensureHost();
    return host.sendPrompt(req);
  }

  async resolveApproval(req: ResolveApprovalRequest): Promise<void> {
    if (!this.hostPromise) return;
    const host = await this.hostPromise;
    host.resolveApproval(req.approvalId, req.approved);
  }

  async abort(): Promise<void> {
    if (!this.hostPromise) return;
    const host = await this.hostPromise;
    await host.abort();
  }

  async newSession(): Promise<AgentStateSnapshot> {
    const host = await this.ensureHost();
    return host.newSession();
  }

  async getSessionTree(): Promise<SessionTreeSnapshot> {
    const host = await this.ensureHost();
    return host.getSessionTree();
  }

  async navigateSessionTree(targetId: string): Promise<SessionTreeSnapshot> {
    const host = await this.ensureHost();
    return host.navigateSessionTree(targetId);
  }

  async forkSession(
    entryId: string,
    position: ForkSessionRequest["position"] = "at",
  ): Promise<SessionTreeSnapshot> {
    const host = await this.ensureHost();
    return host.forkSession(entryId, position);
  }

  async updateConfig(req: UpdateAgentConfigRequest): Promise<AgentStateSnapshot> {
    const host = await this.ensureHost();
    return host.updateConfig(req);
  }

  async runInlineEdit(req: InlineEditRequest): Promise<InlineEditResponse> {
    const host = await this.ensureHost();
    return host.runInlineEdit(req);
  }

  private async ensureBuilderOrchestrator(): Promise<BuilderOrchestrator> {
    if (this.builderOrchestrator) {
      return this.builderOrchestrator;
    }
    const [host, telemetryStore] = await Promise.all([
      this.ensureHost(),
      this.ensureTelemetryStore(),
    ]);
    if (!this.builderOrchestrator) {
      this.builderOrchestrator = new BuilderOrchestrator({
        host,
        telemetryStore,
        runDiagnostics: async (targetFiles) => {
          const snapshot = await this.diagnosticsService.runChecks({});
          if (!targetFiles || targetFiles.length === 0) {
            return snapshot.items;
          }
          const matched = snapshot.items.filter((item) =>
            targetFiles.some((target) => isSameNormalizedPath(item.file, target)),
          );
          return matched.length > 0 ? matched : snapshot.items;
        },
        getModifiedFiles: () => this.checkpointStore.getSnapshot().files.map((f) => f.relPath),
        onStateChange: (snapshot) => {
          if (!this.disposed) {
            this.onBuilderStateUpdated?.(snapshot);
          }
        },
      });
    }
    return this.builderOrchestrator;
  }

  async getBuilderState(): Promise<BuilderStateSnapshot> {
    if (this.builderOrchestrator) {
      return this.builderOrchestrator.getSnapshot();
    }
    return {
      taskId: null,
      active: false,
      goal: "",
      status: "idle",
      iteration: 0,
      maxIterations: 4,
      modifiedFiles: [],
      remainingErrorCount: 0,
      planSteps: [],
    };
  }

  async startBuilderTask(req: StartBuilderTaskRequest): Promise<BuilderStateSnapshot> {
    const orchestrator = await this.ensureBuilderOrchestrator();
    const runPromise = orchestrator.startTask(req);
    runPromise.catch((err) => {
      console.error("[builder-orchestrator]", err);
    });
    return orchestrator.getSnapshot();
  }

  async stopBuilderTask(): Promise<BuilderStateSnapshot> {
    if (this.builderOrchestrator) {
      return this.builderOrchestrator.stop();
    }
    return this.getBuilderState();
  }

  async listContextMentions(): Promise<ListContextMentionsResponse> {
    const credentialsStore = await this.credentialsStorePromise;
    return listWorkspaceContextMentions({
      workspaceRoot: this.currentCwd,
      agentDir: credentialsStore.getAgentDir(),
      problemCount: this.diagnosticsService.getSnapshot().items.length,
    });
  }

  async getMcpState(): Promise<McpStateSnapshot> {
    if (this.hostPromise) {
      const host = await this.hostPromise.catch(() => null);
      if (host) return host.getMcpState();
    }
    const credentialsStore = await this.credentialsStorePromise;
    return new McpConfigService({ agentDir: credentialsStore.getAgentDir() }).getSnapshot(
      this.currentCwd,
    );
  }

  async saveMcpServer(req: SaveMcpServerRequest): Promise<McpStateSnapshot> {
    const credentialsStore = await this.credentialsStorePromise;
    const mcpService = new McpConfigService({ agentDir: credentialsStore.getAgentDir() });
    mcpService.saveServer(this.currentCwd, req);
    if (this.hostPromise) {
      const host = await this.ensureHost();
      await host.syncFromSettings();
      return host.getMcpState();
    }
    return mcpService.getSnapshot(this.currentCwd);
  }

  async toggleMcpServer(req: ToggleMcpServerRequest): Promise<McpStateSnapshot> {
    const credentialsStore = await this.credentialsStorePromise;
    const mcpService = new McpConfigService({ agentDir: credentialsStore.getAgentDir() });
    mcpService.toggleServer(this.currentCwd, req);
    if (this.hostPromise) {
      const host = await this.ensureHost();
      await host.syncFromSettings();
      return host.getMcpState();
    }
    return mcpService.getSnapshot(this.currentCwd);
  }

  async deleteMcpServer(req: DeleteMcpServerRequest): Promise<McpStateSnapshot> {
    const credentialsStore = await this.credentialsStorePromise;
    const mcpService = new McpConfigService({ agentDir: credentialsStore.getAgentDir() });
    mcpService.deleteServer(this.currentCwd, req);
    if (this.hostPromise) {
      const host = await this.ensureHost();
      await host.syncFromSettings();
      return host.getMcpState();
    }
    return mcpService.getSnapshot(this.currentCwd);
  }

  async getTelemetryInsights(): Promise<InsightsSummary> {
    const store = await this.ensureTelemetryStore();
    return store.getSummary();
  }

  async clearTelemetryTraces(): Promise<InsightsSummary> {
    const store = await this.ensureTelemetryStore();
    return store.clearAll();
  }

  recordOutcome(kind: TraceOutcomeKind, count = 1): void {
    if (count <= 0 || this.disposed) return;
    void this.ensureTelemetryStore()
      .then((store) => store.recordOutcome(kind, count))
      .catch(() => undefined);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.builderOrchestrator?.stop().catch(() => undefined);
    if (this.hostPromise) {
      const host = await this.hostPromise.catch(() => null);
      this.hostPromise = null;
      if (host) {
        await host.dispose();
      }
    }
    if (this.telemetryPromise) {
      const store = await this.telemetryPromise.catch(() => null);
      this.telemetryPromise = null;
      store?.dispose();
    }
  }
}
