import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TerminalDataEvent, TerminalExitEvent } from "@picode/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { PtyManager } from "../src/main/pty-manager.js";

const managers: PtyManager[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  while (managers.length > 0) {
    managers.pop()?.disposeAll();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 80 });
      } catch {
        // Windows ConPTY may retain cwd directory handles briefly after force kill
      }
    }
  }
});

describe("PtyManager (Slice 1.3)", () => {
  it("spawns PowerShell/shell PTY, executes commands, resizes safely, and cleans up on exit", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "picode-pty-test-"));
    tempDirs.push(cwd);

    let output = "";
    const exits: TerminalExitEvent[] = [];

    const manager = new PtyManager({
      onData: (ev: TerminalDataEvent) => {
        output += ev.data;
      },
      onExit: (ev: TerminalExitEvent) => {
        exits.push(ev);
      },
    });
    managers.push(manager);

    const info = manager.create({ cols: 80, rows: 24, cwd });
    expect(info.id).toBe("term-1");
    expect(info.cwd).toBe(cwd);
    expect(manager.activeCount()).toBe(1);

    manager.resize(info.id, 110, 32);
    manager.write(info.id, "echo PICODE_PTY_MARKER_123\r");

    await new Promise<void>((resolveWait, rejectWait) => {
      const deadline = Date.now() + 8000;
      const timer = setInterval(() => {
        if (output.includes("PICODE_PTY_MARKER_123")) {
          clearInterval(timer);
          resolveWait();
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          rejectWait(new Error(`Timed out waiting for PTY output. Captured: ${output}`));
        }
      }, 50);
    });

    manager.write(info.id, "exit\r");
    await new Promise<void>((resolveWait, rejectWait) => {
      const deadline = Date.now() + 5000;
      const timer = setInterval(() => {
        if (exits.length > 0) {
          clearInterval(timer);
          resolveWait();
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          rejectWait(new Error("Timed out waiting for PTY exit event"));
        }
      }, 50);
    });

    expect(exits[0]?.id).toBe(info.id);
    expect(manager.activeCount()).toBe(0);
  });

  it("spawns dedicated run processes with env overrides and reports exact exit codes", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "picode-pty-run-test-"));
    tempDirs.push(cwd);
    const scriptPath = join(cwd, "check.js");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(
      scriptPath,
      "console.log('PTY_RUN_MARKER_' + (process.env.PICODE_CUSTOM_VAR || '')); process.exit(3);\n",
      "utf8",
    );

    let output = "";
    const exits: TerminalExitEvent[] = [];

    const manager = new PtyManager({
      onData: (ev: TerminalDataEvent) => {
        output += ev.data;
      },
      onExit: (ev: TerminalExitEvent) => {
        exits.push(ev);
      },
    });
    managers.push(manager);

    const info = manager.createProcess({
      idPrefix: "run",
      file: process.execPath,
      args: [scriptPath],
      cwd,
      cols: 80,
      rows: 24,
      label: "check.js",
      envOverrides: {
        PICODE_CUSTOM_VAR: "42",
      },
    });
    expect(info.id.startsWith("run-")).toBe(true);

    await new Promise<void>((resolveWait, rejectWait) => {
      const deadline = Date.now() + 8000;
      const timer = setInterval(() => {
        if (exits.length > 0 && output.includes("PTY_RUN_MARKER_42")) {
          clearInterval(timer);
          resolveWait();
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          rejectWait(new Error(`Timed out waiting for run PTY. Output: ${output}`));
        }
      }, 50);
    });

    expect(exits[0]?.exitCode).toBe(3);
    expect(manager.activeCount()).toBe(0);

    // Killing an active long-running process emits exit once and clears activeCount
    const longScript = join(cwd, "long.js");
    writeFileSync(longScript, "console.log('LONG_STARTED'); setInterval(() => {}, 500);\n", "utf8");
    const longInfo = manager.createProcess({
      idPrefix: "run",
      file: process.execPath,
      args: [longScript],
      cwd,
      cols: 80,
      rows: 24,
      label: "long.js",
    });
    await new Promise<void>((resolveWait, rejectWait) => {
      const deadline = Date.now() + 5000;
      const timer = setInterval(() => {
        if (output.includes("LONG_STARTED")) {
          clearInterval(timer);
          resolveWait();
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          rejectWait(new Error("Timed out waiting for long.js start"));
        }
      }, 40);
    });
    expect(manager.activeCount()).toBe(1);
    manager.kill(longInfo.id);
    await new Promise((r) => setTimeout(r, 200));
    const longExits = exits.filter((e) => e.id === longInfo.id);
    expect(longExits).toHaveLength(1);
    expect(longExits[0]?.exitCode).toBe(130);
    expect(manager.activeCount()).toBe(0);
  });
});
