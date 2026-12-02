import { join } from "node:path";
import { DiagnosticItemSchema, DiagnosticsSnapshotSchema, validateSchema } from "@picode/protocol";
import { describe, expect, it } from "vitest";
import { DiagnosticsStore, parseEslintJsonOutput, parseTscOutput } from "../src/index.js";

const WORKSPACE_ROOT = join("D:", "projects", "sample-app");

describe("parseTscOutput", () => {
  it("parses classic parentheses format, ANSI codes, Windows slashes, and multiline continuations", () => {
    const raw = [
      "\u001b[36msrc\\nested\\broken.ts\u001b[0m(12,5): error TS2322: Type '{ a: string; }' is not assignable to type 'number'.",
      "  Property 'toFixed' is missing in type '{ a: string; }'.",
      `${join(WORKSPACE_ROOT, "src", "other.ts")}:8:3 - warning TS6133: 'unused' is declared but its value is never read.`,
      "error TS18003: No inputs were found in config file 'tsconfig.json'.",
    ].join("\n");

    const items = parseTscOutput(raw, WORKSPACE_ROOT);
    expect(items).toHaveLength(3);

    expect(items[0]).toMatchObject({
      file: "src/nested/broken.ts",
      line: 12,
      column: 5,
      severity: "error",
      source: "tsc",
      code: "TS2322",
      message:
        "Type '{ a: string; }' is not assignable to type 'number'.\n  Property 'toFixed' is missing in type '{ a: string; }'.",
    });

    expect(items[1]).toMatchObject({
      file: "src/other.ts",
      line: 8,
      column: 3,
      severity: "warning",
      source: "tsc",
      code: "TS6133",
      message: "'unused' is declared but its value is never read.",
    });

    expect(items[2]).toMatchObject({
      file: "tsconfig.json",
      line: 1,
      column: 1,
      severity: "error",
      source: "tsc",
      code: "TS18003",
    });

    for (const item of items) {
      expect(validateSchema(DiagnosticItemSchema, item).ok).toBe(true);
    }
  });

  it("assigns distinct deterministic IDs when two diagnostics share location and code", () => {
    const raw = [
      "src/dup.ts(4,10): error TS2345: First issue.",
      "src/dup.ts(4,10): error TS2345: Second issue.",
    ].join("\n");

    const items = parseTscOutput(raw, WORKSPACE_ROOT);
    expect(items).toHaveLength(2);
    expect(items[0]?.id).not.toBe(items[1]?.id);
  });
});

describe("parseEslintJsonOutput", () => {
  it("parses ESLint JSON array with prelude noise and normalizes missing line numbers", () => {
    const raw = [
      "Warning: experimental feature enabled",
      JSON.stringify([
        {
          filePath: join(WORKSPACE_ROOT, "src", "index.ts"),
          messages: [
            {
              ruleId: "no-unused-vars",
              severity: 1,
              message: "'foo' is defined but never used.",
              line: 3,
              column: 7,
              endLine: 3,
              endColumn: 10,
            },
            {
              ruleId: null,
              severity: 2,
              message: "File-level fatal error",
            },
          ],
        },
      ]),
    ].join("\n");

    const items = parseEslintJsonOutput(raw, WORKSPACE_ROOT);
    expect(items).toHaveLength(2);

    expect(items[0]).toMatchObject({
      file: "src/index.ts",
      line: 3,
      column: 7,
      endLine: 3,
      endColumn: 10,
      severity: "warning",
      source: "eslint",
      code: "no-unused-vars",
    });

    expect(items[1]).toMatchObject({
      file: "src/index.ts",
      line: 1,
      column: 1,
      severity: "error",
      source: "eslint",
    });

    for (const item of items) {
      expect(validateSchema(DiagnosticItemSchema, item).ok).toBe(true);
    }
  });
});

describe("DiagnosticsStore", () => {
  it("merges multi-source diagnostics sorted by severity, file, line, column", () => {
    const store = new DiagnosticsStore({ workspaceRoot: WORKSPACE_ROOT });
    const events: number[] = [];
    const unsubscribe = store.subscribe((snap) => events.push(snap.summary.total));

    store.replaceSourceDiagnostics("eslint", [
      {
        id: "eslint:b:5:1",
        file: "src\\b.ts",
        line: 5,
        column: 1,
        severity: "warning",
        source: "eslint",
        code: "no-console",
        message: "Unexpected console statement.",
      },
    ]);

    store.replaceSourceDiagnostics("tsc", [
      {
        id: "tsc:a:2:1",
        file: "src/a.ts",
        line: 2,
        column: 1,
        severity: "error",
        source: "tsc",
        code: "TS2322",
        message: "Type mismatch",
      },
      {
        id: "tsc:a:1:1",
        file: "src/a.ts",
        line: 1,
        column: 1,
        severity: "info",
        source: "tsc",
        code: "TS8000",
        message: "Hint note",
      },
    ]);

    const snapshot = store.getSnapshot();
    expect(validateSchema(DiagnosticsSnapshotSchema, snapshot).ok).toBe(true);
    expect(snapshot.summary).toEqual({ errors: 1, warnings: 1, infos: 1, total: 3 });
    expect(snapshot.sources).toEqual(["eslint", "tsc"]);
    expect(snapshot.items.map((item) => item.id)).toEqual([
      "tsc:a:2:1",
      "eslint:b:5:1",
      "tsc:a:1:1",
    ]);
    expect(events).toEqual([1, 3]);

    // Windows slash path and normalized path query identically
    expect(store.queryFile("src\\b.ts")).toHaveLength(1);
    expect(store.queryFile(join(WORKSPACE_ROOT, "src", "a.ts"))).toHaveLength(2);

    // Per-file replacement preserves other files within the same source
    store.setFileDiagnostics("src/a.ts", "tsc", []);
    expect(store.getSnapshot().summary).toEqual({ errors: 0, warnings: 1, infos: 0, total: 1 });

    // Agent formatting respects truncation cleanly
    store.replaceSourceDiagnostics("tsc", [
      {
        id: "tsc:c:1:1",
        file: "src/c.ts",
        line: 1,
        column: 1,
        severity: "error",
        source: "tsc",
        code: "TS1005",
        message: "';' expected.",
      },
    ]);
    const formatted = store.formatForAgent({ maxItems: 1 });
    expect(formatted).toContain("Diagnostics (1 errors, 1 warnings, 0 infos)");
    expect(formatted).toContain("ERROR [tsc] src/c.ts:1:1 (TS1005): ';' expected.");
    expect(formatted).toContain("... and 1 more diagnostic(s).");

    unsubscribe();
  });
});
