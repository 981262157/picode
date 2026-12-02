import { homedir } from "node:os";
import { PiSessionHost } from "@picode/agent-runtime";
import type {
  AgentPromptRequest,
  AgentPromptResponse,
  AgentStateSnapshot,
  AgentStreamEvent,
} from "@picode/protocol";
import type { DesktopCredentialsStore } from "./credentials-store.js";

export interface DesktopRuntimeBridgeOptions {
  credentialsStorePromise: Promise<DesktopCredentialsStore>;
  initialCwd?: string;
  onEvent?: (event: AgentStreamEvent) => void;
}

/**
 * Coordinates lazy initialization and lifecycle of `PiSessionHost` inside Electron Main,
 * deferring heavy AgentSession construction until first use without blocking window creation.
 */
export class DesktopRuntimeBridge {
  private readonly credentialsStorePromise: Promise<DesktopCredentialsStore>;
  private readonly onEvent?: (event: AgentStreamEvent) => void;
  private currentCwd: string;
  private hostPromise: Promise<PiSessionHost> | null = null;
  private disposed = false;

  constructor(options: DesktopRuntimeBridgeOptions) {
    this.credentialsStorePromise = options.credentialsStorePromise;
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

  async abort(): Promise<void> {
    if (!this.hostPromise) return;
    const host = await this.hostPromise;
    await host.abort();
  }

  async newSession(): Promise<AgentStateSnapshot> {
    const host = await this.ensureHost();
    return host.newSession();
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
