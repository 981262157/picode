import { posix } from "node:path";
import { DiagnosticsStore, LspSupervisor } from "@picode/lsp-manager";
import {
  type DiagnosticsSnapshot,
  type FsWatchEvent,
  type LspCompletionRequest,
  type LspCompletionResult,
  type LspDefinitionResult,
  type LspDidChangeRequest,
  type LspDidCloseRequest,
  type LspDidOpenRequest,
  type LspDidSaveRequest,
  type LspDocumentPositionRequest,
  type LspHoverResult,
  normalizePathSlashes,
  type RunProjectCheckRequest,
} from "@picode/protocol";

const CHECK_RELEVANT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

const CHECK_RELEVANT_CONFIG_REGEX =
  /^(?:tsconfig.*\.json|jsconfig\.json|eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.[a-z]+)?|package\.json)$/i;

const IGNORED_PATH_SEGMENTS = new Set([".git", "node_modules", "dist", "out"]);
const SELF_WRITE_SUPPRESS_MS = 1500;
const RECENT_WRITE_TTL_MS = 10_000;

export interface DesktopDiagnosticsServiceOptions {
  initialWorkspaceRoot?: string | null;
  extraSearchRoots?: string[];
  saveDebounceMs?: number;
  watchDebounceMs?: number;
  onSnapshotUpdated?: (snapshot: DiagnosticsSnapshot) => void;
}

/**
 * Determine whether a workspace-relative path can affect TypeScript or ESLint diagnostics.
 */
export function isDiagnosticsRelevantFile(relPath: string): boolean {
  const normalized = normalizePathSlashes(relPath).replace(/^\/+/, "");
  if (!normalized) {
    return false;
  }

  const segments = normalized.split("/").filter(Boolean);
  if (segments.some((segment) => IGNORED_PATH_SEGMENTS.has(segment))) {
    return false;
  }

  const fileName = posix.basename(normalized);
  if (CHECK_RELEVANT_CONFIG_REGEX.test(fileName)) {
    return true;
  }

  const ext = posix.extname(fileName).toLowerCase();
  return CHECK_RELEVANT_EXTENSIONS.has(ext);
}

/**
 * Coordinates debounced workspace diagnostics checks and live LSP inside Electron Main,
 * sharing a single `DiagnosticsStore` instance between the desktop UI and the agent runtime.
 */
