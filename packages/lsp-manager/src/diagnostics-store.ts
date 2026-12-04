import {
  type DiagnosticItem,
  type DiagnosticSeverity,
  type DiagnosticSource,
  type DiagnosticsSnapshot,
  type DiagnosticsSummary,
  isSameNormalizedPath,
  type RunProjectCheckRequest,
} from "@picode/protocol";
import { runCliChecks, toWorkspaceDiagnosticFile } from "./cli-checker.js";

export type DiagnosticsListener = (snapshot: DiagnosticsSnapshot) => void;

export interface DiagnosticsStoreOptions {
  workspaceRoot?: string | null;
  defaultTimeoutMs?: number;
}

export interface DiagnosticsRunOptions extends RunProjectCheckRequest {
  workspaceRoot?: string;
  extraSearchRoots?: string[];
  timeoutMs?: number;
}

export interface AgentDiagnosticsFormatOptions {
  maxItems?: number;
  includeSources?: DiagnosticSource[];
}

const SEVERITY_WEIGHT: Record<DiagnosticSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
  hint: 3,
};

function compareDiagnostics(a: DiagnosticItem, b: DiagnosticItem): number {
  const severityDiff = SEVERITY_WEIGHT[a.severity] - SEVERITY_WEIGHT[b.severity];
  if (severityDiff !== 0) {
    return severityDiff;
  }

  const fileDiff = a.file.localeCompare(b.file);
  if (fileDiff !== 0) {
    return fileDiff;
  }

  if (a.line !== b.line) {
    return a.line - b.line;
  }

  if (a.column !== b.column) {
    return a.column - b.column;
  }

  return a.source.localeCompare(b.source);
}

function summarizeDiagnostics(items: DiagnosticItem[]): DiagnosticsSummary {
  let errors = 0;
  let warnings = 0;
  let infos = 0;

  for (const item of items) {
    if (item.severity === "error") {
      errors += 1;
    } else if (item.severity === "warning") {
      warnings += 1;
    } else {
      infos += 1;
    }
  }

  return {
    errors,
    warnings,
    infos,
    total: items.length,
  };
}

/**
 * Centralized diagnostics state shared between UI panels/Monaco markers and agent context injection.
 */
export class DiagnosticsStore {
  private workspaceRoot: string | null;
  private readonly defaultTimeoutMs: number;
  private checkedAt = 0;
  private running = false;
  private runGeneration = 0;
  private activeAbortController: AbortController | null = null;
  private readonly itemsBySource = new Map<DiagnosticSource, DiagnosticItem[]>();
  private readonly lspSyncedFiles = new Set<string>();
  private checkerErrors: string[] = [];
  private readonly listeners = new Set<DiagnosticsListener>();

  constructor(options: DiagnosticsStoreOptions = {}) {
    this.workspaceRoot = options.workspaceRoot ?? null;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 60_000;
  }

  getWorkspaceRoot(): string | null {
    return this.workspaceRoot;
  }

  /**
   * Switch active workspace root, aborting stale check runs and resetting accumulated diagnostics.
   */
  setWorkspaceRoot(workspaceRoot: string | null): DiagnosticsSnapshot {
    if (this.workspaceRoot === workspaceRoot) {
      return this.getSnapshot();
    }

    this.abortActiveRun();
    this.workspaceRoot = workspaceRoot;
    this.itemsBySource.clear();
    this.lspSyncedFiles.clear();
    this.checkerErrors = [];
    this.checkedAt = 0;
    this.running = false;
    return this.emitSnapshot();
  }

