import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const pkgRequire = createRequire(import.meta.url);

/**
 * Probe `node-pty` availability inside Electron Main without leaking long-lived shells.
 */
export async function probeNodePty(): Promise<{ ready: boolean; error?: string }> {
  try {
    const pty = (await import("node-pty")) as typeof import("node-pty");
    if (typeof pty.spawn !== "function") {
      return { ready: false, error: "node-pty spawn function missing" };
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
 * Probe WASM SQLite (`sql.js`) initialization and query execution inside Electron Main.
 */
export async function probeWasmSqlite(): Promise<{ ready: boolean; error?: string }> {
  try {
    const initSqlJs = (await import("sql.js")).default;
    const wasmPath = pkgRequire.resolve("sql.js/dist/sql-wasm.wasm");
    if (!existsSync(wasmPath)) {
      return { ready: false, error: `Missing sql-wasm.wasm at ${wasmPath}` };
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
