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
  cols: number;
  rows: number;
  pipeReady: boolean;
  pendingResize: { cols: number; rows: number } | null;
  pendingData: string;
  flushTimer: NodeJS.Timeout | null;
  exitEmitted: boolean;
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

export interface CreateProcessTerminalOptions {
  idPrefix?: string;
  file: string;
  args: string[];
  cwd: string;
  cols: number;
  rows: number;
  label: string;
  envOverrides?: Record<string, string>;
}

function buildPtyEnv(envOverrides?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, val] of Object.entries(process.env)) {
    if (val !== undefined) {
      env[key] = val;
    }
  }
  if (envOverrides) {
    for (const [key, val] of Object.entries(envOverrides)) {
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

  private spawnEntry(params: {
    id: string;
    file: string;
    args: string[];
    cwd: string;
    cols: number;
    rows: number;
    label: string;
    envOverrides?: Record<string, string>;
  }): TerminalInfo {
    const safeCols = Math.max(2, Math.floor(params.cols));
    const safeRows = Math.max(1, Math.floor(params.rows));

    const proc = pty.spawn(params.file, params.args, {
      name: "xterm-256color",
      cols: safeCols,
      rows: safeRows,
      cwd: params.cwd,
      env: buildPtyEnv(params.envOverrides),
    });

    const entry: ActiveTerminal = {
      id: params.id,
      proc,
      shell: params.label,
      cwd: params.cwd,
      cols: safeCols,
      rows: safeRows,
      pipeReady: false,
      pendingResize: null,
      pendingData: "",
      flushTimer: null,
      exitEmitted: false,
    };
    this.terminals.set(params.id, entry);

    proc.onData((data) => {
      const current = this.terminals.get(params.id);
      if (!current) return;
      if (!current.pipeReady) {
        current.pipeReady = true;
        if (current.pendingResize && !current.exitEmitted) {
          const { cols, rows } = current.pendingResize;
          current.pendingResize = null;
          try {
            current.proc.resize(cols, rows);
          } catch {
            // ignore race if PTY exited simultaneously
          }
        }
      }
      current.pendingData += data;
      if (current.pendingData.length >= DATA_BATCH_FLUSH_CHARS) {
        this.flushData(params.id);
        return;
      }
      if (!current.flushTimer) {
        current.flushTimer = setTimeout(() => {
          this.flushData(params.id);
        }, DATA_BATCH_WINDOW_MS);
      }
    });

    proc.onExit(({ exitCode, signal }) => {
      this.flushData(params.id);
      this.terminals.delete(params.id);
      if (entry.exitEmitted) return;
      entry.exitEmitted = true;
      this.onExit?.({ id: params.id, exitCode, signal });
    });

    return { id: params.id, shell: params.label, cwd: params.cwd };
  }

  create(req: CreateTerminalRequest, fallbackCwd?: string): TerminalInfo {
    const id = `term-${this.nextId++}`;
    const { file, args, label } = resolveShell();
    const cwd = resolveWorkingDirectory(req.cwd, fallbackCwd);
    return this.spawnEntry({
      id,
      file,
      args,
      cwd,
      cols: req.cols,
      rows: req.rows,
      label,
    });
  }

  /** Spawn a direct command or script execution inside a dedicated PTY session. */
  createProcess(options: CreateProcessTerminalOptions): TerminalInfo {
    const prefix = options.idPrefix ?? "run";
    const id = `${prefix}-${this.nextId++}`;
    const cwd = resolveWorkingDirectory(options.cwd);
    return this.spawnEntry({
      id,
      file: options.file,
      args: options.args,
      cwd,
      cols: options.cols,
      rows: options.rows,
      label: options.label,
      envOverrides: options.envOverrides,
    });
  }

  /** Terminate every active terminal whose ID starts with `prefix` (e.g., stale run sessions). */
  killByPrefix(prefix: string): void {
    for (const id of Array.from(this.terminals.keys())) {
      if (id.startsWith(prefix)) {
        this.kill(id);
      }
    }
  }

  write(id: string, data: string): void {
    const term = this.terminals.get(id);
    if (!term || term.exitEmitted) return;
    try {
      term.proc.write(data);
    } catch {
      // ignore writes racing with PTY exit
    }
  }

  resize(id: string, cols: number, rows: number): void {
    const term = this.terminals.get(id);
    if (!term || term.exitEmitted) return;
    const safeCols = Math.max(2, Math.floor(cols));
    const safeRows = Math.max(1, Math.floor(rows));
    if (safeCols === term.cols && safeRows === term.rows) return;
    term.cols = safeCols;
    term.rows = safeRows;
    if (!term.pipeReady) {
      term.pendingResize = { cols: safeCols, rows: safeRows };
      return;
    }
    try {
      term.proc.resize(safeCols, safeRows);
    } catch {
      // ignore races when PTY closes before resize is applied
    }
  }

  kill(id: string, emitExit = true): void {
    const term = this.terminals.get(id);
    if (!term) return;
    this.flushData(id);
    this.terminals.delete(id);
    if (emitExit && !term.exitEmitted) {
      term.exitEmitted = true;
      this.onExit?.({ id, exitCode: 130 });
    }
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
      this.kill(id, false);
    }
  }
}
