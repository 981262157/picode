import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PiSessionHost, SettingsCenterService } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Slice 4.2 PiSessionHost session tree branching and forking", () => {
  it("navigates branches non-destructively inside the session tree and forks clean child sessions", async () => {
    const agentDir = mkdtempSync(join(tmpdir(), "picode-tree-agent-"));
    const workspaceDir = mkdtempSync(join(tmpdir(), "picode-tree-ws-"));
    tempDirs.push(agentDir, workspaceDir);

    let turn = 0;
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(Buffer.from(c)));
      req.on("end", () => {
        turn += 1;
        res.writeHead(200, { "content-type": "text/event-stream" });
        const reply =
          turn === 1
            ? "Main answer one."
            : turn === 2
              ? "Main answer two."
              : "Alternate branch answer.";
        res.write(
          `data: ${JSON.stringify({
            id: `chatcmpl-tree-${turn}`,
            object: "chat.completion.chunk",
            choices: [
              {
                index: 0,
                delta: { role: "assistant", content: reply },
                finish_reason: "stop",
              },
            ],
          })}\n\n`,
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to start mock server");
    }

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: workspaceDir });
    await settingsService.saveProviderConfig({
      providerId: "mock-tree",
      providerName: "Mock Tree",
      apiKey: "sk-tree-smoke-123456",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      api: "openai-completions",
      customModels: [{ id: "mock-1", name: "Mock 1", reasoning: false }],
    });
    await settingsService.updateSettings({
      defaultProvider: "mock-tree",
      defaultModel: "mock-1",
    });
    await settingsService.setPermissionMode("auto");

    const host = await PiSessionHost.create({
      settingsService,
      agentDir,
      cwd: workspaceDir,
    });

    try {
      await host.sendPromptAndWait({ text: "Turn 1 main question", mode: "prompt" });
      await host.sendPromptAndWait({ text: "Turn 2 main question", mode: "prompt" });

      const treeAfterMain = host.getSessionTree();
      expect(treeAfterMain.branchCount).toBe(1);
      expect(treeAfterMain.activeMessages).toHaveLength(4);
      const firstAssistantNode = treeAfterMain.nodes.find((n) => n.role === "assistant");
      const mainLeafAssistantNode = [...treeAfterMain.nodes]
        .reverse()
        .find((n) => n.role === "assistant");
      if (!firstAssistantNode || !mainLeafAssistantNode) {
        throw new Error("Expected assistant nodes in session tree");
      }

      // Rewind to after Turn 1 assistant reply and branch off cleanly
      const switchedToRootTurn = await host.navigateSessionTree(firstAssistantNode.id);
      expect(switchedToRootTurn.activeMessages).toHaveLength(2);

      await host.sendPromptAndWait({ text: "Turn 2 alternate branch", mode: "prompt" });
      const branchedTree = host.getSessionTree();
      expect(branchedTree.branchCount).toBe(2);
      expect(
        branchedTree.activeMessages.some((m) => m.text.includes("Alternate branch answer")),
      ).toBe(true);

      // Switch back to main branch leaf without losing main history
      const backToMain = await host.navigateSessionTree(mainLeafAssistantNode.id);
      expect(backToMain.activeMessages).toHaveLength(4);
      expect(backToMain.activeMessages[3]?.text).toContain("Main answer two");

      // Fork into a separate session file
      const originalSessionId = backToMain.sessionId;
      const forked = await host.forkSession(firstAssistantNode.id, "at");
      expect(forked.sessionId).not.toBe(originalSessionId);
      expect(forked.activeMessages).toHaveLength(2);
    } finally {
      await host.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 15_000);
});
