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

const DATA_BATCH_WINDOW_MS = 8;
const DATA_BATCH_FLUSH_CHARS = 32 * 1024;

interface ActiveTerminal {
  id: string;
  proc: pty.IPty;
  shell: string;
  cwd: string;
  pendingData: string;
  flushTimer: NodeJS.Timeout | null;
}

export interface PtyManagerOptions {
  onData?: (event: TerminalDataEvent) => void;
  onExit?: (event: TerminalExitEvent) => void;
}

let cachedShell: { file: string; args: string[]; label: string } | null = null;

function resolveShell(): { file: string; args: string[]; label: string } {
  if (cachedShell) return cachedShell;

  if (process.platform === "win32") {
    const pwshPath = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
    cachedShell = existsSync(pwshPath)
      ? { file: pwshPath, args: ["-NoLogo"], label: "pwsh" }
      : { file: "powershell.exe", args: ["-NoLogo"], label: "powershell" };
    return cachedShell;
  }

  const posixShell = process.env.SHELL || "/bin/bash";
  cachedShell = { file: posixShell, args: [], label: basename(posixShell) };
  return cachedShell;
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

  private flushData(id: string): void {
    const term = this.terminals.get(id);
    if (!term) return;
    if (term.flushTimer) {
      clearTimeout(term.flushTimer);
      term.flushTimer = null;
    }
    if (term.pendingData.length === 0) return;

    const payload = term.pendingData;
    term.pendingData = "";
    this.onData?.({ id, data: payload });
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

    const entry: ActiveTerminal = {
      id,
      proc,
      shell: label,
      cwd,
      pendingData: "",
      flushTimer: null,
    };
    this.terminals.set(id, entry);

    proc.onData((data) => {
      const current = this.terminals.get(id);
      if (!current) return;
      current.pendingData += data;
      if (current.pendingData.length >= DATA_BATCH_FLUSH_CHARS) {
        this.flushData(id);
        return;
      }
      if (!current.flushTimer) {
        current.flushTimer = setTimeout(() => {
          this.flushData(id);
        }, DATA_BATCH_WINDOW_MS);
      }
    });

    proc.onExit(({ exitCode, signal }) => {
      this.flushData(id);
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
    if (term.flushTimer) {
      clearTimeout(term.flushTimer);
      term.flushTimer = null;
    }
    term.pendingData = "";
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
