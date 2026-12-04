import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type DiagnosticItem,
  type DiagnosticSeverity,
  fileUriToPath,
  isSameNormalizedPath,
  type LspCompletionItem,
  type LspCompletionRequest,
  type LspCompletionResult,
  type LspDefinitionResult,
  type LspDidChangeRequest,
  type LspDidCloseRequest,
  type LspDidOpenRequest,
  type LspDidSaveRequest,
  type LspDocumentPositionRequest,
  type LspHoverBlock,
  type LspHoverResult,
  type LspLocation,
  type LspRange,
  normalizePathSlashes,
  pathToFileUri,
} from "@picode/protocol";
import {
  collectAncestorDirectories,
  createDiagnosticId,
  toWorkspaceDiagnosticFile,
} from "./cli-checker.js";
import type { DiagnosticsStore } from "./diagnostics-store.js";
import { LspJsonRpcConnection } from "./lsp-jsonrpc.js";

const LSP_SUPPORTED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

const MAX_COMPLETION_ITEMS = 200;

export interface ResolvedLanguageServerExecutable {
  command: string;
  baseArgs: string[];
  isNodeScript: boolean;
  shell: boolean;
  tsserverPath: string | null;
}

export interface LspSupervisorOptions {
  diagnosticsStore: DiagnosticsStore;
  workspaceRoot?: string | null;
  extraSearchRoots?: string[];
  requestTimeoutMs?: number;
  onError?: (message: string) => void;
}

interface TrackedDocument {
  relPath: string;
  absPath: string;
  uri: string;
  languageId: string;
  lspVersion: number;
  sentVersion: number;
  text: string;
}

interface RawLspPosition {
  line?: number;
  character?: number;
}

interface RawLspRange {
  start?: RawLspPosition;
  end?: RawLspPosition;
}

interface RawLspDiagnostic {
  range?: RawLspRange;
  severity?: number;
  code?: string | number;
  message?: string;
}

interface RawPublishDiagnosticsParams {
  uri?: string;
  diagnostics?: RawLspDiagnostic[];
}

interface RawLspLocation {
  uri?: string;
  range?: RawLspRange;
}

interface RawLspLocationLink {
  targetUri?: string;
  targetRange?: RawLspRange;
  targetSelectionRange?: RawLspRange;
}

interface RawMarkupContent {
  kind?: string;
  value?: string;
}

type RawMarkedString = string | { language?: string; value?: string };

interface RawLspHover {
  contents?: RawMarkupContent | RawMarkedString | RawMarkedString[];
  range?: RawLspRange;
}

interface RawLspCompletionItem {
  label?: string;
  kind?: number;
  detail?: string;
  documentation?: string | RawMarkupContent;
  sortText?: string;
  filterText?: string;
  insertText?: string;
  insertTextFormat?: number;
  textEdit?:
    | { range?: RawLspRange; newText?: string }
    | { insert?: RawLspRange; replace?: RawLspRange; newText?: string };
}

interface RawLspCompletionList {
  isIncomplete?: boolean;
  items?: RawLspCompletionItem[];
}

function resolveInsideWorkspace(
  workspaceRoot: string,
  rawRelPath: string,
): {
  relPath: string;
  absPath: string;
} | null {
  const relNormalized = normalizeRelPath(rawRelPath);
  if (!relNormalized || isAbsolute(rawRelPath)) {
    return null;
  }
  const resolvedRoot = resolve(workspaceRoot);
  const absPath = resolve(resolvedRoot, relNormalized);
  const rel = normalizePathSlashes(relative(resolvedRoot, absPath));
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    return null;
  }
  return { relPath: rel, absPath };
}

function normalizeRelPath(relPath: string): string {
  return normalizePathSlashes(relPath).replace(/^\/+/, "");
}

/**
 * Determine whether a workspace-relative path belongs to a TypeScript/JavaScript LSP file.
 */
export function isLspSupportedFile(relPath: string): boolean {
  const normalized = normalizeRelPath(relPath);
  if (!normalized) {
    return false;
  }
  const ext = posix.extname(normalized).toLowerCase();
  return LSP_SUPPORTED_EXTENSIONS.has(ext);
}

/**
 * Map a file path (and optional Monaco language ID) to the exact LSP `languageId`.
 */
