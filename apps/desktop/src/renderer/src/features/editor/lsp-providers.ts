import type {
  LspCompletionResult,
  LspDefinitionResult,
  LspHoverResult,
  LspRange,
  PicodeBridge,
} from "@picode/protocol";
import type * as Monaco from "monaco-editor";
import { inferMonacoLanguage } from "./language-map";

const WORKSPACE_URI_PREFIX = "/workspace/";
const LSP_LANGUAGES = ["typescript", "javascript"];

export type LspBridgeClient = Pick<
  PicodeBridge,
  "lspDidOpen" | "lspDidChange" | "lspDidClose" | "lspDefinition" | "lspHover" | "lspCompletion"
>;

interface SyncedDocumentEntry {
  relPath: string;
  languageId: string;
  latestText: string;
  latestVersion: number;
  sentText: string;
  timer: ReturnType<typeof setTimeout> | null;
  pendingSync: Promise<void>;
}

/**
 * Determine whether a workspace-relative path should be synchronized with the TS/JS LSP server.
 */
export function isLspSupportedEditorPath(relPath: string): boolean {
  const lang = inferMonacoLanguage(relPath);
  return lang === "typescript" || lang === "javascript";
}

/**
 * Build the canonical Monaco model URI for a workspace-relative file path.
 */
export function toWorkspaceModelUri(monaco: typeof Monaco, relPath: string): Monaco.Uri {
  const clean = relPath.replace(/^\/+/, "");
  return monaco.Uri.parse(`file://${WORKSPACE_URI_PREFIX}${encodeURI(clean)}`);
}

/**
 * Extract the workspace-relative path from a Monaco workspace model URI.
 */
export function fromWorkspaceModelUri(uri: { scheme: string; path: string }): string | null {
  if (uri.scheme !== "file" || !uri.path.startsWith(WORKSPACE_URI_PREFIX)) {
    return null;
  }
  const encodedRel = uri.path.slice(WORKSPACE_URI_PREFIX.length);
  if (!encodedRel) {
    return null;
  }
  try {
    return decodeURI(encodedRel).replace(/^\/+/, "");
  } catch {
    return encodedRel.replace(/^\/+/, "");
  }
}

export function toMonacoRange(range: LspRange): Monaco.IRange {
  return {
    startLineNumber: range.startLine,
    startColumn: range.startColumn,
    endLineNumber: range.endLine,
    endColumn: range.endColumn,
  };
}

/**
 * Map 1-based LSP `CompletionItemKind` values to Monaco's `CompletionItemKind` enum.
 */
export function mapLspCompletionKindToMonaco(
  monaco: typeof Monaco,
  lspKind: number,
): Monaco.languages.CompletionItemKind {
  const K = monaco.languages.CompletionItemKind;
  switch (lspKind) {
    case 1:
      return K.Text;
    case 2:
      return K.Method;
    case 3:
      return K.Function;
    case 4:
      return K.Constructor;
    case 5:
      return K.Field;
    case 6:
      return K.Variable;
    case 7:
      return K.Class;
    case 8:
      return K.Interface;
    case 9:
      return K.Module;
    case 10:
      return K.Property;
    case 11:
      return K.Unit;
    case 12:
      return K.Value;
    case 13:
      return K.Enum;
    case 14:
      return K.Keyword;
    case 15:
      return K.Snippet;
    case 16:
      return K.Color;
    case 17:
      return K.File;
    case 18:
      return K.Reference;
    case 19:
      return K.Folder;
    case 20:
      return K.EnumMember;
    case 21:
      return K.Constant;
    case 22:
      return K.Struct;
    case 23:
      return K.Event;
    case 24:
      return K.Operator;
    case 25:
      return K.TypeParameter;
    default:
      return K.Text;
  }
}

export function toMonacoHover(result: LspHoverResult): Monaco.languages.Hover {
  return {
    contents: result.contents.map((block) => ({
      value: block.language ? `\`\`\`${block.language}\n${block.value}\n\`\`\`` : block.value,
    })),
    ...(result.range ? { range: toMonacoRange(result.range) } : {}),
  };
}

