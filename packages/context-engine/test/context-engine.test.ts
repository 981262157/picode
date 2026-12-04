import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  extractContextMentions,
  extractSymbolsFromSource,
  indexWorkspaceSymbols,
  loadProjectRules,
  matchGlob,
  packContext,
  searchRelevantSnippets,
  selectRulesForContext,
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempWorkspace(prefix: string): string {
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

describe("@picode/context-engine (Slice 3.1)", () => {
  it("loads AGENTS.md and .picode/rules/*.md across always, glob, intelligent, and manual modes", () => {
    const ws = makeTempWorkspace("picode-rules-ws-");
    mkdirSync(join(ws, ".picode", "rules"), { recursive: true });

    writeFileSync(join(ws, "AGENTS.md"), "Always prefer TypeBox schemas.\n", "utf8");
    writeFileSync(
      join(ws, ".picode", "rules", "renderer-ipc.md"),
      [
        "---",
        'description: "Electron IPC rules for React UI"',
        'mode: "glob"',
        'globs: ["apps/desktop/src/renderer/**/*.tsx"]',
        "---",
        "Never import Node fs directly in TSX components.",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(ws, ".picode", "rules", "perf-checklist.md"),
      [
        "---",
        'description: "Electron main startup and ConPTY batching optimization guidelines"',
        'mode: "intelligent"',
        "---",
        "Avoid synchronous realpath on hot paths.",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(ws, ".picode", "rules", "release-checklist.md"),
      [
        "---",
        'description: "Packaging verification"',
        'mode: "manual"',
        "---",
        "Verify Monaco workers in production bundle.",
      ].join("\n"),
      "utf8",
    );

    const rules = loadProjectRules({ workspaceRoot: ws });
    expect(rules.map((r) => r.name)).toContain("AGENTS.md");
    expect(rules.find((r) => r.name === "renderer-ipc")?.mode).toBe("glob");
    expect(
      matchGlob("apps/desktop/src/renderer/**/*.tsx", "apps\\desktop\\src\\renderer\\App.tsx"),
    ).toBe(true);

    // 1. No matching file -> only AGENTS.md active, intelligent rule stays index-only
    const baseSelection = selectRulesForContext(rules, {
      targetPaths: ["packages/protocol/src/agent.ts"],
      queryText: "Update protocol types",
    });
    expect(baseSelection.activeRules.map((r) => r.name)).toEqual(["AGENTS.md"]);
    expect(baseSelection.intelligentIndexRules.map((r) => r.name)).toEqual(["perf-checklist"]);

    // 2. Glob match + manual @rule mention activates both exact rules
    const matchedSelection = selectRulesForContext(rules, {
      targetPaths: ["apps/desktop/src/renderer/src/App.tsx"],
      queryText: "Refactor App.tsx using @rule:release-checklist",
    });
    expect(matchedSelection.activeRules.map((r) => r.name)).toEqual([
      "AGENTS.md",
      "release-checklist",
      "renderer-ipc",
    ]);
  });

  it("extracts AST symbols and retrieves targeted snippets without dumping whole files", async () => {
    const ws = makeTempWorkspace("picode-index-ws-");
    mkdirSync(join(ws, "src"), { recursive: true });
    writeFileSync(
      join(ws, "src", "auth.ts"),
      [
        "export interface AuthToken {",
        "  value: string;",
        "}",
        "export async function refreshAuthSession(userId: string): Promise<AuthToken> {",
        '  return { value: "tok_" + userId };',
        "}",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(ws, "src", "math.ts"),
      "export function addNumbers(a: number, b: number): number { return a + b; }\n",
      "utf8",
    );

    const directSymbols = extractSymbolsFromSource(
      "src/auth.ts",
      "export async function refreshAuthSession(userId: string) { return userId; }\n",
    );
    expect(directSymbols[0]?.name).toBe("refreshAuthSession");

    const symbols = await indexWorkspaceSymbols(ws);
    expect(symbols.some((s) => s.name === "refreshAuthSession" && s.kind === "function")).toBe(
      true,
    );

    const snippets = await searchRelevantSnippets({
      workspaceRoot: ws,
      query: "Fix refreshAuthSession token expiration",
      symbols,
    });
    expect(snippets.length).toBeGreaterThan(0);
    expect(snippets[0]?.relPath).toBe("src/auth.ts");
    expect(snippets[0]?.content).toContain("refreshAuthSession");
  });

  it("packs context strictly by P0 -> P1 -> P2 -> P3 budget and deduplicates explicit files", () => {
    const mentions = extractContextMentions(
      "Inspect @src/auth.ts and @problems with @rule:renderer-ipc",
    );
    expect(mentions.fileRefs).toEqual(["src/auth.ts"]);
    expect(mentions.ruleRefs).toEqual(["renderer-ipc"]);
    expect(mentions.hasProblemsRef).toBe(true);

    const result = packContext({
      budgetTokens: 80,
      activeRules: [
        {
          id: "agents-md:root",
          name: "AGENTS.md",
          source: "agents-md",
          relPath: "AGENTS.md",
          description: "Repo rules",
          mode: "always",
          globs: [],
          body: "Keep changes strictly typed.",
          estimatedTokens: 8,
        },
      ],
      candidates: [
        {
          id: "explicit:src/auth.ts",
          tier: "P1",
          kind: "explicit",
          title: "Explicit @file",
          relPath: "src/auth.ts",
          content: "export function refreshAuthSession() { return true; }",
        },
        {
          id: "retrieval:src/auth.ts",
          tier: "P2",
          kind: "retrieval",
          title: "Duplicate snippet",
          relPath: "src/auth.ts",
          content: "export function refreshAuthSession() { return true; }",
        },
        {
          id: "retrieval:large-p2",
          tier: "P2",
          kind: "retrieval",
          title: "Large secondary snippet",
          relPath: "src/other.ts",
          content: "x".repeat(600),
        },
        {
          id: "anchor:p3",
          tier: "P3",
          kind: "anchor",
          title: "Low priority background",
          content: "y".repeat(400),
        },
      ],
    });

    expect(result.items.some((i) => i.tier === "P0" && i.title === "AGENTS.md")).toBe(true);
    expect(result.items.some((i) => i.tier === "P1" && i.id === "explicit:src/auth.ts")).toBe(true);
    expect(result.droppedIds).toContain("retrieval:src/auth.ts");
    expect(result.droppedIds).toContain("retrieval:large-p2");
    expect(result.droppedIds).toContain("anchor:p3");
    expect(result.totalTokens).toBeLessThanOrEqual(80);
  });
});
