import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentStreamEvent } from "@picode/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildWorkspaceAnchorsSection,
  PiSessionHost,
  SettingsCenterService,
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startMockSseServer(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => void | Promise<void>,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.from(c)));
    req.on("end", () => {
      void handler(req, res, Buffer.concat(chunks).toString("utf8"));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Expected numeric port");
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function writeSseText(res: ServerResponse, text: string): void {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(
    `data: ${JSON.stringify({
      id: "chat-ctx-1",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: "stop" }],
    })}\n\n`,
  );
  res.end("data: [DONE]\n\n");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Slice 3.1 rules-injector & compact-anchor extensions", () => {
  it("injects AGENTS.md, glob-matched rules, manual @rule, @file, and @problems into before_agent_start system prompt", async () => {
    const agentDir = makeTempDir("picode-ctx-agent-");
    const ws = makeTempDir("picode-ctx-ws-");
    mkdirSync(join(ws, ".picode", "rules"), { recursive: true });
    mkdirSync(join(ws, "src", "renderer"), { recursive: true });

    writeFileSync(join(ws, "AGENTS.md"), "ROOT_AGENTS_GUIDE_TOKEN\n", "utf8");
    writeFileSync(
      join(ws, ".picode", "rules", "ui-rule.md"),
      [
        "---",
        'description: "UI renderer guard"',
        'mode: "glob"',
        'globs: ["src/renderer/**/*.tsx"]',
        "---",
        "GLOB_UI_RULE_TOKEN",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(ws, ".picode", "rules", "manual-note.md"),
      [
        "---",
        'description: "Manual deployment check"',
        'mode: "manual"',
        "---",
        "MANUAL_DEPLOY_TOKEN",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(ws, "src", "helper.ts"),
      "export function computeDigest(x: string): string { return x.trim(); }\n",
      "utf8",
    );

    let capturedBody = "";
    const server = await startMockSseServer((_req, res, body) => {
      capturedBody = body;
      writeSseText(res, "Context verified.");
    });

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: ws });
    await settingsService.saveProviderConfig({
      providerId: "mock-ctx",
      providerName: "Mock Context",
      baseUrl: server.baseUrl,
      api: "openai-completions",
      apiKey: "sk-ctx-1234",
      customModels: [{ id: "m-ctx", name: "M Context", reasoning: false }],
    });

    const events: AgentStreamEvent[] = [];
    const host = await PiSessionHost.create({
      settingsService,
      agentDir,
      cwd: ws,
      getOpenFiles: () => ["src/renderer/Panel.tsx"],
      getProblemsSummary: () => "src/renderer/Panel.tsx:12:4 [error] Type mismatch",
      onEvent: (ev) => events.push(ev),
    });

    try {
      await host.updateConfig({ provider: "mock-ctx", modelId: "m-ctx" });
      await host.sendPrompt({
        text: "Review @src/helper.ts and @problems with @rule:manual-note",
      });

      const deadline = Date.now() + 8000;
      while (!events.some((e) => e.type === "run_end") && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }

      expect(capturedBody).toContain("ROOT_AGENTS_GUIDE_TOKEN");
      expect(capturedBody).toContain("GLOB_UI_RULE_TOKEN");
      expect(capturedBody).toContain("MANUAL_DEPLOY_TOKEN");
      expect(capturedBody).toContain("computeDigest");
      expect(capturedBody).toContain("src/renderer/Panel.tsx:12:4 [error] Type mismatch");
    } finally {
      await host.dispose();
      await server.close();
    }
  }, 15_000);

  it("formats durable workspace anchors for session compaction", () => {
    const section = buildWorkspaceAnchorsSection({
      workspaceRoot: "D:\\vscode\\picode",
      fileOps: {
        read: new Set(["packages/protocol/src/agent.ts"]),
        edited: new Set(["apps/desktop/src/main/index.ts"]),
        written: new Set(["packages/context-engine/src/rules-loader.ts"]),
      },
      extraAnchors: ["Pending ChangeSet files: apps/desktop/src/main/index.ts (pending)"],
    });

    expect(section).toContain("<workspace_anchors>");
    expect(section).toContain("Workspace root: D:/vscode/picode");
    expect(section).toContain("Modified files (2):");
    expect(section).toContain("packages/context-engine/src/rules-loader.ts");
    expect(section).toContain("apps/desktop/src/main/index.ts");
    expect(section).toContain("Pending ChangeSet files:");
  });
});