export function toMonacoDefinitions(
  monaco: typeof Monaco,
  result: LspDefinitionResult,
): Monaco.languages.Location[] {
  return result.locations
    .filter((loc) => loc.isWorkspaceFile)
    .map((loc) => ({
      uri: toWorkspaceModelUri(monaco, loc.file),
      range: toMonacoRange(loc.range),
    }));
}

export function toMonacoCompletionList(
  monaco: typeof Monaco,
  result: LspCompletionResult,
  fallbackRange: Monaco.IRange,
): Monaco.languages.CompletionList {
  return {
    incomplete: result.isIncomplete,
    suggestions: result.items.map((item) => ({
      label: item.label,
      kind: mapLspCompletionKindToMonaco(monaco, item.kind),
      detail: item.detail,
      documentation: item.documentation ? { value: item.documentation } : undefined,
      sortText: item.sortText,
      filterText: item.filterText,
      insertText: item.insertText,
      insertTextRules:
        item.insertTextFormat === "snippet"
          ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
          : undefined,
      range: item.textEditRange ? toMonacoRange(item.textEditRange) : fallbackRange,
    })),
  };
}

/**
 * Coordinates debounced LSP `didOpen` / `didChange` / `didClose` notifications for open Monaco models
 * and flushes pending edits before definition/hover/completion queries run.
 */
export class LspDocumentSyncManager {
  private readonly bridge: LspBridgeClient;
  private readonly debounceMs: number;
  private readonly docs = new Map<string, SyncedDocumentEntry>();
  private disposed = false;

  constructor(bridge: LspBridgeClient, debounceMs = 150) {
    this.bridge = bridge;
    this.debounceMs = debounceMs;
  }

  openDocument(relPath: string, version: number, text: string): void {
    if (this.disposed || !isLspSupportedEditorPath(relPath)) {
      return;
    }

    const existing = this.docs.get(relPath);
    if (existing) {
      this.scheduleChange(relPath, version, text);
      return;
    }

    const languageId = inferMonacoLanguage(relPath);
    const pendingSync = Promise.resolve(
      this.bridge.lspDidOpen({
        relPath,
        languageId,
        version,
        text,
      }),
    ).catch(() => {});

    this.docs.set(relPath, {
      relPath,
      languageId,
      latestText: text,
      latestVersion: version,
      sentText: text,
      timer: null,
      pendingSync,
    });
  }

  scheduleChange(relPath: string, version: number, text: string): void {
    if (this.disposed || !isLspSupportedEditorPath(relPath)) {
      return;
    }

    const entry = this.docs.get(relPath);
    if (!entry) {
      this.openDocument(relPath, version, text);
      return;
    }

    entry.latestText = text;
    entry.latestVersion = version;
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }

    entry.timer = setTimeout(() => {
      entry.timer = null;
      void this.flushPendingChange(relPath);
    }, this.debounceMs);
  }

  async flushPendingChange(relPath: string): Promise<void> {
    if (this.disposed) {
      return;
    }
    const entry = this.docs.get(relPath);
    if (!entry) {
      return;
    }

    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }

    if (entry.latestText !== entry.sentText) {
      const nextText = entry.latestText;
      const nextVersion = entry.latestVersion;
      entry.sentText = nextText;
      entry.pendingSync = entry.pendingSync
        .then(() =>
          this.bridge.lspDidChange({
            relPath,
            version: nextVersion,
            text: nextText,
          }),
        )
        .catch(() => {});
    }

    await entry.pendingSync;
  }

  closeDocument(relPath: string): void {
    const entry = this.docs.get(relPath);
    if (!entry) {
      return;
    }
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.docs.delete(relPath);
    void entry.pendingSync.then(() => this.bridge.lspDidClose({ relPath })).catch(() => {});
  }

  reset(): void {
    for (const entry of this.docs.values()) {
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
    }
    this.docs.clear();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const relPath of Array.from(this.docs.keys())) {
      this.closeDocument(relPath);
    }
  }
}

/**
 * Register Monaco LSP definition, hover, completion providers and cross-file editor opener.
 */