export function toLspLanguageId(relPath: string, fallbackLanguageId?: string): string {
  const ext = posix.extname(normalizeRelPath(relPath)).toLowerCase();
  switch (ext) {
    case ".tsx":
      return "typescriptreact";
    case ".jsx":
      return "javascriptreact";
    case ".ts":
    case ".mts":
    case ".cts":
      return "typescript";
    case ".js":
    case ".mjs":
    case ".cjs":
      return "javascript";
    default:
      return fallbackLanguageId ?? "plaintext";
  }
}

/**
 * Resolve `typescript-language-server` and `typescript/lib/tsserver.js` using ancestor search,
 * preferring Node JS entry points with `ELECTRON_RUN_AS_NODE=1` on Electron Main.
 */
export function resolveLanguageServerExecutable(
  workspaceRoot: string,
  extraSearchRoots: string[] = [],
): ResolvedLanguageServerExecutable {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const searchDirs = collectAncestorDirectories([
    workspaceRoot,
    ...extraSearchRoots,
    moduleDir,
    process.cwd(),
  ]);

  let tsserverPath: string | null = null;
  for (const dir of searchDirs) {
    const tsCandidate = join(dir, "node_modules", "typescript", "lib", "tsserver.js");
    const unpackedTs = tsCandidate.replace(/app\.asar([\\/])/g, "app.asar.unpacked$1");
    if (unpackedTs !== tsCandidate && existsSync(unpackedTs)) {
      tsserverPath = unpackedTs;
      break;
    }
    if (existsSync(tsCandidate)) {
      tsserverPath = tsCandidate;
      break;
    }
  }

  for (const dir of searchDirs) {
    const cliCandidate = join(dir, "node_modules", "typescript-language-server", "lib", "cli.mjs");
    const unpackedCli = cliCandidate.replace(/app\.asar([\\/])/g, "app.asar.unpacked$1");
    if (unpackedCli !== cliCandidate && existsSync(unpackedCli)) {
      return {
        command: process.execPath,
        baseArgs: [unpackedCli, "--stdio"],
        isNodeScript: true,
        shell: false,
        tsserverPath,
      };
    }
    if (existsSync(cliCandidate)) {
      return {
        command: process.execPath,
        baseArgs: [cliCandidate, "--stdio"],
        isNodeScript: true,
        shell: false,
        tsserverPath,
      };
    }
  }

  const binFileName =
    process.platform === "win32" ? "typescript-language-server.cmd" : "typescript-language-server";

  for (const dir of searchDirs) {
    const binCandidate = join(dir, "node_modules", ".bin", binFileName);
    if (existsSync(binCandidate)) {
      return {
        command: binCandidate,
        baseArgs: ["--stdio"],
        isNodeScript: false,
        shell: process.platform === "win32",
        tsserverPath,
      };
    }
  }

  return {
    command: binFileName,
    baseArgs: ["--stdio"],
    isNodeScript: false,
    shell: process.platform === "win32",
    tsserverPath,
  };
}

function mapLspSeverity(severity: number | undefined): DiagnosticSeverity {
  switch (severity) {
    case 1:
      return "error";
    case 2:
      return "warning";
    case 3:
      return "info";
    case 4:
      return "hint";
    default:
      return "error";
  }
}

function toOneBasedRange(raw: RawLspRange | undefined): LspRange {
  const startLine = Math.max(1, (raw?.start?.line ?? 0) + 1);
  const startColumn = Math.max(1, (raw?.start?.character ?? 0) + 1);
  const endLine = Math.max(startLine, (raw?.end?.line ?? raw?.start?.line ?? 0) + 1);
  const rawEndCol = (raw?.end?.character ?? raw?.start?.character ?? 0) + 1;
  const endColumn = Math.max(endLine === startLine ? startColumn : 1, rawEndCol);

  return {
    startLine,
    startColumn,
    endLine,
    endColumn,
  };
}

function normalizeHoverBlock(entry: RawMarkupContent | RawMarkedString): LspHoverBlock | null {
  if (typeof entry === "string") {
    return entry ? { value: entry } : null;
  }
  if (!entry || typeof entry.value !== "string" || !entry.value) {
    return null;
  }
  if ("language" in entry && typeof entry.language === "string" && entry.language) {
    return { language: entry.language, value: entry.value };
  }
  return { value: entry.value };
}

