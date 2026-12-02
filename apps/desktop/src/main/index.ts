import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IPC_CHANNELS } from "@picode/protocol";
import { app, BrowserWindow } from "electron";
import { WorkspaceFsService } from "./fs-service.js";
import { registerIpcHandlers } from "./ipc-handlers.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const isSmokeMode = process.env.PICODE_SMOKE_CHECK === "1" || process.argv.includes("--smoke-exit");

const fsService = new WorkspaceFsService({
  onWatchEvent: (event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.FS_WATCH_EVENT, event);
      }
    }
  },
});

async function createMainWindow(): Promise<{ win: BrowserWindow; consoleErrors: string[] }> {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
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

async function runSmokeVerification(
  win: BrowserWindow,
  consoleErrors: string[],
  smokeWorkspace: string,
): Promise<void> {
  try {
    await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 5000;
        while (!document.querySelector('[data-relpath="hello.ts"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const itemBtn = document.querySelector('[data-relpath="hello.ts"] button');
        if (itemBtn) itemBtn.click();
        while (!document.querySelector(".monaco-editor") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
      })()
    `);

    // Verify external file creation auto-refreshes the React FileTree via Chokidar IPC push
    writeFileSync(join(smokeWorkspace, "external-watch.ts"), "export const watched = 1;\n", "utf8");

    const smokeResult = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 5000;
        while (!document.querySelector('[data-relpath="external-watch.ts"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const ping = await window.picodeBridge.ping({ message: "slice1.1", sentAt: Date.now() });
        const info = await window.picodeBridge.getRuntimeInfo();
        const hasHello = Boolean(document.querySelector('[data-relpath="hello.ts"]'));
        const hasWatchedFile = Boolean(document.querySelector('[data-relpath="external-watch.ts"]'));
        const hasMonaco = Boolean(document.querySelector(".monaco-editor"));
        return { ping, info, hasHello, hasWatchedFile, hasMonaco };
      })()
    `);
    console.log("ELECTRON_SMOKE_OK", JSON.stringify({ ...smokeResult, consoleErrors }));
    const ok =
      smokeResult.hasMonaco &&
      smokeResult.hasHello &&
      smokeResult.hasWatchedFile &&
      smokeResult.info?.nodePtyReady === true &&
      smokeResult.info?.sqliteReady === true &&
      consoleErrors.length === 0;
    await fsService.dispose();
    rmSync(smokeWorkspace, { recursive: true, force: true });
    app.exit(ok ? 0 : 1);
  } catch (error) {
    console.error("ELECTRON_SMOKE_FAILED", error);
    await fsService.dispose();
    rmSync(smokeWorkspace, { recursive: true, force: true });
    app.exit(1);
  }
}

app.whenReady().then(async () => {
  registerIpcHandlers(fsService);

  let smokeWorkspace: string | undefined;
  if (isSmokeMode) {
    smokeWorkspace = mkdtempSync(join(tmpdir(), "picode-electron-smoke-"));
    writeFileSync(join(smokeWorkspace, "hello.ts"), "export const smoke = true;\n", "utf8");
    await fsService.setWorkspaceRoot(smokeWorkspace);
    await fsService.waitForWatcherReady();
  }

  const { win, consoleErrors } = await createMainWindow();

  if (isSmokeMode && smokeWorkspace) {
    await runSmokeVerification(win, consoleErrors, smokeWorkspace);
  }
});

app.on("before-quit", () => {
  void fsService.dispose();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
