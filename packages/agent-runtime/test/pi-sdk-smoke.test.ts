import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPiSmokeSession, isAllowedWorkspacePath } from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Slice 0.2 Pi SDK smoke verification", () => {
  it("validates workspace path boundaries across relative, absolute, and protected paths", () => {
    const root = join(tmpdir(), "picode-ws");

    expect(isAllowedWorkspacePath(root, "src/index.ts").allowed).toBe(true);
    expect(isAllowedWorkspacePath(root, "../escape.txt").allowed).toBe(false);
    expect(isAllowedWorkspacePath(root, "..\\escape.txt").allowed).toBe(false);
    expect(isAllowedWorkspacePath(root, join(tmpdir(), "other/file.ts")).allowed).toBe(false);
    expect(isAllowedWorkspacePath(root, ".env").allowed).toBe(false);
    expect(isAllowedWorkspacePath(root, ".env.local").allowed).toBe(false);
    expect(isAllowedWorkspacePath(root, "apps\\desktop\\.env.production").allowed).toBe(false);
    expect(isAllowedWorkspacePath(root, ".git/config").allowed).toBe(false);
    expect(isAllowedWorkspacePath(root, ".git\\HEAD").allowed).toBe(false);
  });

  it("boots isolated ModelRuntime, createAgentSession, TypeBox tool, and MCP extension without errors", async () => {
    const workspaceRoot = makeTempDir("picode-ws-");
    const agentDir = makeTempDir("picode-agent-");

    const { session, modelRuntime, extensionsResult } = await createPiSmokeSession({
      cwd: workspaceRoot,
      agentDir,
      enableMcp: true,
      runtimeApiKey: { providerId: "anthropic", apiKey: "sk-smoke-test-only" },
    });

    try {
      expect(extensionsResult.errors).toEqual([]);
      expect(modelRuntime.hasConfiguredAuth("anthropic")).toBe(true);
      expect(session.getActiveToolNames()).toContain("picode_ping");
      expect(session.getActiveToolNames()).toContain("read");
      expect(session.getActiveToolNames()).toContain("write");
    } finally {
      session.dispose();
    }
  });

  it("intercepts tool_call events to block unsafe commands/paths and allow safe calls", async () => {
    const workspaceRoot = makeTempDir("picode-ws-");
    const agentDir = makeTempDir("picode-agent-");
    const approvalCalls: string[] = [];

    const { session } = await createPiSmokeSession({
      cwd: workspaceRoot,
      agentDir,
      onApprovalRequired: async (req) => {
        approvalCalls.push(req.toolName);
        return req.toolName === "powershell";
      },
    });

    try {
      const blockedBash = await session.extensionRunner.emitToolCall({
        type: "tool_call",
        toolCallId: "t-1",
        toolName: "bash",
        input: { command: "rm -rf ./src" },
      });
      expect(blockedBash?.block).toBe(true);

      const approvedPs = await session.extensionRunner.emitToolCall({
        type: "tool_call",
        toolCallId: "t-2",
        toolName: "powershell",
        input: { command: "Remove-Item -Recurse -Force ./dist" },
      });
      expect(approvedPs).toBeUndefined();
      expect(approvalCalls).toEqual(["bash", "powershell"]);

      const safeBash = await session.extensionRunner.emitToolCall({
        type: "tool_call",
        toolCallId: "t-3",
        toolName: "bash",
        input: { command: "git status" },
      });
      expect(safeBash).toBeUndefined();

      const blockedWrite = await session.extensionRunner.emitToolCall({
        type: "tool_call",
        toolCallId: "t-4",
        toolName: "write",
        input: { path: "../outside.txt", content: "bad" },
      });
      expect(blockedWrite?.block).toBe(true);

      const blockedEdit = await session.extensionRunner.emitToolCall({
        type: "tool_call",
        toolCallId: "t-5",
        toolName: "edit",
        input: { path: ".env", edits: [] },
      });
      expect(blockedEdit?.block).toBe(true);

      const allowedWrite = await session.extensionRunner.emitToolCall({
        type: "tool_call",
        toolCallId: "t-6",
        toolName: "write",
        input: { path: "src/app.ts", content: "export const ok = true;\n" },
      });
      expect(allowedWrite).toBeUndefined();
    } finally {
      session.dispose();
    }
  });
});