export function registerMonacoLspProviders(
  monaco: typeof Monaco,
  bridge: LspBridgeClient,
  syncManager: LspDocumentSyncManager,
  revealLocation: (relPath: string, line: number, column: number) => Promise<void>,
): Monaco.IDisposable {
  const openerDisposable = monaco.editor.registerEditorOpener({
    openCodeEditor: async (_source, resource, selectionOrPosition) => {
      const relPath = fromWorkspaceModelUri(resource);
      if (!relPath) {
        return false;
      }
      let line = 1;
      let column = 1;
      if (selectionOrPosition) {
        if ("startLineNumber" in selectionOrPosition) {
          line = selectionOrPosition.startLineNumber;
          column = selectionOrPosition.startColumn;
        } else {
          line = selectionOrPosition.lineNumber;
          column = selectionOrPosition.column;
        }
      }
      await revealLocation(relPath, line, column);
      return true;
    },
  });

  const definitionDisposable = monaco.languages.registerDefinitionProvider(LSP_LANGUAGES, {
    provideDefinition: async (model, position, token) => {
      const relPath = fromWorkspaceModelUri(model.uri);
      if (!relPath || !isLspSupportedEditorPath(relPath) || token.isCancellationRequested) {
        return null;
      }
      await syncManager.flushPendingChange(relPath);
      if (token.isCancellationRequested) {
        return null;
      }
      try {
        const result = await bridge.lspDefinition({
          relPath,
          line: position.lineNumber,
          column: position.column,
        });
        if (token.isCancellationRequested) {
          return null;
        }
        const locations = toMonacoDefinitions(monaco, result);
        return locations.length > 0 ? locations : null;
      } catch {
        return null;
      }
    },
  });

  const hoverDisposable = monaco.languages.registerHoverProvider(LSP_LANGUAGES, {
    provideHover: async (model, position, token) => {
      const relPath = fromWorkspaceModelUri(model.uri);
      if (!relPath || !isLspSupportedEditorPath(relPath) || token.isCancellationRequested) {
        return null;
      }
      await syncManager.flushPendingChange(relPath);
      if (token.isCancellationRequested) {
        return null;
      }
      try {
        const result = await bridge.lspHover({
          relPath,
          line: position.lineNumber,
          column: position.column,
        });
        if (!result || token.isCancellationRequested) {
          return null;
        }
        return toMonacoHover(result);
      } catch {
        return null;
      }
    },
  });

  const completionDisposable = monaco.languages.registerCompletionItemProvider(LSP_LANGUAGES, {
    triggerCharacters: [".", '"', "'", "/", "@", "<"],
    provideCompletionItems: async (model, position, context, token) => {
      const relPath = fromWorkspaceModelUri(model.uri);
      if (!relPath || !isLspSupportedEditorPath(relPath) || token.isCancellationRequested) {
        return { suggestions: [] };
      }
      await syncManager.flushPendingChange(relPath);
      if (token.isCancellationRequested) {
        return { suggestions: [] };
      }

      const word = model.getWordUntilPosition(position);
      const fallbackRange: Monaco.IRange = {
        startLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endLineNumber: position.lineNumber,
        endColumn: word.endColumn,
      };

      const triggerKind =
        context.triggerKind === monaco.languages.CompletionTriggerKind.TriggerCharacter
          ? 2
          : context.triggerKind ===
              monaco.languages.CompletionTriggerKind.TriggerForIncompleteCompletions
            ? 3
            : 1;

      try {
        const result = await bridge.lspCompletion({
          relPath,
          line: position.lineNumber,
          column: position.column,
          triggerCharacter: context.triggerCharacter,
          triggerKind,
        });
        if (token.isCancellationRequested) {
          return { suggestions: [] };
        }
        return toMonacoCompletionList(monaco, result, fallbackRange);
      } catch {
        return { suggestions: [] };
      }
    },
  });

  return {
    dispose: () => {
      openerDisposable.dispose();
      definitionDisposable.dispose();
      hoverDisposable.dispose();
      completionDisposable.dispose();
    },
  };
}
