import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiSmokeSession } from "./pi-smoke.js";

const tempAgentDir = mkdtempSync(join(tmpdir(), "picode-smoke-"));

try {
  const { session, modelRuntime, extensionsResult } = await createPiSmokeSession({
    cwd: process.cwd(),
    agentDir: tempAgentDir,
    enableMcp: true,
  });

  const blockedBash = await session.extensionRunner.emitToolCall({
    type: "tool_call",
    toolCallId: "smoke-1",
    toolName: "bash",
    input: { command: "rm -rf /tmp/danger" },
  });

  const allowedBash = await session.extensionRunner.emitToolCall({
    type: "tool_call",
    toolCallId: "smoke-2",
    toolName: "bash",
    input: { command: "git status" },
  });

  const blockedWrite = await session.extensionRunner.emitToolCall({
    type: "tool_call",
    toolCallId: "smoke-3",
    toolName: "write",
    input: { path: "../escape.txt", content: "x" },
  });

  console.log(
    JSON.stringify(
      {
        providersCount: modelRuntime.getProviders().length,
        activeTools: session.getActiveToolNames(),
        extensionCount: extensionsResult.extensions.length,
        extensionErrors: extensionsResult.errors,
        blockedBash,
        allowedBash: allowedBash ?? null,
        blockedWrite,
      },
      null,
      2,
    ),
  );

  session.dispose();
} finally {
  rmSync(tempAgentDir, { recursive: true, force: true });
}
