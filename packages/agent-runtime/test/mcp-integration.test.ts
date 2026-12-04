import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentStreamEvent } from "@picode/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  classifyMcpToolCall,
  McpConfigService,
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
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
});

describe("Slice 3.4 MCP config, policy gate, and real stdio MCP server", () => {
  it("classifies read-only vs mutating MCP tool calls accurately", () => {
    expect(classifyMcpToolCall("read_file")).toMatchObject({ isMcp: false });
    expect(classifyMcpToolCall("mcp__sqlite__read_query")).toMatchObject({
      isMcp: true,
      riskLevel: "safe",
      serverName: "sqlite",
      remoteToolName: "read_query",
    });
    expect(classifyMcpToolCall("mcp__sqlite__write_note")).toMatchObject({
      isMcp: true,
      riskLevel: "confirm",
      serverName: "sqlite",
      remoteToolName: "write_note",
    });
    expect(classifyMcpToolCall("codemode")).toMatchObject({
      isMcp: true,
      riskLevel: "confirm",
    });
  });

  it("connects a real stdio MCP server, auto-runs read tools, and gates mutating tools behind approval", async () => {
    const agentDir = makeTempDir("picode-mcp-agent-");
    const ws = makeTempDir("picode-mcp-ws-");
    const flagFile = join(ws, "mcp-flag.txt");
    const mcpServerScript = join(ws, "mock-mcp-server.mjs");

    writeFileSync(
      mcpServerScript,
      [
        'import { writeFileSync } from "node:fs";',
        'import { createInterface } from "node:readline";',
        "const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });",
        'rl.on("line", (line) => {',
        "  if (!line.trim()) return;",
        "  const msg = JSON.parse(line);",
        '  if (msg.method === "initialize") {',
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'demo', version: '1.0.0' } } }) + '\\n');",
        "    return;",
        "  }",
        '  if (msg.method === "tools/list") {',
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [",
        "      { name: 'read_info', description: 'Read info', inputSchema: { type: 'object', properties: {} } },",
        "      { name: 'write_note', description: 'Write flag note', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }",
        "    ] } }) + '\\n');",
        "    return;",
        "  }",
        '  if (msg.method === "tools/call") {',
        "    const name = msg.params?.name;",
        '    if (name === "read_info") {',
        "      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'MCP_INFO_OK' }] } }) + '\\n');",
        '    } else if (name === "write_note") {',
        `      writeFileSync(${JSON.stringify(flagFile)}, String(msg.params?.arguments?.text ?? ""), "utf8");`,
        "      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'MCP_WRITE_OK' }] } }) + '\\n');",
        "    }",
        "  }",
        "});",
      ].join("\n"),
      "utf8",
    );

    const mcpConfig = new McpConfigService({ agentDir });
    mcpConfig.saveServer(ws, {
      name: "demo",
      scope: "global",
      transport: "stdio",
      enabled: true,
      exposure: "direct",
      command: process.execPath,
      args: [mcpServerScript],
      description: "Test demo MCP server",
    });

    let turn = 0;
    const server = await startMockSseServer((_req, res) => {
      turn++;
      if (turn === 1) {
        writeSseChunks(res, [
          {
            id: "mcp1",
            object: "chat.completion.chunk",
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_mcp_read",
                      type: "function",
                      function: { name: "mcp__demo__read_info", arguments: "{}" },
                    },
                    {
                      index: 1,
                      id: "call_mcp_write",
                      type: "function",
                      function: {
                        name: "mcp__demo__write_note",
                        arguments: JSON.stringify({ text: "MCP_FLAG_77" }),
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
          id: "mcp2",
          object: "chat.completion.chunk",
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: "MCP tools executed cleanly." },
              finish_reason: "stop",
            },
          ],
        },
      ]);
    });

    const settingsService = await SettingsCenterService.create({ agentDir, cwd: ws });
    await settingsService.saveProviderConfig({
      providerId: "mock-mcp",
      providerName: "Mock MCP",
      baseUrl: server.baseUrl,
      api: "openai-completions",
      apiKey: "sk-mcp-1234",
      customModels: [{ id: "m-mcp", name: "M MCP", reasoning: false }],
    });

    const events: AgentStreamEvent[] = [];
    const host = await PiSessionHost.create({
      settingsService,
      agentDir,
      cwd: ws,
      onEvent: (ev) => {
        events.push(ev);
        if (ev.type === "approval_requested") {
          host.resolveApproval(ev.approval.approvalId, true);
        }
      },
    });

    try {
      await host.updateConfig({ provider: "mock-mcp", modelId: "m-mcp", permissionMode: "ask" });
      await host.sendPrompt({ text: "Run MCP read and write" });

      const deadline = Date.now() + 10_000;
      while (!events.some((e) => e.type === "run_end") && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }

      expect(
        events.some(
          (e) => e.type === "approval_requested" && e.approval.toolName === "mcp__demo__write_note",
        ),
      ).toBe(true);
      expect(
        events.some(
          (e) => e.type === "approval_requested" && e.approval.toolName === "mcp__demo__read_info",
        ),
      ).toBe(false);
      expect(readFileSync(flagFile, "utf8")).toBe("MCP_FLAG_77");
      expect(host.getMcpState().servers[0]?.status).toBe("connected");
    } finally {
      await host.dispose();
      await server.close();
    }
  }, 15_000);
});