function extractHoverBlocks(
  contents: RawMarkupContent | RawMarkedString | RawMarkedString[] | undefined,
): LspHoverBlock[] {
  if (!contents) {
    return [];
  }
  if (Array.isArray(contents)) {
    const blocks: LspHoverBlock[] = [];
    for (const entry of contents) {
      const normalized = normalizeHoverBlock(entry);
      if (normalized) {
        blocks.push(normalized);
      }
    }
    return blocks;
  }
  const single = normalizeHoverBlock(contents);
  return single ? [single] : [];
}

function extractDocumentation(doc: string | RawMarkupContent | undefined): string | undefined {
  if (typeof doc === "string") {
    return doc || undefined;
  }
  if (doc && typeof doc.value === "string" && doc.value) {
    return doc.value;
  }
  return undefined;
}

function extractTextEditRange(edit: RawLspCompletionItem["textEdit"]): LspRange | undefined {
  if (!edit) {
    return undefined;
  }
  if ("range" in edit && edit.range) {
    return toOneBasedRange(edit.range);
  }
  if ("replace" in edit && edit.replace) {
    return toOneBasedRange(edit.replace);
  }
  if ("insert" in edit && edit.insert) {
    return toOneBasedRange(edit.insert);
  }
  return undefined;
}

/**
 * Supervises a `typescript-language-server --stdio` process for the active workspace,
 * pushing live diagnostics to `DiagnosticsStore` and serving definition/hover/completion RPCs.
 */
export class LspSupervisor {
  private readonly diagnosticsStore: DiagnosticsStore;
  private readonly extraSearchRoots: string[];
  private readonly requestTimeoutMs: number;
  private readonly onError?: (message: string) => void;

  private workspaceRoot: string | null;
  private workspaceGeneration = 0;
  private documents = new Map<string, TrackedDocument>();
  private child: ChildProcessWithoutNullStreams | null = null;
  private connection: LspJsonRpcConnection | null = null;
  private startPromise: Promise<void> | null = null;
  private startFailed = false;
  private disposed = false;

  constructor(options: LspSupervisorOptions) {
    this.diagnosticsStore = options.diagnosticsStore;
    this.workspaceRoot = options.workspaceRoot ?? null;
    this.extraSearchRoots = options.extraSearchRoots ?? [];
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
    this.onError = options.onError;
  }

  getWorkspaceRoot(): string | null {
    return this.workspaceRoot;
  }

  hasDocument(relPath: string): boolean {
    return this.findDocument(relPath) !== undefined;
  }

  isRunning(): boolean {
    return Boolean(this.child && this.connection && !this.connection.isDisposed());
  }

  setWorkspaceRoot(rootPath: string | null): void {
    const same =
      (this.workspaceRoot === null && rootPath === null) ||
      (this.workspaceRoot !== null &&
        rootPath !== null &&
        isSameNormalizedPath(this.workspaceRoot, rootPath));
    if (same) {
      return;
    }

    this.workspaceGeneration += 1;
    this.workspaceRoot = rootPath;
    this.startFailed = false;
    this.documents.clear();
    this.stopServerImmediate();
    this.diagnosticsStore.clearSource("lsp");
  }

  async didOpen(request: LspDidOpenRequest): Promise<void> {
    if (this.disposed || !this.workspaceRoot || !isLspSupportedFile(request.relPath)) {
      return;
    }

    const target = resolveInsideWorkspace(this.workspaceRoot, request.relPath);
    if (!target) {
      return;
    }
    const { relPath, absPath } = target;
    const existing = this.findDocument(relPath);
    if (existing) {
      if (existing.sentVersion > 0) {
        if (existing.text !== request.text) {
          await this.didChange({
            relPath: existing.relPath,
            version: request.version,
            text: request.text,
          });
        }
        return;
      }

      existing.text = request.text;
      existing.lspVersion += 1;
      await this.ensureStarted();
      this.syncSingleDocument(existing);
      return;
    }

    const doc: TrackedDocument = {
      relPath,
      absPath,
      uri: pathToFileUri(absPath),
      languageId: toLspLanguageId(relPath, request.languageId),
      lspVersion: 1,
      sentVersion: 0,
      text: request.text,
    };
    this.documents.set(relPath, doc);

    await this.ensureStarted();
    if (this.findDocument(relPath) === doc) {
      this.syncSingleDocument(doc);
    }
  }