  subscribe(listener: DiagnosticsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Replace all diagnostics belonging to a single source while preserving other sources.
   */
  replaceSourceDiagnostics(
    source: DiagnosticSource,
    items: DiagnosticItem[],
    options: { checkedAt?: number; checkerErrors?: string[] } = {},
  ): DiagnosticsSnapshot {
    const normalizedItems = items.map((item) => this.normalizeItem(item, source));
    this.itemsBySource.set(source, normalizedItems);
    if (options.checkedAt !== undefined) {
      this.checkedAt = options.checkedAt;
    } else if (this.checkedAt === 0) {
      this.checkedAt = Date.now();
    }
    if (options.checkerErrors !== undefined) {
      this.checkerErrors = [...options.checkerErrors];
    }
    return this.emitSnapshot();
  }

  /**
   * Update diagnostics for one specific file and source (used by live LSP publishDiagnostics).
   */
  setFileDiagnostics(
    filePath: string,
    source: DiagnosticSource,
    items: DiagnosticItem[],
  ): DiagnosticsSnapshot {
    const targetFile = toWorkspaceDiagnosticFile(filePath, this.workspaceRoot).file;
    if (source === "lsp") {
      this.markLspSyncedFile(targetFile);
    }
    const existing = this.itemsBySource.get(source) ?? [];
    const retained = existing.filter((item) => !isSameNormalizedPath(item.file, targetFile));
    const normalizedIncoming = items.map((item) =>
      this.normalizeItem({ ...item, file: targetFile }, source),
    );
    this.itemsBySource.set(source, [...retained, ...normalizedIncoming]);
    this.checkedAt = Date.now();
    return this.emitSnapshot();
  }

  /**
   * Remove diagnostics belonging to a single file for a specific source.
   * For `"lsp"`, also releases live shadowing so disk `"tsc"` diagnostics can resurface on close.
   */
  clearFileDiagnostics(filePath: string, source: DiagnosticSource): DiagnosticsSnapshot {
    const targetFile = toWorkspaceDiagnosticFile(filePath, this.workspaceRoot).file;
    if (source === "lsp") {
      this.unmarkLspSyncedFile(targetFile);
    }
    const existing = this.itemsBySource.get(source);
    if (!existing) {
      return this.emitSnapshot();
    }
    const retained = existing.filter((item) => !isSameNormalizedPath(item.file, targetFile));
    if (retained.length === 0) {
      this.itemsBySource.delete(source);
    } else {
      this.itemsBySource.set(source, retained);
    }
    return this.emitSnapshot();
  }

  clearSource(source: DiagnosticSource): DiagnosticsSnapshot {
    if (source === "lsp") {
      this.lspSyncedFiles.clear();
    }
    this.itemsBySource.delete(source);
    return this.emitSnapshot();
  }

  clearAll(): DiagnosticsSnapshot {
    this.abortActiveRun();
    this.itemsBySource.clear();
    this.lspSyncedFiles.clear();
    this.checkerErrors = [];
    this.checkedAt = 0;
    this.running = false;
    return this.emitSnapshot();
  }

  /**
   * Run project CLI checkers for the active workspace root in an abort-safe generation-tracked flow.
   */
  async runProjectChecks(request: DiagnosticsRunOptions = {}): Promise<DiagnosticsSnapshot> {
    if (request.workspaceRoot !== undefined && request.workspaceRoot !== this.workspaceRoot) {
      this.setWorkspaceRoot(request.workspaceRoot);
    }

    const activeRoot = this.workspaceRoot;
    if (!activeRoot) {
      this.checkerErrors = ["No workspace root configured for diagnostics check."];
      this.running = false;
      this.checkedAt = Date.now();
      return this.emitSnapshot();
    }

    this.abortActiveRun();
    this.runGeneration += 1;
    const myGeneration = this.runGeneration;
    const controller = new AbortController();
    this.activeAbortController = controller;
    this.running = true;
    this.checkerErrors = [];
    this.emitSnapshot();

    try {
      const result = await runCliChecks({
        workspaceRoot: activeRoot,
        sources: request.sources,
        signal: controller.signal,
        timeoutMs: request.timeoutMs ?? this.defaultTimeoutMs,
        extraSearchRoots: request.extraSearchRoots,
      });

      if (myGeneration !== this.runGeneration || controller.signal.aborted) {
        return this.getSnapshot();
      }

      const itemsGroupedBySource = new Map<DiagnosticSource, DiagnosticItem[]>();
      for (const ranSource of result.ranSources) {
        itemsGroupedBySource.set(ranSource, []);
      }

      for (const item of result.items) {
        const list = itemsGroupedBySource.get(item.source) ?? [];
        list.push(this.normalizeItem(item, item.source));
        itemsGroupedBySource.set(item.source, list);
      }

      for (const [source, sourceItems] of itemsGroupedBySource) {
        this.itemsBySource.set(source, sourceItems);
      }

      this.checkerErrors = [...result.checkerErrors];
      this.checkedAt = Date.now();
      this.running = false;
      this.activeAbortController = null;
      return this.emitSnapshot();
    } catch (error) {
      if (myGeneration !== this.runGeneration || controller.signal.aborted) {
        return this.getSnapshot();
      }

      this.checkerErrors = [error instanceof Error ? error.message : String(error)];
      this.checkedAt = Date.now();
      this.running = false;
      this.activeAbortController = null;
      return this.emitSnapshot();
    }
  }

  /**
   * Query sorted diagnostics belonging to a single workspace-relative or absolute file path.
   */
  queryFile(filePath: string): DiagnosticItem[] {
    const normalizedTarget = toWorkspaceDiagnosticFile(filePath, this.workspaceRoot).file;
    return this.getSnapshot().items.filter((item) =>
      isSameNormalizedPath(item.file, normalizedTarget),
    );
  }

  /**
   * Build a deterministic, immutable snapshot of all active diagnostics.
   */
  getSnapshot(): DiagnosticsSnapshot {
    const items: DiagnosticItem[] = [];
    const sources: DiagnosticSource[] = [];

    for (const [source, sourceItems] of this.itemsBySource) {
      sources.push(source);
      if (source === "tsc" && this.lspSyncedFiles.size > 0) {
        for (const item of sourceItems) {
          if (!this.hasLspSyncedFile(item.file)) {
            items.push(item);
          }
        }
      } else {
        items.push(...sourceItems);
      }
    }

    items.sort(compareDiagnostics);
    sources.sort();

    return {
      workspaceRoot: this.workspaceRoot,
      checkedAt: this.checkedAt,
      running: this.running,
      sources,
      summary: summarizeDiagnostics(items),
      items,
      checkerErrors: [...this.checkerErrors],
    };
  }

  /**
   * Format active diagnostics concisely for AI agent prompt context or diagnostic tool responses.
   */
  formatForAgent(options: AgentDiagnosticsFormatOptions = {}): string {
    const snapshot = this.getSnapshot();
    const maxItems = options.maxItems ?? 50;
    const filteredItems = options.includeSources
      ? snapshot.items.filter((item) => options.includeSources?.includes(item.source))
      : snapshot.items;

    const lines: string[] = [
      `Diagnostics (${snapshot.summary.errors} errors, ${snapshot.summary.warnings} warnings, ${snapshot.summary.infos} infos)`,
    ];

    if (snapshot.checkerErrors.length > 0) {
      lines.push(`Checker errors: ${snapshot.checkerErrors.join(" | ")}`);
    }

    if (filteredItems.length === 0) {
      lines.push("No diagnostics reported.");
      return lines.join("\n");
    }

    const visibleItems = filteredItems.slice(0, maxItems);
    for (const item of visibleItems) {
      const codeSuffix = item.code !== undefined ? ` (${item.code})` : "";
      const singleLineMessage = item.message.replace(/\s*\r?\n\s*/g, " ");
      lines.push(
        `${item.severity.toUpperCase()} [${item.source}] ${item.file}:${item.line}:${item.column}${codeSuffix}: ${singleLineMessage}`,
      );
    }

    if (filteredItems.length > visibleItems.length) {
      lines.push(`... and ${filteredItems.length - visibleItems.length} more diagnostic(s).`);
    }

    return lines.join("\n");
  }

  private normalizeItem(item: DiagnosticItem, fallbackSource: DiagnosticSource): DiagnosticItem {
    const { file, uri } = toWorkspaceDiagnosticFile(item.file, this.workspaceRoot);
    return {
      ...item,
      file,
      uri: item.uri ?? uri,
      line: Math.max(1, item.line),
      column: Math.max(1, item.column),
      source: item.source ?? fallbackSource,
    };
  }

  private markLspSyncedFile(filePath: string): void {
    if (!this.hasLspSyncedFile(filePath)) {
      this.lspSyncedFiles.add(filePath);
    }
  }

  private unmarkLspSyncedFile(filePath: string): void {
    for (const tracked of this.lspSyncedFiles) {
      if (isSameNormalizedPath(tracked, filePath)) {
        this.lspSyncedFiles.delete(tracked);
      }
    }
  }

  private hasLspSyncedFile(filePath: string): boolean {
    for (const tracked of this.lspSyncedFiles) {
      if (isSameNormalizedPath(tracked, filePath)) {
        return true;
      }
    }
    return false;
  }

  private abortActiveRun(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  private emitSnapshot(): DiagnosticsSnapshot {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
    return snapshot;
  }
}
