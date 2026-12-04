import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuilderStateSnapshot, DiagnosticItem } from "@picode/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  BuilderOrchestrator,
  extractBuilderPlanSteps,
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

function writeSseChunks(res: ServerResponse, chunks: Array<Record<string, unknown>>): void {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const chunk of chunks) {
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  }
  res.end("data: [DONE]\n\n");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Slice 3.2 BuilderOrchestrator & LSP self-heal loop", () => {
  it("parses numbered/checklist steps from <plan> blocks", () => {
    const steps = extractBuilderPlanSteps(
      "<plan>\n1. Create typed helper module\n2. Fix invalid return type\n</plan>",
    );
    expect(steps.map((s) => s.title)).toEqual([
      "Create typed helper module",
      "Fix invalid return type",
    ]);
  });

  it("self-heals an initial broken file mutation once diagnostics report an error until 0 errors", async () => {
    const agentDir = makeTempDir("picode-builder-agent-");
    const ws = makeTempDir("picode-builder-ws-");

    let turn = 0;
    const server = await startMockSseServer((_req, res, body) => {
      turn++;
      if (turn === 1) {
        writeSseChunks(res, [
          {
            id: "b1",
            object: "chat.completion.chunk",
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  content: "<plan>\n1. Write add.ts function\n</plan>",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_b1_write",
                      type: "function",
                      function: {
                        name: "write",
                        arguments: JSON.stringify({
                          path: "add.ts",
                          content: 'export function add(a: number): number { return "bad"; }\n',
                        }),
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
      if (turn === 2) {
        writeSseChunks(res, [
          {
            id: "b2",
            object: "chat.completion.chunk",
            choices: [
              {
                index: 0,
                delta: { role: "assistant", content: "Initial implementation written." },
                finish_reason: "stop",
              },
            ],
          },
        ]);
        return;
      }
      if (turn === 3 && body.includes("Builder Auto Self-Heal Round 2/4")) {
        writeSseChunks(res, [
          {
            id: "b3",
            object: "chat.completion.chunk",
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_b2_fix",
                      type: "function",
                      function: {
                        name: "write",
                        arguments: JSON.stringify({
                          path: "add.ts",
                          content: "export function add(a: number): number { return a + 1; }\n",
                        }),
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
          id: "b4",
          object: "chat.completion.chunk",
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: "Fixed type mismatch." },
              finish_reason: "stop",
            },
          ],
        },
      ]);
    });

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: ws });
    await settingsService.saveProviderConfig({
      providerId: "mock-builder",
      providerName: "Mock Builder",
      baseUrl: server.baseUrl,
      api: "openai-completions",
      apiKey: "sk-builder-1234",
      customModels: [{ id: "m-build", name: "M Build", reasoning: false }],
    });

    const host = await PiSessionHost.create({ settingsService, agentDir, cwd: ws });
    await host.updateConfig({
      provider: "mock-builder",
      modelId: "m-build",
      permissionMode: "auto",
    });

    const snapshots: BuilderStateSnapshot[] = [];
    const orchestrator = new BuilderOrchestrator({
      host,
      runDiagnostics: async () => {
        const content = readFileSync(join(ws, "add.ts"), "utf8");
        if (content.includes('"bad"')) {
          const item: DiagnosticItem = {
            id: "ts-1",
            file: "add.ts",
            line: 1,
            column: 41,
            severity: "error",
            source: "tsc",
            code: "TS2322",
            message: "Type 'string' is not assignable to type 'number'.",
          };
          return [item];
        }
        return [];
      },
      onStateChange: (s) => snapshots.push(s),
    });

    try {
      const finalState = await orchestrator.startTask({
        prompt: "Create add.ts returning a + 1",
        maxIterations: 4,
      });

      expect(finalState.status).toBe("completed");
      expect(finalState.remainingErrorCount).toBe(0);
      expect(finalState.iteration).toBe(2);
      expect(snapshots.some((s) => s.status === "healing")).toBe(true);
      expect(readFileSync(join(ws, "add.ts"), "utf8")).toContain("return a + 1");
    } finally {
      await host.dispose();
      await server.close();
    }
  }, 15_000);

  it("stops cleanly at maxIterations circuit breaker when errors persist", async () => {
    const agentDir = makeTempDir("picode-breaker-agent-");
    const ws = makeTempDir("picode-breaker-ws-");
    writeFileSync(join(ws, "broken.ts"), "export const x: number = 'nope';\n", "utf8");

    const server = await startMockSseServer((_req, res) => {
      writeSseChunks(res, [
        {
          id: "brk",
          object: "chat.completion.chunk",
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: "Attempted repair." },
              finish_reason: "stop",
            },
          ],
        },
      ]);
    });

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: ws });
    await settingsService.saveProviderConfig({
      providerId: "mock-brk",
      providerName: "Mock Breaker",
      baseUrl: server.baseUrl,
      api: "openai-completions",
      apiKey: "sk-brk-1234",
      customModels: [{ id: "m-brk", name: "M Brk", reasoning: false }],
    });

    const host = await PiSessionHost.create({ settingsService, agentDir, cwd: ws });
    await host.updateConfig({ provider: "mock-brk", modelId: "m-brk" });

    const orchestrator = new BuilderOrchestrator({
      host,
      runDiagnostics: async () => [
        {
          id: "ts-err",
          file: "broken.ts",
          line: 1,
          column: 14,
          severity: "error",
          source: "tsc",
          code: "TS2322",
          message: "Persistent error",
        },
      ],
    });

    try {
      const finalState = await orchestrator.startTask({
        prompt: "Fix broken.ts",
        maxIterations: 2,
      });
      expect(finalState.status).toBe("failed");
      expect(finalState.iteration).toBe(2);
      expect(finalState.remainingErrorCount).toBe(1);
    } finally {
      await host.dispose();
      await server.close();
    }
  }, 15_000);
});