  async didChange(request: LspDidChangeRequest): Promise<void> {
    if (this.disposed || !this.workspaceRoot || !isLspSupportedFile(request.relPath)) {
      return;
    }

    const relPath = normalizeRelPath(request.relPath);
    const doc = this.findDocument(relPath);
    if (!doc) {
      await this.didOpen({
        relPath,
        languageId: toLspLanguageId(relPath),
        version: request.version,
        text: request.text,
      });
      return;
    }

    if (doc.text === request.text) {
      return;
    }

    doc.text = request.text;
    doc.lspVersion += 1;

    await this.ensureStarted();
    if (this.findDocument(relPath) === doc) {
      this.syncSingleDocument(doc);
    }
  }

  async didSave(request: LspDidSaveRequest): Promise<void> {
    if (this.disposed || !this.workspaceRoot || !isLspSupportedFile(request.relPath)) {
      return;
    }

    const doc = this.findDocument(request.relPath);
    if (!doc) {
      return;
    }

    if (request.text !== undefined && doc.text !== request.text) {
      doc.text = request.text;
      doc.lspVersion += 1;
    }

    await this.ensureStarted();
    if (
      this.findDocument(request.relPath) !== doc ||
      !this.connection ||
      this.connection.isDisposed()
    ) {
      return;
    }

    this.syncSingleDocument(doc);
    if (doc.sentVersion > 0) {
      this.connection.notify("textDocument/didSave", {
        textDocument: { uri: doc.uri },
        ...(request.text !== undefined ? { text: request.text } : {}),
      });
    }
  }

  async didClose(request: LspDidCloseRequest): Promise<void> {
    if (!isLspSupportedFile(request.relPath)) {
      return;
    }

    const doc = this.findDocument(request.relPath);
    if (!doc) {
      return;
    }

    this.documents.delete(doc.relPath);
    if (doc.sentVersion > 0 && this.connection && !this.connection.isDisposed()) {
      this.connection.notify("textDocument/didClose", {
        textDocument: { uri: doc.uri },
      });
    }
    this.diagnosticsStore.clearFileDiagnostics(doc.relPath, "lsp");
  }

  async definition(request: LspDocumentPositionRequest): Promise<LspDefinitionResult> {
    const readyDoc = await this.prepareDocumentForQuery(request.relPath);
    if (!readyDoc || !this.connection || !this.workspaceRoot) {
      return { locations: [] };
    }

    const raw = await this.connection.request<
      RawLspLocation | RawLspLocation[] | RawLspLocationLink[] | null
    >("textDocument/definition", {
      textDocument: { uri: readyDoc.uri },
      position: {
        line: Math.max(0, request.line - 1),
        character: Math.max(0, request.column - 1),
      },
    });

    if (!raw) {
      return { locations: [] };
    }

    const rawEntries = Array.isArray(raw) ? raw : [raw];
    const locations: LspLocation[] = [];
    const seen = new Set<string>();

    for (const entry of rawEntries) {
      if (!entry || typeof entry !== "object") {
        continue;
      }

      const rawUri =
        "targetUri" in entry ? entry.targetUri : "uri" in entry ? entry.uri : undefined;
      const rawRange =
        "targetSelectionRange" in entry && entry.targetSelectionRange
          ? entry.targetSelectionRange
          : "targetRange" in entry && entry.targetRange
            ? entry.targetRange
            : "range" in entry
              ? entry.range
              : undefined;

      if (typeof rawUri !== "string" || !rawUri) {
        continue;
      }

      const fsPath = fileUriToPath(rawUri);
      if (!fsPath) {
        continue;
      }

      const { file, uri } = toWorkspaceDiagnosticFile(fsPath, this.workspaceRoot);
      const isWorkspaceFile = !file.startsWith("..") && !isAbsolute(file);
      const range = toOneBasedRange(rawRange);
      const dedupeKey = `${uri}:${range.startLine}:${range.startColumn}:${range.endLine}:${range.endColumn}`;

      if (seen.has(dedupeKey)) {
        continue;
      }
      seen.add(dedupeKey);

      locations.push({
        file,
        uri,
        isWorkspaceFile,
        range,
      });
    }

    return { locations };
  }

