import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IPC_CHANNELS, type UiTheme } from "@picode/protocol";
import { app, BrowserWindow, Menu } from "electron";
import { DesktopCredentialsStore, getTitleBarOverlayTheme } from "./credentials-store.js";
import { WorkspaceFsService } from "./fs-service.js";
import { registerIpcHandlers } from "./ipc-handlers.js";
import { PtyManager } from "./pty-manager.js";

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

const ptyManager = new PtyManager({
  onData: (event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.TERMINAL_DATA, event);
      }
    }
  },
  onExit: (event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.TERMINAL_EXIT, event);
      }
    }
  },
});

async function createMainWindow(
  initialTheme: UiTheme,
): Promise<{ win: BrowserWindow; consoleErrors: string[] }> {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    show: !isSmokeMode,
    backgroundColor: initialTheme === "light" ? "#ffffff" : "#1f1f1f",
    title: "Pi-Code",
    titleBarStyle: "hidden",
    titleBarOverlay: getTitleBarOverlayTheme(initialTheme),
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
  smokeAgentDir: string,
): Promise<void> {
  let mockServer: ReturnType<typeof createServer> | undefined;
  try {
    mockServer = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          id: "chatcmpl-smoke",
          object: "chat.completion.chunk",
          choices: [
            { index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" },
          ],
        })}\n\n`,
      );
      res.end("data: [DONE]\n\n");
    });
    await new Promise<void>((resolve) => mockServer?.listen(0, "127.0.0.1", resolve));
    const addr = mockServer.address();
    const mockBaseUrl = addr && typeof addr !== "string" ? `http://127.0.0.1:${addr.port}/v1` : "";

    const onboardingVerified = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 6000;
        while (!document.querySelector('[data-testid="onboarding-modal"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const sawOnboarding = Boolean(document.querySelector('[data-testid="onboarding-modal"]'));
        document.querySelector('[data-testid="onboarding-skip-btn"]')?.click();
        while (document.querySelector('[data-testid="onboarding-modal"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const dismissedOnboarding = !document.querySelector('[data-testid="onboarding-modal"]');
        return { sawOnboarding, dismissedOnboarding };
      })()
    `);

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

        // Verify Bottom Panel, xterm.js terminal UI, and Problems panel skeleton (Slice 1.3)
        const hasBottomPanel = Boolean(document.querySelector('[data-testid="bottom-panel"]'));
        while (!document.querySelector('[data-testid="terminal-container"] .xterm') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const hasTerminalXterm = Boolean(
          document.querySelector('[data-testid="terminal-container"] .xterm'),
        );

        const problemsTab = document.querySelector('[data-testid="panel-tab-problems"]');
        if (problemsTab instanceof HTMLButtonElement) problemsTab.click();
        while (!document.querySelector('[data-testid="problems-container"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const hasProblemsPanel = Boolean(document.querySelector('[data-testid="problems-container"]'));

        const terminalTab = document.querySelector('[data-testid="panel-tab-terminal"]');
        if (terminalTab instanceof HTMLButtonElement) terminalTab.click();
        const termDeadline = Date.now() + 8000;
        while (
          (document.querySelector('[data-testid="terminal-container"] .xterm-rows')?.textContent?.trim().length ?? 0) === 0 &&
          Date.now() < termDeadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }

        const xtermInput = document.querySelector('[data-testid="terminal-container"] .xterm-helper-textarea');
        if (xtermInput instanceof HTMLElement) xtermInput.focus();

        const ping = await window.picodeBridge.ping({ message: "slice1.3", sentAt: Date.now() });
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
          hasBottomPanel,
          hasTerminalXterm,
          hasProblemsPanel,
        };
      })()
    `);

    win.webContents.focus();
    for (const ch of "12345+54321\n") {
      if (ch === "\n") {
        win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
        win.webContents.sendInputEvent({ type: "char", keyCode: "Enter" });
        win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
      } else {
        win.webContents.sendInputEvent({ type: "char", keyCode: ch });
      }
    }

    const terminalOutputVerified = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          const rows = document.querySelector('[data-testid="terminal-container"] .xterm-rows');
          const text = rows?.textContent ?? "";
          if (text.includes("66666")) {
            return true;
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        return false;
      })()
    `);

    const settingsSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 8000;
        const setInput = (selector, value) => {
          const el = document.querySelector(selector);
          if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement)) return false;
          const proto =
            el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          setter?.call(el, value);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        };

        document.querySelector('[data-testid="open-settings-btn"]')?.click();
        while (!document.querySelector('[data-testid="settings-modal"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const openedSettings = Boolean(document.querySelector('[data-testid="settings-modal"]'));

        document.querySelector('[data-testid="provider-item-openai"]')?.click();
        await new Promise((r) => setTimeout(r, 50));

        setInput('[data-testid="provider-apikey-input"]', "sk-smoke-key-9876");
        setInput('[data-testid="provider-baseurl-input"]', ${JSON.stringify(mockBaseUrl)});
        setInput('[data-testid="provider-api-select"]', "openai-completions");
        document.querySelector('[data-testid="provider-save-btn"]')?.click();

        while (
          !document.querySelector('[data-testid="provider-masked-key"]')?.textContent?.includes("sk-***9876") &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const maskedKeyShown =
          document.querySelector('[data-testid="provider-masked-key"]')?.textContent?.includes("sk-***9876") ??
          false;
        const noRawKeyInDom = !document.body.innerHTML.includes("sk-smoke-key-9876");

        document.querySelector('[data-testid="provider-test-btn"]')?.click();
        while (!document.querySelector('[data-testid="provider-test-result"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const testConnectionOk =
          document.querySelector('[data-testid="provider-test-result"]')?.textContent?.includes("OK") ??
          false;

        document.querySelector('[data-testid="settings-tab-appearance"]')?.click();
        await new Promise((r) => setTimeout(r, 50));
        document.querySelector('[data-testid="theme-light-btn"]')?.click();
        while (document.documentElement.dataset.theme !== "light" && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const switchedToLight = document.documentElement.dataset.theme === "light";

        document.querySelector('[data-testid="locale-zh-btn"]')?.click();
        while (!document.body.innerText.includes("设置与凭证中心") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const switchedToZh = document.body.innerText.includes("设置与凭证中心");

        document.querySelector('[data-testid="theme-dark-btn"]')?.click();
        document.querySelector('[data-testid="locale-en-btn"]')?.click();
        while (
          (document.documentElement.dataset.theme !== "dark" ||
            !document.body.innerText.includes("Settings & Credentials")) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }

        document.querySelector('[data-testid="settings-close-btn"]')?.click();
        return {
          openedSettings,
          maskedKeyShown,
          noRawKeyInDom,
          testConnectionOk,
          switchedToLight,
          switchedToZh,
        };
      })()
    `);

    // Verify encrypted credential restores cleanly across a fresh DesktopCredentialsStore instance
    const reloadedStore = await DesktopCredentialsStore.create({
      agentDir: smokeAgentDir,
      cwd: smokeWorkspace,
    });
    const reloadedState = await reloadedStore.getState();
    const restoredOpenAiMask =
      reloadedState.providers.find((p) => p.id === "openai")?.maskedKey === "sk-***9876";

    const diskContent = readFileSync(join(smokeWorkspace, "hello.ts"), "utf8");
    const diskSaved = diskContent.includes("// edited");
    const menuBarHidden = !win.isMenuBarVisible();
    console.log(
      "ELECTRON_SMOKE_OK",
      JSON.stringify({
        ...smokeResult,
        onboardingVerified,
        settingsSmoke,
        restoredOpenAiMask,
        focusInfo,
        diskSaved,
        menuBarHidden,
        terminalOutputVerified,
        consoleErrors,
      }),
    );
    const ok =
      smokeResult.hasMonaco &&
      smokeResult.hasTitleBar &&
      smokeResult.hasStatusBar &&
      smokeResult.hasBottomPanel &&
      smokeResult.hasTerminalXterm &&
      smokeResult.hasProblemsPanel &&
      terminalOutputVerified &&
      onboardingVerified.sawOnboarding &&
      onboardingVerified.dismissedOnboarding &&
      settingsSmoke.openedSettings &&
      settingsSmoke.maskedKeyShown &&
      settingsSmoke.noRawKeyInDom &&
      settingsSmoke.testConnectionOk &&
      settingsSmoke.switchedToLight &&
      settingsSmoke.switchedToZh &&
      restoredOpenAiMask &&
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
    await new Promise<void>((resolve) =>
      mockServer ? mockServer.close(() => resolve()) : resolve(),
    );
    ptyManager.disposeAll();
    await fsService.dispose();
    try {
      rmSync(smokeWorkspace, { recursive: true, force: true });
    } catch {
      // ignore temp workspace cleanup locks on exit
    }
    app.exit(ok ? 0 : 1);
  } catch (error) {
    console.error("ELECTRON_SMOKE_FAILED", error);
    await new Promise<void>((resolve) =>
      mockServer ? mockServer.close(() => resolve()) : resolve(),
    );
    ptyManager.disposeAll();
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

  let smokeWorkspace: string | undefined;
  let smokeAgentDir: string | undefined;
  if (isSmokeMode) {
    smokeWorkspace = mkdtempSync(join(tmpdir(), "picode-electron-smoke-"));
    smokeAgentDir = join(tmpdir(), "picode-smoke-userdata", "pi-agent");
    rmSync(smokeAgentDir, { recursive: true, force: true });
    writeFileSync(join(smokeWorkspace, "hello.ts"), "export const smoke = true;\n", "utf8");
    writeFileSync(join(smokeWorkspace, "notes.md"), "# Smoke Notes\n", "utf8");
    await fsService.setWorkspaceRoot(smokeWorkspace);
    await fsService.waitForWatcherReady();
  }

  const initialTheme = DesktopCredentialsStore.readThemeHint(smokeAgentDir);
  const credentialsStorePromise = DesktopCredentialsStore.create({
    agentDir: smokeAgentDir,
    cwd: smokeWorkspace,
  });

  registerIpcHandlers(fsService, ptyManager, credentialsStorePromise, { liveProbe: isSmokeMode });

  const [{ win, consoleErrors }] = await Promise.all([
    createMainWindow(initialTheme),
    credentialsStorePromise,
  ]);

  if (isSmokeMode && smokeWorkspace && smokeAgentDir) {
    await runSmokeVerification(win, consoleErrors, smokeWorkspace, smokeAgentDir);
  }
});

app.on("before-quit", () => {
  ptyManager.disposeAll();
  void fsService.dispose();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
