import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiagnosticsSnapshotSchema, validateSchema } from "@picode/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { DiagnosticsStore } from "../src/index.js";

const tempDirs: string[] = [];

function createTempWorkspace(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("cli-checker integration with real temp projects", () => {
  it("runs real tsc --noEmit on a TypeScript fixture project and clears errors after fix", async () => {
    const workspaceRoot = createTempWorkspace("picode-tsc-fixture-");
    mkdirSync(join(workspaceRoot, "src"), { recursive: true });

    writeFileSync(
      join(workspaceRoot, "tsconfig.json"),
      JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            module: "NodeNext",
            moduleResolution: "NodeNext",
            strict: true,
            noEmit: true,
          },
          include: ["src/**/*.ts"],
        },
        null,
        2,
      ),
    );

    writeFileSync(
      join(workspaceRoot, "src", "ok.ts"),
      "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
    );

    writeFileSync(
      join(workspaceRoot, "src", "broken.ts"),
      'export const brokenValue: number = "not-a-number";\n',
    );

    const store = new DiagnosticsStore({ workspaceRoot });
    const firstSnapshot = await store.runProjectChecks({ sources: ["tsc"] });

    expect(validateSchema(DiagnosticsSnapshotSchema, firstSnapshot).ok).toBe(true);
    expect(firstSnapshot.running).toBe(false);
    expect(firstSnapshot.checkerErrors).toEqual([]);
    expect(firstSnapshot.sources).toEqual(["tsc"]);
    expect(firstSnapshot.summary.errors).toBe(1);
    expect(firstSnapshot.items[0]).toMatchObject({
      file: "src/broken.ts",
      line: 1,
      column: 14,
      severity: "error",
      source: "tsc",
      code: "TS2322",
    });
    expect(firstSnapshot.items[0]?.message).toContain("is not assignable to type 'number'");
    expect(store.queryFile("src\\broken.ts")).toHaveLength(1);
    expect(store.queryFile("src/ok.ts")).toHaveLength(0);

    // Fix the type error and verify diagnostics clear cleanly.
    writeFileSync(
      join(workspaceRoot, "src", "broken.ts"),
      "export const brokenValue: number = 42;\n",
    );

    const fixedSnapshot = await store.runProjectChecks({ sources: ["tsc"] });
    expect(fixedSnapshot.checkerErrors).toEqual([]);
    expect(fixedSnapshot.summary).toEqual({ errors: 0, warnings: 0, infos: 0, total: 0 });
    expect(fixedSnapshot.items).toEqual([]);
  });

  it("executes local eslint JS binary via Node subprocess and parses JSON diagnostics", async () => {
    const workspaceRoot = createTempWorkspace("picode-eslint-fixture-");
    mkdirSync(join(workspaceRoot, "src"), { recursive: true });
    mkdirSync(join(workspaceRoot, "node_modules", "eslint", "bin"), { recursive: true });

    writeFileSync(join(workspaceRoot, "eslint.config.js"), "export default [];\n");
    writeFileSync(
      join(workspaceRoot, "node_modules", "eslint", "bin", "eslint.js"),
      `
const payload = [
  {
    filePath: ${JSON.stringify(join(workspaceRoot, "src", "linted.ts"))},
    messages: [
      {
        ruleId: "no-unused-vars",
        severity: 1,
        message: "'unused' is assigned a value but never used.",
        line: 3,
        column: 7,
        endLine: 3,
        endColumn: 13
      }
    ]
  }
];
process.stdout.write(JSON.stringify(payload));
process.exit(1);
`,
    );

    const store = new DiagnosticsStore({ workspaceRoot });
    const snapshot = await store.runProjectChecks({ sources: ["eslint"] });

    expect(snapshot.checkerErrors).toEqual([]);
    expect(snapshot.sources).toEqual(["eslint"]);
    expect(snapshot.summary).toEqual({ errors: 0, warnings: 1, infos: 0, total: 1 });
    expect(snapshot.items[0]).toMatchObject({
      file: "src/linted.ts",
      line: 3,
      column: 7,
      endLine: 3,
      endColumn: 13,
      severity: "warning",
      source: "eslint",
      code: "no-unused-vars",
    });
  });

  it("discards stale results when switching workspaceRoot during an in-flight check", async () => {
    const firstWorkspace = createTempWorkspace("picode-abort-1-");
    const secondWorkspace = createTempWorkspace("picode-abort-2-");
    mkdirSync(join(firstWorkspace, "node_modules", "eslint", "bin"), { recursive: true });

    writeFileSync(join(firstWorkspace, "eslint.config.js"), "export default [];\n");
    writeFileSync(
      join(firstWorkspace, "node_modules", "eslint", "bin", "eslint.js"),
      `setTimeout(() => {
        process.stdout.write(JSON.stringify([{ filePath: ${JSON.stringify(join(firstWorkspace, "a.ts"))}, messages: [{ severity: 2, message: "late", line: 1, column: 1 }] }]));
        process.exit(1);
      }, 400);`,
    );

    const store = new DiagnosticsStore({ workspaceRoot: firstWorkspace });
    const pendingCheck = store.runProjectChecks({ sources: ["eslint"] });

    // Switch workspace before the first run completes.
    const switchedSnapshot = store.setWorkspaceRoot(secondWorkspace);
    expect(switchedSnapshot.workspaceRoot).toBe(secondWorkspace);
    expect(switchedSnapshot.running).toBe(false);

    const settled = await pendingCheck;
    expect(settled.workspaceRoot).toBe(secondWorkspace);
    expect(settled.items).toEqual([]);
  });
});
