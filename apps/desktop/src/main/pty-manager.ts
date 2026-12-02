import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
import type {
  CreateTerminalRequest,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalInfo,
} from "@picode/protocol";
import * as pty from "node-pty";

interface ActiveTerminal {
  id: string;
  proc: pty.IPty;
  shell: string;
  cwd: string;
}

export interface PtyManagerOptions {
  onData?: (event: TerminalDataEvent) => void;
  onExit?: (event: TerminalExitEvent) => void;
}

function resolveShell(): { file: string; args: string[]; label: string } {
  if (process.platform === "win32") {
    const pwshPath = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
    if (existsSync(pwshPath)) {
      return { file: pwshPath, args: ["-NoLogo"], label: "pwsh" };
    }
    return { file: "powershell.exe", args: ["-NoLogo"], label: "powershell" };
  }

  const posixShell = process.env.SHELL || "/bin/bash";
  return { file: posixShell, args: [], label: basename(posixShell) };
}

function resolveWorkingDirectory(requestedCwd?: string, fallbackCwd?: string): string {
  for (const candidate of [requestedCwd, fallbackCwd, homedir(), process.cwd()]) {
    if (!candidate) continue;
    try {
      if (statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {
      // try next candidate
    }
  }
  return process.cwd();
}

function buildPtyEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, val] of Object.entries(process.env)) {
    if (val !== undefined) {
      env[key] = val;
    }
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  return env;
}

export class PtyManager {
  private readonly terminals = new Map<string, ActiveTerminal>();
  private nextId = 1;
  private readonly onData?: (event: TerminalDataEvent) => void;
  private readonly onExit?: (event: TerminalExitEvent) => void;

  constructor(options: PtyManagerOptions = {}) {
    this.onData = options.onData;
    this.onExit = options.onExit;
  }

  create(req: CreateTerminalRequest, fallbackCwd?: string): TerminalInfo {
    const id = `term-${this.nextId++}`;
    const { file, args, label } = resolveShell();
    const cwd = resolveWorkingDirectory(req.cwd, fallbackCwd);
    const cols = Math.max(2, Math.floor(req.cols));
    const rows = Math.max(1, Math.floor(req.rows));

    const proc = pty.spawn(file, args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd,
      env: buildPtyEnv(),
    });

    const entry: ActiveTerminal = { id, proc, shell: label, cwd };
    this.terminals.set(id, entry);

    proc.onData((data) => {
      this.onData?.({ id, data });
    });

    proc.onExit(({ exitCode, signal }) => {
      this.terminals.delete(id);
      this.onExit?.({ id, exitCode, signal });
    });

    return { id, shell: label, cwd };
  }

  write(id: string, data: string): void {
    const term = this.terminals.get(id);
    if (!term) return;
    term.proc.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const term = this.terminals.get(id);
    if (!term) return;
    const safeCols = Math.max(2, Math.floor(cols));
    const safeRows = Math.max(1, Math.floor(rows));
    term.proc.resize(safeCols, safeRows);
  }

  kill(id: string): void {
    const term = this.terminals.get(id);
    if (!term) return;
    this.terminals.delete(id);
    try {
      term.proc.kill();
    } catch {
      // process may already be exiting
    }
  }

  activeCount(): number {
    return this.terminals.size;
  }

  disposeAll(): void {
    for (const id of Array.from(this.terminals.keys())) {
      this.kill(id);
    }
  }
}
