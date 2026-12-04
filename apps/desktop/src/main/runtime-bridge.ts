import { homedir } from "node:os";
import { PiSessionHost } from "@picode/agent-runtime";
import type {
  AgentPromptRequest,
  AgentPromptResponse,
  AgentStateSnapshot,
  AgentStreamEvent,
  ResolveApprovalRequest,
  UpdateAgentConfigRequest,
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
  private currentCwd: string;
  private hostPromise: Promise<PiSessionHost> | null = null;
  private disposed = false;

  constructor(options: DesktopRuntimeBridgeOptions) {
    this.credentialsStorePromise = options.credentialsStorePromise;
    this.checkpointStore = options.checkpointStore;
    this.diagnosticsService = options.diagnosticsService;
    this.currentCwd = options.initialCwd ?? homedir();
    this.onEvent = options.onEvent;
  }

  private async ensureHost(): Promise<PiSessionHost> {
    if (this.disposed) {
      throw new Error("Runtime bridge has been disposed");
    }
    if (!this.hostPromise) {
      this.hostPromise = (async () => {
        const credentialsStore = await this.credentialsStorePromise;
        return PiSessionHost.create({
          settingsService: credentialsStore.getService(),
          agentDir: credentialsStore.getAgentDir(),
          cwd: this.currentCwd,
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

  async updateConfig(req: UpdateAgentConfigRequest): Promise<AgentStateSnapshot> {
    const host = await this.ensureHost();
    return host.updateConfig(req);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    if (!this.hostPromise) return;
    const host = await this.hostPromise.catch(() => null);
    this.hostPromise = null;
    if (host) {
      await host.dispose();
    }
  }
}
