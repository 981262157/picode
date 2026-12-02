import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IPC_CHANNELS } from "@picode/protocol";
import { app, BrowserWindow, Menu } from "electron";
import { WorkspaceFsService } from "./fs-service.js";
import { registerIpcHandlers } from "./ipc-handlers.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const isSmokeMode = process.env.PICODE_SMOKE_CHECK === "1" || process.argv.includes("--smoke-exit");
if (isSmokeMode) {
  app.setPath("userData", join(tmpdir(), "picode-smoke-userdata"));
}

function installAcceleratorMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [{ role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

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
    backgroundColor: "#1f1f1f",
    title: "Pi-Code",
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#181818",
      symbolColor: "#cccccc",
      height: 35,
    },
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(currentDir, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);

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
        while (
          (!document.querySelector('[data-relpath="hello.ts"]') ||
            !document.querySelector('[data-relpath="notes.md"]')) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }

        // Open hello.ts and notes.md as two separate tabs
        document.querySelector('[data-relpath="hello.ts"] button')?.click();
        while (!document.querySelector('[data-testid="editor-tab"][data-relpath="hello.ts"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        document.querySelector('[data-relpath="notes.md"] button')?.click();
        while (!document.querySelector('[data-testid="editor-tab"][data-relpath="notes.md"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        while (!document.querySelector(".monaco-editor") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
      })()
    `);

    // Verify external file creation auto-refreshes the React FileTree via Chokidar IPC push
    writeFileSync(join(smokeWorkspace, "external-watch.ts"), "export const watched = 1;\n", "utf8");

    const focusInfo = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 5000;
        while (!document.querySelector('[data-relpath="external-watch.ts"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        // Switch back to hello.ts tab (CodeEditorPane calls editor.focus() automatically)
        document.querySelector('[data-testid="editor-tab"][data-relpath="hello.ts"] button')?.click();
        await new Promise((r) => setTimeout(r, 120));
        const inputEl = document.querySelector(".monaco-editor .native-edit-context, .monaco-editor textarea");
        if (inputEl instanceof HTMLElement) inputEl.focus();
        return {
          activeTag: document.activeElement?.tagName ?? null,
          activeClass: document.activeElement?.className ?? null,
        };
      })()
    `);

    win.webContents.focus();
    for (const ch of "// edited\n") {
      if (ch === "\n") {
        win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
        win.webContents.sendInputEvent({ type: "char", keyCode: "Enter" });
        win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
      } else {
        win.webContents.sendInputEvent({ type: "char", keyCode: ch });
      }
    }

    const smokeResult = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 5000;
        const helloTab = () => document.querySelector('[data-testid="editor-tab"][data-relpath="hello.ts"]');
        while (helloTab()?.getAttribute("data-dirty") !== "true" && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const dirtyAfterEdit = helloTab()?.getAttribute("data-dirty") === "true";

        // Switch to notes.md and back, verify dirty state persists across tab switch
        document.querySelector('[data-testid="editor-tab"][data-relpath="notes.md"] button')?.click();
        await new Promise((r) => setTimeout(r, 50));
        document.querySelector('[data-testid="editor-tab"][data-relpath="hello.ts"] button')?.click();
        await new Promise((r) => setTimeout(r, 50));
        const dirtyAfterSwitch = helloTab()?.getAttribute("data-dirty") === "true";

        // Save via Save button
        const saveBtn = document.querySelector('[data-testid="save-tab-btn"]');
        if (saveBtn instanceof HTMLButtonElement) saveBtn.click();
        while (helloTab()?.getAttribute("data-dirty") !== "false" && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }

        const ping = await window.picodeBridge.ping({ message: "slice1.2", sentAt: Date.now() });
        const info = await window.picodeBridge.getRuntimeInfo();
        const tabCount = document.querySelectorAll('[data-testid="editor-tab"]').length;
        const hasHello = Boolean(document.querySelector('[data-relpath="hello.ts"]'));
        const hasWatchedFile = Boolean(document.querySelector('[data-relpath="external-watch.ts"]'));
        const hasMonaco = Boolean(document.querySelector(".monaco-editor"));
        const hasTitleBar = Boolean(document.querySelector('[data-testid="titlebar"]'));
        const hasStatusBar = Boolean(document.querySelector('[data-testid="statusbar"]'));
        const cleanAfterSave = helloTab()?.getAttribute("data-dirty") === "false";
        return {
          ping,
          info,
          tabCount,
          dirtyAfterEdit,
          dirtyAfterSwitch,
          cleanAfterSave,
          hasHello,
          hasWatchedFile,
          hasMonaco,
          hasTitleBar,
          hasStatusBar,
        };
      })()
    `);
    const diskContent = readFileSync(join(smokeWorkspace, "hello.ts"), "utf8");
    const diskSaved = diskContent.includes("// edited");
    const menuBarHidden = !win.isMenuBarVisible();
    console.log(
      "ELECTRON_SMOKE_OK",
      JSON.stringify({ ...smokeResult, focusInfo, diskSaved, menuBarHidden, consoleErrors }),
    );
    const ok =
      smokeResult.hasMonaco &&
      smokeResult.hasTitleBar &&
      smokeResult.hasStatusBar &&
      menuBarHidden &&
      smokeResult.tabCount === 2 &&
      smokeResult.dirtyAfterEdit &&
      smokeResult.dirtyAfterSwitch &&
      smokeResult.cleanAfterSave &&
      diskSaved &&
      smokeResult.hasHello &&
      smokeResult.hasWatchedFile &&
      smokeResult.info?.nodePtyReady === true &&
      smokeResult.info?.sqliteReady === true &&
      consoleErrors.length === 0;
    await fsService.dispose();
    try {
      rmSync(smokeWorkspace, { recursive: true, force: true });
    } catch {
      // ignore temp workspace cleanup locks on exit
    }
    app.exit(ok ? 0 : 1);
  } catch (error) {
    console.error("ELECTRON_SMOKE_FAILED", error);
    await fsService.dispose();
    try {
      rmSync(smokeWorkspace, { recursive: true, force: true });
    } catch {
      // ignore temp workspace cleanup locks on exit
    }
    app.exit(1);
  }
}

app.whenReady().then(async () => {
  installAcceleratorMenu();
  registerIpcHandlers(fsService);

  let smokeWorkspace: string | undefined;
  if (isSmokeMode) {
    smokeWorkspace = mkdtempSync(join(tmpdir(), "picode-electron-smoke-"));
    writeFileSync(join(smokeWorkspace, "hello.ts"), "export const smoke = true;\n", "utf8");
    writeFileSync(join(smokeWorkspace, "notes.md"), "# Smoke Notes\n", "utf8");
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
