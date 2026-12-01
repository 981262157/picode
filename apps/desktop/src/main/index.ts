import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  IPC_CHANNELS,
  PingRequestSchema,
  PingResponseSchema,
  parseSchema,
  type RuntimeInfo,
  RuntimeInfoSchema,
} from "@picode/protocol";
import { app, BrowserWindow, ipcMain } from "electron";
import { probeNodePty, probeWasmSqlite } from "./runtime-checks.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const isSmokeMode = process.env.PICODE_SMOKE_CHECK === "1" || process.argv.includes("--smoke-exit");

let pendingRuntimeInfo: Promise<RuntimeInfo> | undefined;

function collectRuntimeInfo(): Promise<RuntimeInfo> {
  if (pendingRuntimeInfo) return pendingRuntimeInfo;

  pendingRuntimeInfo = (async () => {
    const [ptyResult, sqliteResult] = await Promise.all([probeNodePty(), probeWasmSqlite()]);
    if (!ptyResult.ready) {
      console.warn("[runtime-check] node-pty not ready:", ptyResult.error);
    }
    if (!sqliteResult.ready) {
      console.warn("[runtime-check] sql.js not ready:", sqliteResult.error);
    }

    return parseSchema(
      RuntimeInfoSchema,
      {
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.versions.node,
        electronVersion: process.versions.electron ?? "unknown",
        chromeVersion: process.versions.chrome ?? "unknown",
        nodePtyReady: ptyResult.ready,
        sqliteReady: sqliteResult.ready,
      },
      "RuntimeInfo",
    );
  })();

  return pendingRuntimeInfo;
}

function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.SYSTEM_PING, (_event, rawPayload: unknown) => {
    const req = parseSchema(PingRequestSchema, rawPayload, "PingRequest");
    return parseSchema(
      PingResponseSchema,
      {
        reply: `pong:${req.message}`,
        receivedAt: Date.now(),
        appVersion: app.getVersion(),
      },
      "PingResponse",
    );
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_RUNTIME_INFO, async () => {
    return collectRuntimeInfo();
  });
}

async function createMainWindow(): Promise<{ win: BrowserWindow; consoleErrors: string[] }> {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    show: !isSmokeMode,
    backgroundColor: "#0f1117",
    title: "Pi-Code",
    webPreferences: {
      preload: join(currentDir, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const consoleErrors: string[] = [];
  if (isSmokeMode) {
    win.webContents.on("console-message", (details) => {
      if (details.level === "error") {
        consoleErrors.push(details.message);
      }
    });
    win.webContents.on("preload-error", (_event, preloadPath, error) => {
      consoleErrors.push(`preload-error (${preloadPath}): ${error.message}`);
    });
  }

  if (process.env.ELECTRON_RENDERER_URL) {
    await win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    await win.loadFile(join(currentDir, "../renderer/index.html"));
  }

  return { win, consoleErrors };
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  const { win, consoleErrors } = await createMainWindow();

  if (isSmokeMode) {
    try {
      const smokeResult = await win.webContents.executeJavaScript(`
        (async () => {
          const deadline = Date.now() + 5000;
          while (!document.querySelector(".monaco-editor") && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 50));
          }
          const ping = await window.picodeBridge.ping({ message: "phase0", sentAt: Date.now() });
          const info = await window.picodeBridge.getRuntimeInfo();
          const hasMonaco = Boolean(document.querySelector(".monaco-editor"));
          return { ping, info, hasMonaco };
        })()
      `);
      console.log("ELECTRON_SMOKE_OK", JSON.stringify({ ...smokeResult, consoleErrors }));
      const ok =
        smokeResult.hasMonaco &&
        smokeResult.info?.nodePtyReady === true &&
        smokeResult.info?.sqliteReady === true &&
        consoleErrors.length === 0;
      app.exit(ok ? 0 : 1);
    } catch (error) {
      console.error("ELECTRON_SMOKE_FAILED", error);
      app.exit(1);
    }
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
