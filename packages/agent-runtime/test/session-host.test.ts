import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentStreamEvent } from "@picode/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { PiSessionHost, SettingsCenterService } from "../src/index.js";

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

function writeSseChunks(res: ServerResponse, chunks: Array<Record<string, unknown>>): void {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const chunk of chunks) {
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  }
  res.end("data: [DONE]\n\n");
}

async function waitForEvent(
  events: AgentStreamEvent[],
  predicate: (ev: AgentStreamEvent) => boolean,
  timeoutMs = 8000,
): Promise<AgentStreamEvent> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = events.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for matching event. Captured: ${JSON.stringify(events)}`);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Slice 1.5 PiSessionHost & steering adapter", () => {
  it("streams text and tool execution results cleanly and blocks unsafe tool calls", async () => {
    const agentDir = makeTempDir("picode-agent-host-");
    const ws = makeTempDir("picode-agent-ws-");
    writeFileSync(join(ws, "readme.txt"), "PICODE_FILE_CONTENT_OK", "utf8");

    let turn = 0;
    const server = await startMockSseServer((_req, res) => {
      turn++;
      if (turn === 1) {
        writeSseChunks(res, [
          {
            id: "c1",
            object: "chat.completion.chunk",
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_read",
                      type: "function",
                      function: {
                        name: "read",
                        arguments: JSON.stringify({ path: "readme.txt" }),
                      },
                    },
                    {
                      index: 1,
                      id: "call_blocked_write",
                      type: "function",
                      function: {
                        name: "write",
                        arguments: JSON.stringify({ path: "../outside.txt", content: "bad" }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
          },
        ]);
        return;
      }

      writeSseChunks(res, [
        {
          id: "c2",
          object: "chat.completion.chunk",
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: "All checked." },
              finish_reason: "stop",
            },
          ],
        },
      ]);
    });

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: ws });
    await settingsService.saveProviderConfig({
      providerId: "mock-chat",
      providerName: "Mock Chat",
      baseUrl: server.baseUrl,
      api: "openai-completions",
      apiKey: "sk-mock-chat-1234",
      customModels: [{ id: "mock-1", name: "Mock 1", reasoning: false }],
    });
    await settingsService.updateSettings({
      defaultProvider: "mock-chat",
      defaultModel: "mock-1",
    });

    const events: AgentStreamEvent[] = [];
    const host = await PiSessionHost.create({
      settingsService,
      agentDir,
      cwd: ws,
      onEvent: (ev) => events.push(ev),
    });

    try {
      const snap = host.getStateSnapshot();
      expect(snap.activeModel?.id).toBe("mock-1");
      expect(snap.activeTools).toContain("read");

      const started = await host.sendPrompt({ text: "Read readme and try escape" });
      expect(started.disposition).toBe("started");

      await waitForEvent(events, (e) => e.type === "run_end");

      const readStart = events.find((e) => e.type === "tool_start" && e.toolName === "read");
      const readEnd = events.find((e) => e.type === "tool_end" && e.toolName === "read");
      const blockedWrite = events.find((e) => e.type === "tool_blocked" && e.toolName === "write");
      const text = events
        .filter(
          (e): e is Extract<AgentStreamEvent, { type: "text_delta" }> => e.type === "text_delta",
        )
        .map((e) => e.delta)
        .join("");

      expect(readStart).toBeDefined();
      expect(readEnd?.type === "tool_end" && readEnd.outputPreview).toContain(
        "PICODE_FILE_CONTENT_OK",
      );
      expect(blockedWrite).toBeDefined();
      expect(text).toContain("All checked.");
    } finally {
      await host.dispose();
      await server.close();
    }
  });

  it("supports mid-stream steering, followUp queuing, abort, and newSession reset", async () => {
    const agentDir = makeTempDir("picode-agent-steer-");
    const ws = makeTempDir("picode-agent-ws2-");

    const streamGate: { release?: () => void } = {};
    const server = await startMockSseServer(async (_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          id: "c-slow",
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: { role: "assistant", content: "Streaming part 1..." } }],
        })}\n\n`,
      );
      await new Promise<void>((resolve) => {
        streamGate.release = resolve;
        res.on("close", resolve);
      });
      if (!res.writableEnded) {
        res.end("data: [DONE]\n\n");
      }
    });

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: ws });
    await settingsService.saveProviderConfig({
      providerId: "mock-slow",
      providerName: "Mock Slow",
      baseUrl: server.baseUrl,
      api: "openai-completions",
      apiKey: "sk-mock-slow-1234",
      customModels: [{ id: "slow-1", name: "Slow 1", reasoning: false }],
    });
    await settingsService.updateSettings({
      defaultProvider: "mock-slow",
      defaultModel: "slow-1",
    });

    const events: AgentStreamEvent[] = [];
    const host = await PiSessionHost.create({
      settingsService,
      agentDir,
      cwd: ws,
      onEvent: (ev) => events.push(ev),
    });

    try {
      await host.sendPrompt({ text: "Long task" });
      await waitForEvent(events, (e) => e.type === "text_delta");

      const steerRes = await host.sendPrompt({ text: "Focus on tests", mode: "steer" });
      const followRes = await host.sendPrompt({ text: "Then summarize", mode: "followUp" });
      expect(steerRes.disposition).toBe("queued");
      expect(followRes.disposition).toBe("queued");

      const queueEv = await waitForEvent(
        events,
        (e) => e.type === "queue_update" && e.followUp.length === 1,
      );
      expect(queueEv.type === "queue_update" && queueEv.steering).toEqual(["Focus on tests"]);

      await host.abort();
      streamGate.release?.();
      const endEv = await waitForEvent(events, (e) => e.type === "run_end");
      expect(endEv.type === "run_end" && endEv.aborted).toBe(true);

      const oldSessionId = host.getStateSnapshot().sessionId;
      const newSnap = await host.newSession();
      expect(newSnap.sessionId).not.toBe(oldSessionId);
      expect(newSnap.isStreaming).toBe(false);
    } finally {
      await host.dispose();
      await server.close();
    }
  });

  it("forwards image and text attachments cleanly and blocks images on text-only models", async () => {
    const agentDir = makeTempDir("picode-agent-vision-");
    const ws = makeTempDir("picode-agent-ws3-");

    let capturedBody = "";
    const server = await startMockSseServer((_req, res, body) => {
      capturedBody = body;
      writeSseChunks(res, [
        {
          id: "c-vision",
          object: "chat.completion.chunk",
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: "Saw image and log." },
              finish_reason: "stop",
            },
          ],
        },
      ]);
    });

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: ws });
    await settingsService.saveProviderConfig({
      providerId: "mock-vision",
      providerName: "Mock Vision",
      baseUrl: server.baseUrl,
      api: "openai-completions",
      apiKey: "sk-mock-vision-1234",
      customModels: [
        { id: "vision-1", name: "Vision 1", reasoning: false, supportsImageInput: true },
        { id: "text-only-1", name: "Text Only 1", reasoning: false, supportsImageInput: false },
      ],
    });
    await settingsService.updateSettings({
      defaultProvider: "mock-vision",
      defaultModel: "vision-1",
    });

    const events: AgentStreamEvent[] = [];
    const host = await PiSessionHost.create({
      settingsService,
      agentDir,
      cwd: ws,
      onEvent: (ev) => events.push(ev),
    });

    const valid1x1PngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    try {
      expect(host.getStateSnapshot().activeModel?.supportsImageInput).toBe(true);

      await host.sendPrompt({
        text: "Analyze screenshot and log",
        images: [{ name: "snap.png", mimeType: "image/png", data: valid1x1PngBase64 }],
        attachments: [{ name: "error.log", content: "FATAL: port already in use" }],
      });
      await waitForEvent(events, (e) => e.type === "run_end");

      expect(capturedBody).toContain("image_url");
      expect(capturedBody).toContain(`data:image/png;base64,${valid1x1PngBase64}`);
      expect(capturedBody).toContain('<attached_file name=\\"error.log\\">');
      expect(capturedBody).toContain("FATAL: port already in use");

      await settingsService.updateSettings({
        defaultProvider: "mock-vision",
        defaultModel: "text-only-1",
      });
      await host.syncFromSettings();
      expect(host.getStateSnapshot().activeModel?.supportsImageInput).toBe(false);

      await expect(
        host.sendPrompt({
          text: "Should fail with image",
          images: [{ name: "snap.png", mimeType: "image/png", data: valid1x1PngBase64 }],
        }),
      ).rejects.toThrow("does not support image inputs");
    } finally {
      await host.dispose();
      await server.close();
    }
  });

  it("reports real supportedThinkingLevels and preserves max level on deepseek-v4-pro", async () => {
    const agentDir = makeTempDir("picode-host-thinking-agent-");
    const ws = makeTempDir("picode-host-thinking-ws-");

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: ws });
    await settingsService.saveProviderConfig({
      providerId: "deepseek",
      apiKey: "sk-mock-deepseek-1234",
    });

    const host = await PiSessionHost.create({
      settingsService,
      agentDir,
      cwd: ws,
    });

    try {
      const switched = await host.updateConfig({
        provider: "deepseek",
        modelId: "deepseek-v4-pro",
      });
      expect(switched.activeModel?.id).toBe("deepseek-v4-pro");
      expect(switched.activeModel?.supportedThinkingLevels).toEqual(["off", "high", "max"]);

      const maxState = await host.updateConfig({ thinkingLevel: "max" });
      expect(maxState.thinkingLevel).toBe("max");
      expect((await settingsService.getState()).defaultThinkingLevel).toBe("max");

      const clampedState = await host.updateConfig({ thinkingLevel: "low" });
      expect(clampedState.thinkingLevel).toBe("high");
      expect((await settingsService.getState()).defaultThinkingLevel).toBe("high");
    } finally {
      await host.dispose();
    }
  });
});
