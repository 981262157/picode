import type * as Monaco from "monaco-editor";

export interface InlineEditContextSlice {
  startLine: number;
  endLine: number;
  startColumn: number;
  endColumn: number;
  selectionText: string;
  prefixContext: string;
  suffixContext: string;
}

export interface InlineDiffLine {
  id: string;
  kind: "same" | "del" | "add";
  text: string;
}

/**
 * Extract the target line range (or active line when selection is empty) plus up to `radiusLines`
 * of context lines before and after the edit target.
 */
export function extractSurroundingContextFromLines(
  lines: readonly string[],
  selection: {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
    isEmpty: boolean;
  },
  radiusLines = 50,
): InlineEditContextSlice {
  const totalLines = Math.max(1, lines.length);
  const startLine = Math.max(1, Math.min(selection.startLineNumber, totalLines));
  let endLine = Math.max(startLine, Math.min(selection.endLineNumber, totalLines));
  let startColumn = selection.startColumn;
  let endColumn = selection.endColumn;

  if (selection.isEmpty) {
    startColumn = 1;
    endLine = startLine;
    endColumn = (lines[startLine - 1]?.length ?? 0) + 1;
  }

  const targetSlice = lines.slice(startLine - 1, endLine);
  let selectionText: string;
  if (
    selection.isEmpty ||
    (startLine === endLine &&
      startColumn === 1 &&
      endColumn >= (lines[startLine - 1]?.length ?? 0) + 1)
  ) {
    selectionText = targetSlice.join("\n");
  } else if (startLine === endLine) {
    selectionText = (targetSlice[0] ?? "").slice(startColumn - 1, endColumn - 1);
  } else {
    const first = (targetSlice[0] ?? "").slice(startColumn - 1);
    const middle = targetSlice.slice(1, -1);
    const last = (targetSlice[targetSlice.length - 1] ?? "").slice(0, endColumn - 1);
    selectionText = [first, ...middle, last].join("\n");
  }

  const prefixStartIdx = Math.max(0, startLine - 1 - radiusLines);
  const prefixContext = lines.slice(prefixStartIdx, startLine - 1).join("\n");
  const suffixContext = lines.slice(endLine, endLine + radiusLines).join("\n");

  return {
    startLine,
    endLine,
    startColumn,
    endColumn,
    selectionText,
    prefixContext,
    suffixContext,
  };
}

/**
 * Extract inline edit slice directly from a live Monaco text model.
 */
export function extractMonacoInlineContext(
  model: Monaco.editor.ITextModel,
  selection: Monaco.Selection | null,
  radiusLines = 50,
): InlineEditContextSlice {
  const lines = model.getLinesContent();
  const sel = selection
    ? {
        startLineNumber: selection.startLineNumber,
        startColumn: selection.startColumn,
        endLineNumber: selection.endLineNumber,
        endColumn: selection.endColumn,
        isEmpty: selection.isEmpty(),
      }
    : {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 1,
        isEmpty: true,
      };
  return extractSurroundingContextFromLines(lines, sel, radiusLines);
}

/**
 * Compute a concise line-by-line diff preview between original selection and generated replacement.
 */
export function computeInlineDiffLines(
  originalText: string,
  replacementText: string,
): InlineDiffLine[] {
  const oldLines = originalText ? originalText.split(/\r?\n/) : [];
  const newLines = replacementText ? replacementText.split(/\r?\n/) : [];

  let prefixLen = 0;
  while (
    prefixLen < oldLines.length &&
    prefixLen < newLines.length &&
    oldLines[prefixLen] === newLines[prefixLen]
  ) {
    prefixLen++;
  }

  let oldTail = oldLines.length - 1;
  let newTail = newLines.length - 1;
  while (oldTail >= prefixLen && newTail >= prefixLen && oldLines[oldTail] === newLines[newTail]) {
    oldTail--;
    newTail--;
  }

  const diff: InlineDiffLine[] = [];
  for (let i = 0; i < prefixLen; i++) {
    diff.push({ id: `s-${i}`, kind: "same", text: oldLines[i] ?? "" });
  }
  for (let i = prefixLen; i <= oldTail; i++) {
    diff.push({ id: `d-${i}`, kind: "del", text: oldLines[i] ?? "" });
  }
  for (let i = prefixLen; i <= newTail; i++) {
    diff.push({ id: `a-${i}`, kind: "add", text: newLines[i] ?? "" });
  }
  for (let i = oldTail + 1; i < oldLines.length; i++) {
    diff.push({ id: `t-${i}`, kind: "same", text: oldLines[i] ?? "" });
  }

  return diff;
}
