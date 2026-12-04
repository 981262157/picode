import { describe, expect, it } from "vitest";
import { computeInlineDiffLines, extractSurroundingContextFromLines } from "./inline-edit";

describe("Slice 3.3 inline-edit helpers", () => {
  it("extracts target line slice and 50-line surrounding prefix/suffix cleanly", () => {
    const lines = Array.from({ length: 120 }, (_, i) => `const line${i + 1} = ${i + 1};`);
    const slice = extractSurroundingContextFromLines(
      lines,
      {
        startLineNumber: 60,
        startColumn: 1,
        endLineNumber: 62,
        endColumn: (lines[61]?.length ?? 0) + 1,
        isEmpty: false,
      },
      50,
    );

    expect(slice.startLine).toBe(60);
    expect(slice.endLine).toBe(62);
    expect(slice.selectionText).toContain("line60");
    expect(slice.selectionText).toContain("line62");
    expect(slice.prefixContext.split("\n")).toHaveLength(50);
    expect(slice.suffixContext.split("\n")).toHaveLength(50);
  });

  it("computes compact red/green diff lines for previewing edits", () => {
    const diff = computeInlineDiffLines(
      "export function add(a: number, b: number) {\n  return a + b;\n}",
      "export function add(a: number, b: number) {\n  // Safe add\n  return a + b;\n}",
    );
    expect(diff.map((d) => d.kind)).toEqual(["same", "add", "same", "same"]);
  });
});
