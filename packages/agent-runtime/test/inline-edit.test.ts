import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runPiInlineEdit, SettingsCenterService, stripCodeFences } from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startMockJsonServer(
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

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Slice 3.3 runPiInlineEdit", () => {
  it("strips outer markdown code fences cleanly", () => {
    expect(stripCodeFences("```ts\nexport const x = 1;\n```")).toBe("export const x = 1;");
    expect(stripCodeFences("export const y = 2;\n")).toBe("export const y = 2;");
  });

  it("generates inline code replacement via Pi ModelRuntime including diagnostics and rules", async () => {
    const agentDir = makeTempDir("picode-ie-agent-");
    const ws = makeTempDir("picode-ie-ws-");
    writeFileSync(join(ws, "AGENTS.md"), "INLINE_RULE_TOKEN: Add JSDoc.\n", "utf8");

    let capturedBody = "";
    const server = await startMockJsonServer((_req, res, body) => {
      capturedBody = body;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          id: "ie-1",
          object: "chat.completion.chunk",
          choices: [
            {
              index: 0,
              delta: {
                role: "assistant",
                content:
                  "```ts\n/** Guarded sum */\nexport function sum(a: number) { return a; }\n```",
              },
              finish_reason: "stop",
            },
          ],
        })}\n\n`,
      );
      res.end("data: [DONE]\n\n");
    });

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: ws });
    await settingsService.saveProviderConfig({
      providerId: "mock-ie",
      providerName: "Mock IE",
      baseUrl: server.baseUrl,
      api: "openai-completions",
      apiKey: "sk-ie-1234",
      customModels: [{ id: "m-ie", name: "M IE", reasoning: false }],
    });
    await settingsService.updateSettings({ defaultProvider: "mock-ie", defaultModel: "m-ie" });

    try {
      const result = await runPiInlineEdit({
        settingsService,
        workspaceRoot: ws,
        agentDir,
        req: {
          relPath: "src/sum.ts",
          instruction: "Add boundary guard and JSDoc",
          selectionText: "export function sum(a: number) { return a; }",
          prefixContext: "// prefix",
          suffixContext: "// suffix",
          startLine: 1,
          endLine: 1,
          fileDiagnostics: ["src/sum.ts:1:1 [tsc] Missing guard"],
        },
      });

      expect(result.replacementText).toBe(
        "/** Guarded sum */\nexport function sum(a: number) { return a; }",
      );
      expect(result.modelId).toBe("m-ie");
      expect(capturedBody).toContain("INLINE_RULE_TOKEN");
      expect(capturedBody).toContain("Missing guard");
    } finally {
      await server.close();
    }
  }, 15_000);
});
