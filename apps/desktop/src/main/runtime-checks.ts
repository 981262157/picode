import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const pkgRequire = createRequire(import.meta.url);

export interface RuntimeProbeOptions {
  /** Execute a live child spawn / SQLite query (used in smoke/diagnostic mode, skipped on fast interactive startup). */
  liveExecution?: boolean;
}

/**
 * Verify `node-pty` availability inside Electron Main.
 * On normal interactive startup, verifies native module loading without spawning an idle `cmd.exe`.
 */
export async function probeNodePty(
  options: RuntimeProbeOptions = {},
): Promise<{ ready: boolean; error?: string }> {
  try {
    const pty = (await import("node-pty")) as typeof import("node-pty");
    if (typeof pty.spawn !== "function") {
      return { ready: false, error: "node-pty spawn function missing" };
    }

    if (!options.liveExecution) {
      return { ready: true };
    }

    const shell = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
    const args = process.platform === "win32" ? ["/c", "echo", "pty_ok"] : ["-c", "echo pty_ok"];
    const proc = pty.spawn(shell, args, {
      name: "xterm-256color",
      cols: 80,
      rows: 24,
      cwd: process.cwd(),
    });

    const output = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      const timer = setTimeout(() => {
        try {
          proc.kill();
        } catch {
          // ignore cleanup failure
        }
        reject(new Error("node-pty probe timed out"));
      }, 4000);

      proc.onData((chunk) => {
        buffer += chunk;
      });
      proc.onExit(() => {
        clearTimeout(timer);
        resolve(buffer);
      });
    });

    return { ready: output.includes("pty_ok") };
  } catch (error) {
    return {
      ready: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Verify WASM SQLite (`sql.js`) availability inside Electron Main.
 * On normal interactive startup, checks WASM asset presence & module import without blocking boot on `SELECT 1+1`.
 */
export async function probeWasmSqlite(
  options: RuntimeProbeOptions = {},
): Promise<{ ready: boolean; error?: string }> {
  try {
    const initSqlJs = (await import("sql.js")).default;
    const rawWasmPath = pkgRequire.resolve("sql.js/dist/sql-wasm.wasm");
    const unpackedWasmPath = rawWasmPath.replace(/app\.asar([\\/])/g, "app.asar.unpacked$1");
    const wasmPath = existsSync(unpackedWasmPath) ? unpackedWasmPath : rawWasmPath;
    if (!existsSync(wasmPath)) {
      return { ready: false, error: `Missing sql-wasm.wasm at ${wasmPath}` };
    }

    if (!options.liveExecution) {
      return { ready: typeof initSqlJs === "function" };
    }

    const sqlDistDir = dirname(wasmPath);
    const SQL = await initSqlJs({
      locateFile: (file: string) => join(sqlDistDir, file),
    });
    const db = new SQL.Database();
    const res = db.exec("SELECT 1 + 1 AS sum;");
    db.close();

    const value = res[0]?.values[0]?.[0];
    return { ready: value === 2 };
  } catch (error) {
    return {
      ready: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