  async hover(request: LspDocumentPositionRequest): Promise<LspHoverResult | null> {
    const readyDoc = await this.prepareDocumentForQuery(request.relPath);
    if (!readyDoc || !this.connection) {
      return null;
    }

    const raw = await this.connection.request<RawLspHover | null>("textDocument/hover", {
      textDocument: { uri: readyDoc.uri },
      position: {
        line: Math.max(0, request.line - 1),
        character: Math.max(0, request.column - 1),
      },
    });

    if (!raw) {
      return null;
    }

    const contents = extractHoverBlocks(raw.contents);
    if (contents.length === 0) {
      return null;
    }

    return {
      contents,
      ...(raw.range ? { range: toOneBasedRange(raw.range) } : {}),
    };
  }

  async completion(request: LspCompletionRequest): Promise<LspCompletionResult> {
    const readyDoc = await this.prepareDocumentForQuery(request.relPath);
    if (!readyDoc || !this.connection) {
      return { isIncomplete: false, items: [] };
    }

    const context: Record<string, unknown> = {
      triggerKind: request.triggerKind ?? 1,
    };
    if (request.triggerCharacter) {
      context.triggerCharacter = request.triggerCharacter;
    }

    const raw = await this.connection.request<RawLspCompletionItem[] | RawLspCompletionList | null>(
      "textDocument/completion",
      {
        textDocument: { uri: readyDoc.uri },
        position: {
          line: Math.max(0, request.line - 1),
          character: Math.max(0, request.column - 1),
        },
        context,
      },
    );

    if (!raw) {
      return { isIncomplete: false, items: [] };
    }

    const isIncomplete = !Array.isArray(raw) && Boolean(raw.isIncomplete);
    const rawItems = Array.isArray(raw) ? raw : (raw.items ?? []);

    const normalized: LspCompletionItem[] = [];
    for (const rawItem of rawItems) {
      if (!rawItem || typeof rawItem.label !== "string" || !rawItem.label) {
        continue;
      }

      const textEditRange = extractTextEditRange(rawItem.textEdit);
      const editNewText =
        rawItem.textEdit && typeof rawItem.textEdit.newText === "string"
          ? rawItem.textEdit.newText
          : undefined;
      const insertText = editNewText ?? rawItem.insertText ?? rawItem.label;
      const documentation = extractDocumentation(rawItem.documentation);

      const item: LspCompletionItem = {
        label: rawItem.label,
        kind: typeof rawItem.kind === "number" && rawItem.kind >= 1 ? rawItem.kind : 1,
        insertText,
        insertTextFormat: rawItem.insertTextFormat === 2 ? "snippet" : "plain",
      };

      if (typeof rawItem.detail === "string" && rawItem.detail) {
        item.detail = rawItem.detail;
      }
      if (documentation) {
        item.documentation = documentation;
      }
      if (typeof rawItem.sortText === "string" && rawItem.sortText) {
        item.sortText = rawItem.sortText;
      }
      if (typeof rawItem.filterText === "string" && rawItem.filterText) {
        item.filterText = rawItem.filterText;
      }
      if (textEditRange) {
        item.textEditRange = textEditRange;
      }

      normalized.push(item);
    }

    normalized.sort((a, b) => (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label));

    return {
      isIncomplete,
      items: normalized.slice(0, MAX_COMPLETION_ITEMS),
    };
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.workspaceGeneration += 1;
    this.documents.clear();

    const conn = this.connection;
    const child = this.child;
    this.connection = null;
    this.child = null;
    this.startPromise = null;

    if (conn && !conn.isDisposed()) {
      try {
        await Promise.race([
          conn.request("shutdown", undefined, 400),
          new Promise<void>((resolveWait) => setTimeout(resolveWait, 400)),
        ]);
        conn.notify("exit");
      } catch {
        // fallback to forced kill below
      }
      conn.dispose("LspSupervisor disposed");
    }

    if (child && child.exitCode === null && child.signalCode === null) {
      if (!child.killed) {
        child.kill();
      }
      await Promise.race([
        new Promise<void>((resolveExit) => {
          child.once("exit", () => resolveExit());
          child.once("close", () => resolveExit());
        }),
        new Promise<void>((resolveWait) => setTimeout(resolveWait, 1000)),
      ]);
    }
    this.diagnosticsStore.clearSource("lsp");
  }