export class DesktopDiagnosticsService {
  private readonly store: DiagnosticsStore;
  private readonly lspSupervisor: LspSupervisor;
  private readonly extraSearchRoots: string[];
  private readonly saveDebounceMs: number;
  private readonly watchDebounceMs: number;
  private readonly unsubscribeStore: () => void;
  private readonly recentSelfWrites = new Map<string, number>();
  private readonly openDocumentPaths = new Set<string>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: DesktopDiagnosticsServiceOptions = {}) {
    this.extraSearchRoots = options.extraSearchRoots ?? [];
    this.store = new DiagnosticsStore({
      workspaceRoot: options.initialWorkspaceRoot ?? null,
    });
    this.lspSupervisor = new LspSupervisor({
      diagnosticsStore: this.store,
      workspaceRoot: options.initialWorkspaceRoot ?? null,
      extraSearchRoots: this.extraSearchRoots,
      onError: (message) => {
        console.warn("[lsp-supervisor]", message);
      },
    });
    this.saveDebounceMs = options.saveDebounceMs ?? 100;
    this.watchDebounceMs = options.watchDebounceMs ?? 350;

    this.unsubscribeStore = this.store.subscribe((snapshot) => {
      if (!this.disposed) {
        options.onSnapshotUpdated?.(snapshot);
      }
    });
  }

  getStore(): DiagnosticsStore {
    return this.store;
  }

  getSnapshot(): DiagnosticsSnapshot {
    return this.store.getSnapshot();
  }

  getOpenRelPaths(): string[] {
    return [...this.openDocumentPaths];
  }

  setWorkspaceRoot(rootPath: string | null): DiagnosticsSnapshot {
    this.clearPendingTimer();
    this.recentSelfWrites.clear();
    this.openDocumentPaths.clear();
    this.lspSupervisor.setWorkspaceRoot(rootPath);
    const snapshot = this.store.setWorkspaceRoot(rootPath);
    if (rootPath && !this.disposed) {
      this.scheduleCheck(this.saveDebounceMs);
    }
    return snapshot;
  }

  notifyFileSaved(relPath: string, content?: string): void {
    this.handleLocalMutation(relPath);
    if (!this.disposed && this.lspSupervisor.hasDocument(relPath)) {
      void this.lspSupervisor.didSave({ relPath, text: content });
    }
  }

  notifyFilesystemMutation(relPath?: string): void {
    this.handleLocalMutation(relPath);
  }

  notifyWatchEvent(event: FsWatchEvent): void {
    if (this.disposed) {
      return;
    }
    const activeRoot = this.store.getWorkspaceRoot();
    if (!activeRoot || event.workspaceRoot !== activeRoot) {
      return;
    }

    const normalized = normalizePathSlashes(event.relPath);
    if (event.kind === "unlink" && this.lspSupervisor.hasDocument(normalized)) {
      void this.lspSupervisor.didClose({ relPath: normalized });
    }
    if (!isDiagnosticsRelevantFile(normalized)) {
      return;
    }

    // Coalesce disk watcher events immediately following our own IPC writes.
    const recentWriteAt = this.recentSelfWrites.get(normalized);
    if (recentWriteAt !== undefined && Date.now() - recentWriteAt < SELF_WRITE_SUPPRESS_MS) {
      this.recentSelfWrites.delete(normalized);
      return;
    }

    this.scheduleCheck(this.watchDebounceMs);
  }

  async runChecks(request: RunProjectCheckRequest = {}): Promise<DiagnosticsSnapshot> {
    this.clearPendingTimer();
    if (this.disposed) {
      return this.store.getSnapshot();
    }
    return this.store.runProjectChecks({
      ...request,
      extraSearchRoots: this.extraSearchRoots,
    });
  }

  async lspDidOpen(request: LspDidOpenRequest): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.openDocumentPaths.add(normalizePathSlashes(request.relPath));
    await this.lspSupervisor.didOpen(request);
  }

  async lspDidChange(request: LspDidChangeRequest): Promise<void> {
    if (this.disposed) {
      return;
    }
    await this.lspSupervisor.didChange(request);
  }

  async lspDidSave(request: LspDidSaveRequest): Promise<void> {
    if (this.disposed) {
      return;
    }
    await this.lspSupervisor.didSave(request);
  }

  async lspDidClose(request: LspDidCloseRequest): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.openDocumentPaths.delete(normalizePathSlashes(request.relPath));
    await this.lspSupervisor.didClose(request);
  }

  async lspDefinition(request: LspDocumentPositionRequest): Promise<LspDefinitionResult> {
    if (this.disposed) {
      return { locations: [] };
    }
    return this.lspSupervisor.definition(request);
  }

  async lspHover(request: LspDocumentPositionRequest): Promise<LspHoverResult | null> {
    if (this.disposed) {
      return null;
    }
    return this.lspSupervisor.hover(request);
  }

  async lspCompletion(request: LspCompletionRequest): Promise<LspCompletionResult> {
    if (this.disposed) {
      return { isIncomplete: false, items: [] };
    }
    return this.lspSupervisor.completion(request);
  }

  dispose(): void {
    this.disposed = true;
    this.clearPendingTimer();
    this.recentSelfWrites.clear();
    this.unsubscribeStore();
    this.lspSupervisor.disposeSync();
    this.store.clearAll();
  }

  async disposeAsync(): Promise<void> {
    this.disposed = true;
    this.clearPendingTimer();
    this.recentSelfWrites.clear();
    this.unsubscribeStore();
    await this.lspSupervisor.dispose();
    this.store.clearAll();
  }

  private handleLocalMutation(relPath?: string): void {
    if (this.disposed || !this.store.getWorkspaceRoot()) {
      return;
    }

    if (relPath) {
      const normalized = normalizePathSlashes(relPath);
      this.pruneOldSelfWrites();
      this.recentSelfWrites.set(normalized, Date.now());
      if (!isDiagnosticsRelevantFile(normalized)) {
        return;
      }
    }

    this.scheduleCheck(this.saveDebounceMs);
  }

  private scheduleCheck(delayMs: number): void {
    this.clearPendingTimer();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (!this.disposed && this.store.getWorkspaceRoot()) {
        void this.runChecks();
      }
    }, delayMs);
  }

  private clearPendingTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private pruneOldSelfWrites(): void {
    const cutoff = Date.now() - RECENT_WRITE_TTL_MS;
    for (const [key, timestamp] of this.recentSelfWrites) {
      if (timestamp < cutoff) {
        this.recentSelfWrites.delete(key);
      }
    }
  }
}
