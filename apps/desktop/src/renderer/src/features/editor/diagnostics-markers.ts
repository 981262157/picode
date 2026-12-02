import {
  type DiagnosticItem,
  type DiagnosticSeverity,
  type DiagnosticsSnapshot,
  isSameNormalizedPath,
} from "@picode/protocol";
import type * as Monaco from "monaco-editor";

export const DIAGNOSTICS_MARKER_OWNER = "picode-diagnostics";

export interface MarkerTextMetrics {
  getLineCount: () => number;
  getLineMaxColumn: (lineNumber: number) => number;
  getWordAtPosition?: (position: { lineNumber: number; column: number }) => {
    startColumn: number;
    endColumn: number;
  } | null;
}

export function mapSeverityToMonaco(
  monaco: typeof Monaco,
  severity: DiagnosticSeverity,
): Monaco.MarkerSeverity {
  switch (severity) {
    case "error":
      return monaco.MarkerSeverity.Error;
    case "warning":
      return monaco.MarkerSeverity.Warning;
    case "info":
      return monaco.MarkerSeverity.Info;
    case "hint":
      return monaco.MarkerSeverity.Hint;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

/**
 * Convert normalized Pi-Code diagnostics into Monaco `IMarkerData` clamped to the target model.
 */
export function buildMonacoMarkersForFile(
  monaco: typeof Monaco,
  relPath: string,
  items: DiagnosticItem[],
  metrics: MarkerTextMetrics,
): Monaco.editor.IMarkerData[] {
  const matching = items.filter((item) => isSameNormalizedPath(item.file, relPath));
  if (matching.length === 0) {
    return [];
  }

  const lineCount = Math.max(1, metrics.getLineCount());

  return matching.map((item) => {
    const startLineNumber = clamp(item.line, 1, lineCount);
    const startMaxCol = Math.max(1, metrics.getLineMaxColumn(startLineNumber));
    const startColumn = clamp(item.column, 1, startMaxCol);

    let endLineNumber = startLineNumber;
    let endColumn = startColumn;

    if (item.endLine !== undefined && item.endColumn !== undefined) {
      endLineNumber = clamp(item.endLine, startLineNumber, lineCount);
      const endMaxCol = Math.max(1, metrics.getLineMaxColumn(endLineNumber));
      endColumn = clamp(
        item.endColumn,
        endLineNumber === startLineNumber ? Math.min(startColumn + 1, endMaxCol) : 1,
        endMaxCol,
      );
    } else {
      const word = metrics.getWordAtPosition?.({
        lineNumber: startLineNumber,
        column: startColumn,
      });
      if (word && word.endColumn > startColumn) {
        endColumn = Math.min(word.endColumn, startMaxCol);
      } else {
        endColumn = startColumn < startMaxCol ? startColumn + 1 : startMaxCol;
      }
    }

    return {
      severity: mapSeverityToMonaco(monaco, item.severity),
      message: item.message,
      source: item.source,
      code: item.code !== undefined ? String(item.code) : undefined,
      startLineNumber,
      startColumn,
      endLineNumber,
      endColumn,
    };
  });
}

/**
 * Synchronize Monaco editor markers across all open models from the current diagnostics snapshot.
 * Returns marker count for the currently active tab (if attached).
 */
export function applyDiagnosticsMarkersToModels(
  monaco: typeof Monaco,
  modelsByPath: ReadonlyMap<string, Monaco.editor.ITextModel>,
  activeWorkspaceRoot: string | null,
  snapshot: DiagnosticsSnapshot,
  activeTabPath: string | null,
): number {
  const workspaceMatches =
    !snapshot.workspaceRoot ||
    !activeWorkspaceRoot ||
    isSameNormalizedPath(snapshot.workspaceRoot, activeWorkspaceRoot);

  const items = workspaceMatches ? snapshot.items : [];
  let activeMarkerCount = 0;

  for (const [relPath, model] of modelsByPath.entries()) {
    if (model.isDisposed()) {
      continue;
    }
    const markers = buildMonacoMarkersForFile(monaco, relPath, items, model);
    monaco.editor.setModelMarkers(model, DIAGNOSTICS_MARKER_OWNER, markers);
    if (activeTabPath && isSameNormalizedPath(relPath, activeTabPath)) {
      activeMarkerCount = markers.length;
    }
  }

  return activeMarkerCount;
}
