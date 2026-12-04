import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DiagnosticsStore, LspSupervisor, resolveLanguageServerExecutable } from "../src/index.js";

const tempDirs: string[] = [];
const supervisors: LspSupervisor[] = [];

function createTempProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "picode-lsp-fixture-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "src"), { recursive: true });

  writeFileSync(
    join(dir, "tsconfig.json"),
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
    "utf8",
  );

  writeFileSync(
    join(dir, "src", "math.ts"),
    [
      "/** Multiply two numbers accurately. */",
      "export function multiply(a: number, b: number): number {",
      "  return a * b;",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );

  writeFileSync(
    join(dir, "src", "app.ts"),
    [
      'import { multiply } from "./math.js";',
      "",
      "export const product: number = multiply(3, 4);",
      "",
    ].join("\n"),
    "utf8",
  );

  return dir;
}

async function waitFor<T>(
  predicate: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) {
      return value;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

afterEach(async () => {
  while (supervisors.length > 0) {
    const supervisor = supervisors.pop();
    if (supervisor) {
      await supervisor.dispose();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }
});

describe("LspSupervisor with real typescript-language-server", () => {
  it("resolves typescript-language-server CLI JS entry and tsserver.js from ancestor workspace", () => {
    const workspaceRoot = createTempProject();
    const resolved = resolveLanguageServerExecutable(workspaceRoot);
    expect(resolved.isNodeScript).toBe(true);
    expect(resolved.shell).toBe(false);
    expect(resolved.baseArgs[0]).toMatch(/typescript-language-server[\\/]lib[\\/]cli\.mjs$/);
    expect(resolved.baseArgs[1]).toBe("--stdio");
    expect(resolved.tsserverPath).toMatch(/typescript[\\/]lib[\\/]tsserver\.js$/);
  });

  it("delivers live unsaved diagnostics, deduplicates against tsc, and serves definition/hover/completion", async () => {
    const workspaceRoot = createTempProject();
    const store = new DiagnosticsStore({ workspaceRoot });
    const supervisor = new LspSupervisor({
      diagnosticsStore: store,
      workspaceRoot,
    });
    supervisors.push(supervisor);

    const appText = readFileSync(join(workspaceRoot, "src", "app.ts"), "utf8");
    await supervisor.didOpen({
      relPath: "src/app.ts",
      languageId: "typescript",
      version: 1,
      text: appText,
    });

    // 1. Cross-file Go to Definition on `multiply` at line 3, col 32 (waiting for tsserver project indexing)
    const definition = await waitFor(async () => {
      const res = await supervisor.definition({
        relPath: "src/app.ts",
        line: 3,
        column: 32,
      });
      return res.locations.some((loc) => loc.file === "src/math.ts") ? res : null;
    });
    expect(definition.locations[0]).toMatchObject({
      file: "src/math.ts",
      isWorkspaceFile: true,
      range: {
        startLine: 2,
        startColumn: 17,
      },
    });

    // 2. Hover on `multiply`
    const hover = await supervisor.hover({
      relPath: "src/app.ts",
      line: 3,
      column: 32,
    });
    expect(hover).not.toBeNull();
    const hoverText = hover?.contents.map((c) => c.value).join("\n") ?? "";
    expect(hoverText).toContain("multiply");
    expect(hoverText).toContain("number");

    // 3. Unsaved edit introduces a type error -> live LSP diagnostics appear without writing disk
    const brokenDraft = [
      'import { multiply } from "./math.js";',
      "",
      "export const product: string = multiply(3, 4);",
      "",
    ].join("\n");
    await supervisor.didChange({
      relPath: "src/app.ts",
      version: 2,
      text: brokenDraft,
    });

    const lspDiags = await waitFor(() => {
      const items = store.queryFile("src/app.ts").filter((item) => item.source === "lsp");
      return items.length > 0 ? items : null;
    });
    expect(lspDiags[0]).toMatchObject({
      file: "src/app.ts",
      line: 3,
      severity: "error",
      source: "lsp",
    });
    expect(readFileSync(join(workspaceRoot, "src", "app.ts"), "utf8")).toBe(appText);

    // 4. Deduplication: matching file tsc items are shadowed by live lsp, while other files and eslint remain
    store.replaceSourceDiagnostics("tsc", [
      {
        id: "tsc:app:3:14",
        file: "src/app.ts",
        line: 3,
        column: 14,
        severity: "error",
        source: "tsc",
        code: "TS2322",
        message: "Duplicate tsc error on open file",
      },
      {
        id: "tsc:closed:1:1",
        file: "src/closed.ts",
        line: 1,
        column: 1,
        severity: "error",
        source: "tsc",
        code: "TS2322",
        message: "Error in closed file",
      },
    ]);
    store.replaceSourceDiagnostics("eslint", [
      {
        id: "eslint:app:1:1",
        file: "src/app.ts",
        line: 1,
        column: 1,
        severity: "warning",
        source: "eslint",
        code: "no-unused-vars",
        message: "Lint warning on open file",
      },
    ]);

    const dedupedSnap = store.getSnapshot();
    const appItems = dedupedSnap.items.filter((i) => i.file === "src/app.ts");
    expect(appItems.filter((i) => i.source === "tsc")).toHaveLength(0);
    expect(appItems.filter((i) => i.source === "lsp")).toHaveLength(1);
    expect(appItems.filter((i) => i.source === "eslint")).toHaveLength(1);
    expect(dedupedSnap.items.filter((i) => i.file === "src/closed.ts")).toHaveLength(1);

    // 5. Completion on namespace member `math.` in unsaved buffer
    const completionDraft = [
      'import * as math from "./math.js";',
      "",
      "export const product = math.",
      "",
    ].join("\n");
    await supervisor.didChange({
      relPath: "src/app.ts",
      version: 3,
      text: completionDraft,
    });
    const completion = await supervisor.completion({
      relPath: "src/app.ts",
      line: 3,
      column: 29,
      triggerCharacter: ".",
      triggerKind: 2,
    });
    expect(completion.items.some((item) => item.label === "multiply")).toBe(true);

    // 6. Fix unsaved buffer -> live LSP error disappears without saving
    await supervisor.didChange({
      relPath: "src/app.ts",
      version: 4,
      text: appText,
    });
    await waitFor(() => {
      const remaining = store.queryFile("src/app.ts").filter((item) => item.source === "lsp");
      return remaining.length === 0;
    });

    // 7. Closing document releases lsp shadowing so disk tsc items (if any) reappear
    await supervisor.didClose({ relPath: "src/app.ts" });
    const afterCloseAppTsc = store.queryFile("src/app.ts").filter((item) => item.source === "tsc");
    expect(afterCloseAppTsc).toHaveLength(1);
  }, 20_000);
});
