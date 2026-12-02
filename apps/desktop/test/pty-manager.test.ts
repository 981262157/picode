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
    if (dir) rmSync(dir, { recursive: true, force: true });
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
});