  disposeSync(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.workspaceGeneration += 1;
    this.documents.clear();
    this.stopServerImmediate();
    this.diagnosticsStore.clearSource("lsp");
  }

  private findDocument(relPath: string): TrackedDocument | undefined {
    const normalized = normalizeRelPath(relPath);
    const direct = this.documents.get(normalized);
    if (direct) {
      return direct;
    }
    for (const doc of this.documents.values()) {
      if (isSameNormalizedPath(doc.relPath, normalized)) {
        return doc;
      }
    }
    return undefined;
  }

  private async prepareDocumentForQuery(relPath: string): Promise<TrackedDocument | null> {
    if (this.disposed || !this.workspaceRoot || !isLspSupportedFile(relPath)) {
      return null;
    }
    const doc = this.findDocument(relPath);
    if (!doc) {
      return null;
    }

    await this.ensureStarted();
    if (this.disposed || !this.connection || this.connection.isDisposed()) {
      return null;
    }
    if (this.findDocument(relPath) !== doc) {
      return null;
    }

    this.syncSingleDocument(doc);
    return doc;
  }

  private async ensureStarted(): Promise<void> {
    if (this.disposed || !this.workspaceRoot || this.startFailed) {
      return;
    }
    if (this.connection && !this.connection.isDisposed()) {
      return;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    const expectedGeneration = this.workspaceGeneration;
    const activeRoot = this.workspaceRoot;

    this.startPromise = (async () => {
      try {
        await this.launchServer(activeRoot, expectedGeneration);
      } catch (error) {
        this.startFailed = true;
        this.stopServerImmediate();
        this.onError?.(error instanceof Error ? error.message : String(error));
      } finally {
        this.startPromise = null;
      }
    })();

    return this.startPromise;
  }

  private async launchServer(workspaceRoot: string, expectedGeneration: number): Promise<void> {
    const executable = resolveLanguageServerExecutable(workspaceRoot, this.extraSearchRoots);
    const env = executable.isNodeScript
      ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
      : { ...process.env };

    const child = spawn(executable.command, executable.baseArgs, {
      cwd: workspaceRoot,
      env,
      shell: executable.shell,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const stderrChunks: string[] = [];
    child.stderr.on("data", (chunk: Buffer | string) => {
      stderrChunks.push(chunk.toString());
    });

    const spawnExitPromise = new Promise<never>((_resolve, reject) => {
      child.once("error", (err) => {
        reject(new Error(`Failed to spawn typescript-language-server: ${err.message}`));
      });
      child.once("exit", (code, signal) => {
        const stderr = stderrChunks.join("").trim();
        reject(
          new Error(
            `typescript-language-server exited before initialize (code=${String(code)}, signal=${String(signal)})${stderr ? `: ${stderr}` : ""}`,
          ),
        );
      });
    });

    const connection = new LspJsonRpcConnection({
      input: child.stdout,
      output: child.stdin,
      requestTimeoutMs: this.requestTimeoutMs,
      onError: (err) => {
        this.onError?.(err.message);
      },
    });

    connection.onNotification("textDocument/publishDiagnostics", (params) => {
      if (this.workspaceGeneration !== expectedGeneration || this.disposed) {
        return;
      }
      this.handlePublishDiagnostics(workspaceRoot, params as RawPublishDiagnosticsParams);
    });

    this.child = child;
    this.connection = connection;

    const rootUri = pathToFileUri(workspaceRoot);
    const initializationOptions: Record<string, unknown> = {
      hostInfo: "pi-code",
    };
    if (executable.tsserverPath) {
      initializationOptions.tsserver = { path: executable.tsserverPath };
    }

    await Promise.race([
      connection.request("initialize", {
        processId: process.pid,
        rootUri,
        rootPath: workspaceRoot,
        workspaceFolders: [
          {
            uri: rootUri,
            name: basename(workspaceRoot) || workspaceRoot,
          },
        ],
        initializationOptions,
        capabilities: {
          workspace: {
            workspaceFolders: true,
            configuration: true,
          },
          textDocument: {
            synchronization: {
              dynamicRegistration: false,
              willSave: false,
              willSaveWaitUntil: false,
              didSave: true,
            },
            publishDiagnostics: {
              relatedInformation: false,
            },
            definition: {
              dynamicRegistration: false,
              linkSupport: true,
            },
            hover: {
              dynamicRegistration: false,
              contentFormat: ["markdown", "plaintext"],
            },
            completion: {
              dynamicRegistration: false,
              completionItem: {
                snippetSupport: true,
                documentationFormat: ["markdown", "plaintext"],
                insertReplaceSupport: false,
              },
            },
          },
        },
      }),
      spawnExitPromise,
    ]);

    if (
      this.workspaceGeneration !== expectedGeneration ||
      this.disposed ||
      connection.isDisposed()
    ) {
      connection.dispose("Workspace changed during LSP initialize");
      if (!child.killed) {
        child.kill();
      }
      return;
    }

    child.on("exit", () => {
      if (this.child === child) {
        this.child = null;
        this.connection?.dispose("typescript-language-server exited");
        this.connection = null;
        for (const doc of this.documents.values()) {
          doc.sentVersion = 0;
        }
      }
    });

    connection.notify("initialized", {});

    for (const doc of this.documents.values()) {
      this.syncSingleDocument(doc);
    }
  }

  private syncSingleDocument(doc: TrackedDocument): void {
    if (!this.connection || this.connection.isDisposed()) {
      return;
    }

    if (doc.sentVersion === 0) {
      const targetVersion = doc.lspVersion;
      doc.sentVersion = targetVersion;
      this.connection.notify("textDocument/didOpen", {
        textDocument: {
          uri: doc.uri,
          languageId: doc.languageId,
          version: targetVersion,
          text: doc.text,
        },
      });
      return;
    }

    if (doc.sentVersion < doc.lspVersion) {
      const targetVersion = doc.lspVersion;
      doc.sentVersion = targetVersion;
      this.connection.notify("textDocument/didChange", {
        textDocument: {
          uri: doc.uri,
          version: targetVersion,
        },
        contentChanges: [{ text: doc.text }],
      });
    }
  }

  private handlePublishDiagnostics(
    workspaceRoot: string,
    params: RawPublishDiagnosticsParams | undefined,
  ): void {
    if (!params || typeof params.uri !== "string" || !Array.isArray(params.diagnostics)) {
      return;
    }

    const fsPath = fileUriToPath(params.uri);
    if (!fsPath) {
      return;
    }

    const { file, uri } = toWorkspaceDiagnosticFile(fsPath, workspaceRoot);
    if (file.startsWith("..") || isAbsolute(file)) {
      return;
    }

    const occurrences = new Map<string, number>();
    const items: DiagnosticItem[] = [];

    for (const diag of params.diagnostics) {
      if (!diag || typeof diag.message !== "string") {
        continue;
      }
      const message = diag.message.trim();
      if (!message) {
        continue;
      }

      const range = toOneBasedRange(diag.range);
      const code =
        typeof diag.code === "string" || typeof diag.code === "number" ? diag.code : undefined;
      const countKey = `${file}:${range.startLine}:${range.startColumn}:${String(code ?? "none")}`;
      const count = occurrences.get(countKey) ?? 0;
      occurrences.set(countKey, count + 1);

      const item: DiagnosticItem = {
        id: createDiagnosticId("lsp", file, range.startLine, range.startColumn, code, count),
        file,
        uri,
        line: range.startLine,
        column: range.startColumn,
        endLine: range.endLine,
        endColumn: range.endColumn,
        severity: mapLspSeverity(diag.severity),
        source: "lsp",
        message,
      };

      if (code !== undefined) {
        item.code = code;
      }

      items.push(item);
    }

    this.diagnosticsStore.setFileDiagnostics(file, "lsp", items);
  }

  private stopServerImmediate(): void {
    const conn = this.connection;
    const child = this.child;
    this.connection = null;
    this.child = null;
    this.startPromise = null;

    if (conn && !conn.isDisposed()) {
      conn.notify("exit");
      conn.dispose("LSP server stopped");
    }
    if (child && !child.killed) {
      child.kill();
    }
  }
}
