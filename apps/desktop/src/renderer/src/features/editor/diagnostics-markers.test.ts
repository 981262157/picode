import type { DiagnosticItem } from "@picode/protocol";
import type * as Monaco from "monaco-editor";
import { describe, expect, it } from "vitest";
import { buildMonacoMarkersForFile, type MarkerTextMetrics } from "./diagnostics-markers";

const MOCK_MONACO = {
  MarkerSeverity: {
    Hint: 1,
    Info: 2,
    Warning: 4,
    Error: 8,
  },
} as unknown as typeof Monaco;

describe("buildMonacoMarkersForFile", () => {
  it("maps diagnostic items to clamped Monaco markers and expands token underline from word bounds", () => {
    const metrics: MarkerTextMetrics = {
      getLineCount: () => 5,
      getLineMaxColumn: (lineNumber) => (lineNumber === 2 ? 25 : 12),
      getWordAtPosition: ({ lineNumber, column }) =>
        lineNumber === 2 && column === 7 ? { startColumn: 7, endColumn: 13 } : null,
    };

    const items: DiagnosticItem[] = [
      {
        id: "1",
        file: "src\\broken.ts",
        line: 2,
        column: 7,
        severity: "error",
        source: "tsc",
        code: "TS2322",
        message: "Type mismatch",
      },
      {
        id: "2",
        file: "src/broken.ts",
        line: 99,
        column: 99,
        severity: "warning",
        source: "eslint",
        code: "no-console",
        message: "Unexpected console",
      },
      {
        id: "3",
        file: "src/other.ts",
        line: 1,
        column: 1,
        severity: "error",
        source: "tsc",
        message: "Unrelated file",
      },
    ];

    const markers = buildMonacoMarkersForFile(MOCK_MONACO, "src/broken.ts", items, metrics);
    expect(markers).toHaveLength(2);

    expect(markers[0]).toEqual({
      severity: 8,
      message: "Type mismatch",
      source: "tsc",
      code: "TS2322",
      startLineNumber: 2,
      startColumn: 7,
      endLineNumber: 2,
      endColumn: 13,
    });

    expect(markers[1]).toEqual({
      severity: 4,
      message: "Unexpected console",
      source: "eslint",
      code: "no-console",
      startLineNumber: 5,
      startColumn: 12,
      endLineNumber: 5,
      endColumn: 12,
    });
  });
});
