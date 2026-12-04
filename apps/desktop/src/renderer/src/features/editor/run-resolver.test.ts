import { describe, expect, it } from "vitest";
import { enMessages } from "../../i18n/en";
import { evaluateTabRunEligibility, getFileExtension } from "./run-resolver";

describe("renderer editor run-resolver (Slice 2.5)", () => {
  it("extracts lowercase file extensions safely", () => {
    expect(getFileExtension("src/app.TS")).toBe(".ts");
    expect(getFileExtension("scripts/run.ps1")).toBe(".ps1");
    expect(getFileExtension(".gitignore")).toBe("");
    expect(getFileExtension("Makefile")).toBe("");
  });

  it("blocks missing, binary, oversized, and unsupported tabs with explicit reasons", () => {
    expect(evaluateTabRunEligibility(null, enMessages)).toEqual({
      runnable: false,
      ext: "",
      reason: enMessages.runner.noActiveFile,
    });

    expect(
      evaluateTabRunEligibility(
        { relPath: "image.bin", isBinary: true, tooLarge: false },
        enMessages,
      ),
    ).toEqual({
      runnable: false,
      ext: ".bin",
      reason: enMessages.runner.binaryDisabled,
    });

    expect(
      evaluateTabRunEligibility(
        { relPath: "huge.ts", isBinary: false, tooLarge: true },
        enMessages,
      ),
    ).toEqual({
      runnable: false,
      ext: ".ts",
      reason: enMessages.runner.tooLargeDisabled,
    });

    const mdRes = evaluateTabRunEligibility(
      { relPath: "README.md", isBinary: false, tooLarge: false },
      enMessages,
    );
    expect(mdRes.runnable).toBe(false);
    expect(mdRes.reason).toContain(".md");
  });

  it("allows supported script and TS/JS extensions", () => {
    for (const file of ["a.ts", "b.mts", "c.js", "d.py", "e.ps1", "f.sh"]) {
      const res = evaluateTabRunEligibility(
        { relPath: file, isBinary: false, tooLarge: false },
        enMessages,
      );
      expect(res.runnable).toBe(true);
    }
  });
});
