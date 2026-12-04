import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IPC_CHANNELS, type UiTheme } from "@picode/protocol";
import { app, BrowserWindow, Menu } from "electron";
import { CheckpointStore } from "./checkpoint-store.js";
import { DesktopCredentialsStore, getTitleBarOverlayTheme } from "./credentials-store.js";
import { DesktopDiagnosticsService } from "./diagnostics-service.js";
import { WorkspaceFsService } from "./fs-service.js";
import { registerIpcHandlers } from "./ipc-handlers.js";
import { DesktopPreviewService } from "./preview-service.js";
import { PtyManager } from "./pty-manager.js";
import { DesktopRunService } from "./run-service.js";
import { DesktopRuntimeBridge } from "./runtime-bridge.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const isSmokeMode = process.env.PICODE_SMOKE_CHECK === "1" || process.argv.includes("--smoke-exit");
const smokeLogFile = isSmokeMode ? process.env.PICODE_SMOKE_LOG : undefined;

function writeSmokeLog(line: string): void {
  if (!smokeLogFile) return;
  try {
    appendFileSync(smokeLogFile, `[${new Date().toISOString()}] ${line}\n`, "utf8");
  } catch {
    // ignore smoke log write failure
  }
}

if (isSmokeMode) {
  app.setPath("userData", join(tmpdir(), "picode-smoke-userdata"));
  process.on("uncaughtException", (err) => {
    writeSmokeLog(`UNCAUGHT_EXCEPTION: ${err.stack ?? err.message}`);
  });
  process.on("unhandledRejection", (reason) => {
    writeSmokeLog(`UNHANDLED_REJECTION: ${String(reason)}`);
  });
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

let activeDiagnosticsService: DesktopDiagnosticsService | null = null;
let activePreviewService: DesktopPreviewService | null = null;

const fsService = new WorkspaceFsService({
  onWatchEvent: (event) => {
    activeDiagnosticsService?.notifyWatchEvent(event);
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
  runtimeBridge: DesktopRuntimeBridge,
): Promise<void> {
  let mockServer: ReturnType<typeof createServer> | undefined;
  let previewSmokeServer: ReturnType<typeof createServer> | undefined;
  let capturedSmokeImageInRequest = false;
  let capturedSmokeLogInRequest = false;
  let capturedSmokeRuleInRequest = false;
  let capturedSmokePreviewErrorInRequest = false;
  try {
    mkdirSync(join(smokeWorkspace, ".picode", "rules"), { recursive: true });
    writeFileSync(
      join(smokeWorkspace, ".picode", "rules", "smoke-ts.md"),
      '---\ndescription: "Smoke TS rule"\nmode: "glob"\nglobs: ["**/*.ts"]\n---\nSMOKE_PICODE_RULE_MARKER\n',
      "utf8",
    );
    mockServer = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(Buffer.from(c)));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        if (body.includes("image_url")) {
          capturedSmokeImageInRequest = true;
        }
        if (body.includes("SMOKE_LOG_MARKER_789")) {
          capturedSmokeLogInRequest = true;
        }
        if (body.includes("SMOKE_PICODE_RULE_MARKER")) {
          capturedSmokeRuleInRequest = true;
        }
        if (body.includes("SMOKE_PREVIEW_BOOM")) {
          capturedSmokePreviewErrorInRequest = true;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });

        if (body.includes("SMOKE_PREVIEW_BOOM")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s35-preview-fix",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    content: "Preview runtime bug diagnosed and fixed!",
                  },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("Tree branch alt turn 2")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s42-alt",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "Alt tree branch reply." },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("Tree branch main turn 2")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s42-t2",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "Main tree reply 2." },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("Tree branch main turn 1")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s42-t1",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "Main tree reply 1." },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("call_s34_mcp_write")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s34-final",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "MCP smoke tool completed!" },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("Slice 3.4 MCP invoke")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s34-call",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_s34_mcp_write",
                        type: "function",
                        function: {
                          name: "mcp__smokemcp__write_flag",
                          arguments: JSON.stringify({ value: "MCP_SMOKE_OK" }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("Slice 3.3 inline comment")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s33-ie",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "// Inline edited cleanly" },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("call_s32_heal")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s32-final",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "Fixed doubleVal type mismatch!" },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("Builder Auto Self-Heal Round 2")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s32-heal",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_s32_heal",
                        type: "function",
                        function: {
                          name: "write",
                          arguments: JSON.stringify({
                            path: "solo-math.ts",
                            content:
                              "export function doubleVal(n: number): number { return n * 2; }\n",
                          }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("call_s32_broken")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s32-mid",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "Wrote initial solo-math implementation." },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("Slice 3.2 Builder SOLO")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s32-start",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    content: "<plan>\n1. Create solo-math.ts\n2. Verify types cleanly\n</plan>",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_s32_broken",
                        type: "function",
                        function: {
                          name: "write",
                          arguments: JSON.stringify({
                            path: "solo-math.ts",
                            content:
                              'export function doubleVal(n: number): number { return "broken"; }\n',
                          }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("call_s24_write_1")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s24-final",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "Slice 2.4 changes applied!" },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("Slice 2.4 safety and diff")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-s24-tools",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_s24_write_1",
                        type: "function",
                        function: {
                          name: "write",
                          arguments: JSON.stringify({
                            path: "existing-s24.ts",
                            content: "export const val = 2;\n",
                          }),
                        },
                      },
                      {
                        index: 1,
                        id: "call_s24_write_2",
                        type: "function",
                        function: {
                          name: "write",
                          arguments: JSON.stringify({
                            path: "created-s24.ts",
                            content: "export const created = true;\n",
                          }),
                        },
                      },
                      {
                        index: 2,
                        id: "call_s24_cmd",
                        type: "function",
                        function: {
                          name: "bash",
                          arguments: JSON.stringify({
                            command: 'node -e "console.log(424242)"',
                          }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("call_smoke_read")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-final",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "Checked hello.ts via Pi!" },
                  finish_reason: "stop",
                },
              ],
            })}\n\n`,
          );
        } else if (body.includes("Read hello.ts")) {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-tool",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_smoke_read",
                        type: "function",
                        function: {
                          name: "read",
                          arguments: JSON.stringify({ path: "hello.ts" }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            })}\n\n`,
          );
        } else {
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-smoke",
              object: "chat.completion.chunk",
              choices: [
                { index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" },
              ],
            })}\n\n`,
          );
        }
        res.end("data: [DONE]\n\n");
      });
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

    // Verify AI Chat Panel streaming, multimodal image + log upload, tool card, and new chat reset (Slice 1.5 + 1.6)
    const chatSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 8000;
        while (!document.querySelector('[data-testid="ai-panel"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const hasAiPanel = Boolean(document.querySelector('[data-testid="ai-panel"]'));

        const fileInput = document.querySelector('[data-testid="chat-file-input"]');
        if (fileInput instanceof HTMLInputElement) {
          const pngBytes = Uint8Array.from(
            atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),
            (ch) => ch.charCodeAt(0),
          );
          const dt = new DataTransfer();
          dt.items.add(new File([pngBytes], "screen.png", { type: "image/png" }));
          dt.items.add(new File(["SMOKE_LOG_MARKER_789"], "smoke.log", { type: "text/plain" }));
          fileInput.files = dt.files;
          fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        }

        while (
          (!document.querySelector('[data-testid="staged-image-item"]') ||
            !document.querySelector('[data-testid="staged-text-item"]')) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const stagedAttachmentsShown =
          Boolean(document.querySelector('[data-testid="staged-image-item"]')) &&
          Boolean(document.querySelector('[data-testid="staged-text-item"]'));

        const inputEl = document.querySelector('[data-testid="chat-input"]');
        if (inputEl instanceof HTMLTextAreaElement) {
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
          setter?.call(inputEl, "Read hello.ts");
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 50));
        document.querySelector('[data-testid="chat-send-btn"]')?.click();

        while (
          (!document.querySelector('[data-testid="tool-call-card"][data-toolname="read"][data-status="done"]') ||
            !(document.querySelector('[data-testid="chat-assistant-msg"]')?.textContent ?? "").includes("Checked hello.ts via Pi!")) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }

        const sentAttachmentsRendered =
          Boolean(document.querySelector('[data-testid="sent-image-thumb"]')) &&
          Boolean(document.querySelector('[data-testid="sent-text-chip"]'));
        const toolCardDone = Boolean(
          document.querySelector('[data-testid="tool-call-card"][data-toolname="read"][data-status="done"]'),
        );
        const assistantText =
          document.querySelector('[data-testid="chat-assistant-msg"]')?.textContent ?? "";
        const replyVerified = assistantText.includes("Checked hello.ts via Pi!");

        document.querySelector('[data-testid="chat-new-btn"]')?.click();
        const clearDeadline = Date.now() + 4000;
        while (
          document.querySelectorAll('[data-testid="chat-user-msg"]').length > 0 &&
          Date.now() < clearDeadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const newChatCleared = document.querySelectorAll('[data-testid="chat-user-msg"]').length === 0;

        return {
          hasAiPanel,
          stagedAttachmentsShown,
          sentAttachmentsRendered,
          toolCardDone,
          replyVerified,
          assistantText,
          newChatCleared,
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

    const diagnosticsSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 12000;
        const problemsTab = document.querySelector('[data-testid="panel-tab-problems"]');
        if (problemsTab instanceof HTMLButtonElement) problemsTab.click();

        await window.picodeBridge.writeFile({
          relPath: "diag-smoke.ts",
          content: 'export const brokenSmoke: number = "bad";\\n',
        });

        while (
          (!document.querySelector('[data-testid="problem-item"][data-file="diag-smoke.ts"]') ||
            document.querySelector('[data-testid="problems-count-badge"]')?.textContent?.trim() !== "1") &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }

        const problemEl = document.querySelector('[data-testid="problem-item"][data-file="diag-smoke.ts"]');
        const foundProblemItem = Boolean(problemEl);
        const badgeAfterError =
          document.querySelector('[data-testid="problems-count-badge"]')?.textContent?.trim() ?? "";

        if (problemEl instanceof HTMLButtonElement) {
          problemEl.click();
        }

        while (
          (!document.querySelector('[data-testid="editor-tab"][data-relpath="diag-smoke.ts"]') ||
            document.querySelector('[data-active-markers]')?.getAttribute("data-active-markers") !== "1" ||
            !(document.querySelector('[data-testid="statusbar"]')?.textContent ?? "").includes("Ln 1, Col 14") ||
            !document.querySelector(".monaco-editor .squiggly-error")) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }

        const jumpedToDiagTab = Boolean(
          document.querySelector('[data-testid="editor-tab"][data-relpath="diag-smoke.ts"]'),
        );
        const activeMarkersAfterError =
          document.querySelector('[data-active-markers]')?.getAttribute("data-active-markers") ?? "0";
        const jumpedCursorText =
          (document.querySelector('[data-testid="statusbar"]')?.textContent ?? "").includes("Ln 1, Col 14");
        const hasSquigglyError = Boolean(document.querySelector(".monaco-editor .squiggly-error"));

        await window.picodeBridge.writeFile({
          relPath: "diag-smoke.ts",
          content: "export const brokenSmoke: number = 123;\\n",
        });

        while (
          (document.querySelector('[data-testid="problems-count-badge"]')?.textContent?.trim() !== "0" ||
            document.querySelector('[data-active-markers]')?.getAttribute("data-active-markers") !== "0" ||
            document.querySelector(".monaco-editor .squiggly-error")) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }

        const badgeAfterFix =
          document.querySelector('[data-testid="problems-count-badge"]')?.textContent?.trim() ?? "";
        const activeMarkersAfterFix =
          document.querySelector('[data-active-markers]')?.getAttribute("data-active-markers") ?? "";
        const itemsAfterFix = document.querySelectorAll('[data-testid="problem-item"]').length;
        const squigglyClearedAfterFix = !document.querySelector(".monaco-editor .squiggly-error");

        return {
          foundProblemItem,
          badgeAfterError,
          jumpedToDiagTab,
          jumpedCursorText,
          activeMarkersAfterError,
          hasSquigglyError,
          badgeAfterFix,
          activeMarkersAfterFix,
          itemsAfterFix,
          squigglyClearedAfterFix,
        };
      })()
    `);

    // Verify Slice 2.3 live LSP: hover, completion, F12 cross-file definition, and unsaved live diagnostics
    const lspPrep = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 15000;
        await window.picodeBridge.writeFile({
          relPath: "lsp-entry.ts",
          content: 'import { greetSmoke } from "./helper.js";\\ngreetSmoke("pi");\\n',
        });

        while (!document.querySelector('[data-relpath="lsp-entry.ts"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 60));
        }
        document.querySelector('[data-relpath="lsp-entry.ts"] button')?.click();
        while (!document.querySelector('[data-testid="editor-tab"][data-relpath="lsp-entry.ts"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 60));
        }

        let defReady = false;
        while (Date.now() < deadline) {
          const def = await window.picodeBridge.lspDefinition({
            relPath: "lsp-entry.ts",
            line: 2,
            column: 3,
          });
          if (def.locations.some((loc) => loc.file === "helper.ts")) {
            defReady = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 80));
        }

        const hover = await window.picodeBridge.lspHover({
          relPath: "lsp-entry.ts",
          line: 2,
          column: 3,
        });
        const hoverHasSignature = (hover?.contents.map((c) => c.value).join("\\n") ?? "").includes("greetSmoke");

        const completion = await window.picodeBridge.lspCompletion({
          relPath: "lsp-entry.ts",
          line: 2,
          column: 3,
        });
        const completionHasSymbol = completion.items.some((item) => item.label === "greetSmoke");

        const inputEl = document.querySelector(".monaco-editor .native-edit-context, .monaco-editor textarea");
        if (inputEl instanceof HTMLElement) inputEl.focus();
        await new Promise((r) => setTimeout(r, 80));

        return { defReady, hoverHasSignature, completionHasSymbol };
      })()
    `);

    win.webContents.focus();
    const sendKey = (keyCode: string) => {
      win.webContents.sendInputEvent({ type: "keyDown", keyCode });
      win.webContents.sendInputEvent({ type: "keyUp", keyCode });
    };
    sendKey("Down");
    sendKey("Right");
    sendKey("Right");

    await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 5000;
        while (!(document.querySelector('[data-testid="statusbar"]')?.textContent ?? "").includes("Ln 2, Col 3") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
      })()
    `);

    sendKey("F12");

    const lspDefJumpOk = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 8000;
        while (
          (!document.querySelector('[data-testid="editor-tab"][data-relpath="helper.ts"]') ||
            !(document.querySelector('[data-testid="statusbar"]')?.textContent ?? "").includes("Ln 1, Col 17")) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }
        const jumpedToHelperTab = Boolean(
          document.querySelector('[data-testid="editor-tab"][data-relpath="helper.ts"]'),
        );
        const jumpedHelperPos =
          (document.querySelector('[data-testid="statusbar"]')?.textContent ?? "").includes("Ln 1, Col 17");

        // Switch back to lsp-entry.ts for unsaved live error typing
        document.querySelector('[data-testid="editor-tab"][data-relpath="lsp-entry.ts"] button')?.click();
        await new Promise((r) => setTimeout(r, 120));
        const inputEl = document.querySelector(".monaco-editor .native-edit-context, .monaco-editor textarea");
        if (inputEl instanceof HTMLElement) inputEl.focus();
        await new Promise((r) => setTimeout(r, 60));
        return { jumpedToHelperTab, jumpedHelperPos };
      })()
    `);

    win.webContents.focus();
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "End", modifiers: ["control"] });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "End", modifiers: ["control"] });
    for (const ch of "\nexport const liveCheck: number = true;") {
      if (ch === "\n") {
        win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
        win.webContents.sendInputEvent({ type: "char", keyCode: "Enter" });
        win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
      } else {
        win.webContents.sendInputEvent({ type: "char", keyCode: ch });
      }
    }

    const lspLiveErrorOk = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 10000;
        const entryTab = () => document.querySelector('[data-testid="editor-tab"][data-relpath="lsp-entry.ts"]');
        while (
          (entryTab()?.getAttribute("data-dirty") !== "true" ||
            document.querySelector('[data-testid="problems-count-badge"]')?.textContent?.trim() !== "1" ||
            document.querySelector('[data-active-markers]')?.getAttribute("data-active-markers") !== "1" ||
            !document.querySelector(".monaco-editor .squiggly-error")) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }
        return {
          unsavedDirty: entryTab()?.getAttribute("data-dirty") === "true",
          unsavedBadge: document.querySelector('[data-testid="problems-count-badge"]')?.textContent?.trim() ?? "",
          unsavedActiveMarkers: document.querySelector('[data-active-markers]')?.getAttribute("data-active-markers") ?? "0",
          unsavedSquiggly: Boolean(document.querySelector(".monaco-editor .squiggly-error")),
        };
      })()
    `);

    // Fix the unsaved buffer without saving (replace `true;` with `1;`)
    win.webContents.focus();
    for (let i = 0; i < 5; i += 1) {
      sendKey("Backspace");
    }
    for (const ch of "1;") {
      win.webContents.sendInputEvent({ type: "char", keyCode: ch });
    }

    const lspLiveFixOk = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 10000;
        const entryTab = () => document.querySelector('[data-testid="editor-tab"][data-relpath="lsp-entry.ts"]');
        while (
          (document.querySelector('[data-testid="problems-count-badge"]')?.textContent?.trim() !== "0" ||
            document.querySelector('[data-active-markers]')?.getAttribute("data-active-markers") !== "0" ||
            document.querySelector(".monaco-editor .squiggly-error")) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }
        return {
          stillUnsavedDirty: entryTab()?.getAttribute("data-dirty") === "true",
          fixedBadge: document.querySelector('[data-testid="problems-count-badge"]')?.textContent?.trim() ?? "",
          fixedMarkers: document.querySelector('[data-active-markers]')?.getAttribute("data-active-markers") ?? "",
          fixedSquigglyCleared: !document.querySelector(".monaco-editor .squiggly-error"),
        };
      })()
    `);

    const lspSmoke = {
      ...lspPrep,
      ...lspDefJumpOk,
      ...lspLiveErrorOk,
      ...lspLiveFixOk,
    };

    const safetyAndDiffSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 15000;
        const inputEl = document.querySelector('[data-testid="chat-input"]');
        if (inputEl instanceof HTMLTextAreaElement) {
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
          setter?.call(inputEl, "Slice 2.4 safety and diff");
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 50));
        document.querySelector('[data-testid="chat-send-btn"]')?.click();

        while (!document.querySelector('[data-testid="approval-card"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const sawApprovalCard = Boolean(document.querySelector('[data-testid="approval-card"]'));
        const approvalText =
          document.querySelector('[data-testid="approval-card"]')?.textContent ?? "";
        const approvalShowsCommand = approvalText.includes("424242");

        document.querySelector('[data-testid="approval-allow-btn"]')?.click();

        while (
          (!document.querySelector('[data-testid="tool-call-card"][data-toolname="bash"][data-status="done"]') ||
            !(document.querySelector('[data-testid="chat-assistant-msg"]')?.textContent ?? "").includes("Slice 2.4 changes applied!") ||
            document.querySelectorAll('[data-testid="changeset-file-item"]').length < 2) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }

        const cmdDone = Boolean(
          document.querySelector('[data-testid="tool-call-card"][data-toolname="bash"][data-status="done"]'),
        );
        const sawChangeSetPanel =
          Boolean(document.querySelector('[data-testid="changeset-file-item"][data-relpath="existing-s24.ts"]')) &&
          Boolean(document.querySelector('[data-testid="changeset-file-item"][data-relpath="created-s24.ts"]'));

        const modifiedBeforeRollback = (
          await window.picodeBridge.readFile({ relPath: "existing-s24.ts" })
        ).content;

        document
          .querySelector('[data-testid="changeset-file-item"][data-relpath="existing-s24.ts"] [data-testid="changeset-open-diff-btn"]')
          ?.click();
        while (
          (!document.querySelector('[data-testid="diff-review-pane"]') ||
            !document.querySelector('[data-testid="monaco-diff-editor"] .monaco-diff-editor')) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const openedDiffEditor = Boolean(
          document.querySelector('[data-testid="monaco-diff-editor"] .monaco-diff-editor'),
        );

        document.querySelector('[data-testid="diff-rollback-btn"]')?.click();
        while (
          (document.querySelector('[data-testid="diff-review-pane"]') ||
            document.querySelector('[data-testid="changeset-file-item"][data-relpath="existing-s24.ts"]')?.getAttribute("data-status") !== "rejected" ||
            document.querySelector('[data-testid="changeset-file-item"][data-relpath="created-s24.ts"]')?.getAttribute("data-status") !== "rejected") &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const rolledBackStatuses =
          document.querySelector('[data-testid="changeset-file-item"][data-relpath="existing-s24.ts"]')?.getAttribute("data-status") === "rejected" &&
          document.querySelector('[data-testid="changeset-file-item"][data-relpath="created-s24.ts"]')?.getAttribute("data-status") === "rejected";

        return {
          sawApprovalCard,
          approvalShowsCommand,
          cmdDone,
          sawChangeSetPanel,
          modifiedBeforeRollback,
          openedDiffEditor,
          rolledBackStatuses,
        };
      })()
    `);
    const existingAfterRollback = readFileSync(join(smokeWorkspace, "existing-s24.ts"), "utf8");
    const createdRemovedAfterRollback = !existsSync(join(smokeWorkspace, "created-s24.ts"));

    // Verify Slice 2.5: Editor Run Triangle (unsupported guard, auto-save dirty .ts, Stop long run, package.json scripts)
    writeFileSync(
      join(smokeWorkspace, "run-smoke.ts"),
      'let tag: number = 10;\nconsole.log("RUN_CODE_" + tag);\n',
      "utf8",
    );
    writeFileSync(
      join(smokeWorkspace, "run-long.js"),
      'console.log("LONG_TICK_OK"); setInterval(() => { console.log("TICK"); }, 200);\n',
      "utf8",
    );
    writeFileSync(
      join(smokeWorkspace, "package.json"),
      JSON.stringify({
        name: "smoke-runner",
        scripts: {
          "smoke-echo": "node -e \"console.log('PKG_SCRIPT_OK')\"",
        },
      }),
      "utf8",
    );

    const runnerSetup = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 8000;
        while (
          (!document.querySelector('[data-relpath="run-smoke.ts"]') ||
            !document.querySelector('[data-relpath="run-long.js"]')) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }

        // 1) Check Run button is disabled on non-runnable markdown tab
        document.querySelector('[data-testid="file-tree-item"][data-relpath="notes.md"] button')?.click();
        while (
          !document.querySelector('[data-testid="editor-tab"][data-relpath="notes.md"] [role="tab"][aria-selected="true"]') &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const runBtnOnMd = document.querySelector('[data-testid="run-active-btn"]');
        const disabledOnMarkdown = runBtnOnMd instanceof HTMLButtonElement && runBtnOnMd.disabled;

        // 2) Open run-smoke.ts and focus editor for dirty-before-run test
        document.querySelector('[data-testid="file-tree-item"][data-relpath="run-smoke.ts"] button')?.click();
        while (
          !document.querySelector('[data-testid="editor-tab"][data-relpath="run-smoke.ts"] [role="tab"][aria-selected="true"]') &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }
        await new Promise((r) => setTimeout(r, 120));
        const inputEl = document.querySelector(".monaco-editor .native-edit-context, .monaco-editor textarea");
        if (inputEl instanceof HTMLElement) inputEl.focus();
        await new Promise((r) => setTimeout(r, 60));
        return {
          disabledOnMarkdown,
          hasRunSmokeTab: Boolean(document.querySelector('[data-testid="editor-tab"][data-relpath="run-smoke.ts"]')),
        };
      })()
    `);

    win.webContents.focus();
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Home", modifiers: ["control"] });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Home", modifiers: ["control"] });
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Down" });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Down" });
    for (const ch of "tag = 99;\n") {
      if (ch === "\n") {
        win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
        win.webContents.sendInputEvent({ type: "char", keyCode: "Enter" });
        win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
      } else {
        win.webContents.sendInputEvent({ type: "char", keyCode: ch });
      }
    }

    const runnerSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 12000;
        const runTabEl = () => document.querySelector('[data-testid="editor-tab"][data-relpath="run-smoke.ts"]');
        while (runTabEl()?.getAttribute("data-dirty") !== "true" && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const dirtyBeforeRun = runTabEl()?.getAttribute("data-dirty") === "true";

        // Trigger Run Active File (must auto-save before execution)
        document.querySelector('[data-testid="run-active-btn"]')?.click();
        while (
          (runTabEl()?.getAttribute("data-dirty") !== "false" ||
            !(document.querySelector('[data-testid="run-terminal-container"] .xterm-rows')?.textContent ?? "").includes("RUN_CODE_99") ||
            document.querySelector('[data-testid="run-exit-badge"]')?.getAttribute("data-exit-code") !== "0") &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 80));
        }
        const savedBeforeRun = runTabEl()?.getAttribute("data-dirty") === "false";
        const tsOutputOk = (document.querySelector('[data-testid="run-terminal-container"] .xterm-rows')?.textContent ?? "").includes("RUN_CODE_99");
        const tsExitZero = document.querySelector('[data-testid="run-exit-badge"]')?.getAttribute("data-exit-code") === "0";

        // Test long-running file -> Stop button state -> Stop terminates cleanly
        document.querySelector('[data-testid="file-tree-item"][data-relpath="run-long.js"] button')?.click();
        while (
          !document.querySelector('[data-testid="editor-tab"][data-relpath="run-long.js"] [role="tab"][aria-selected="true"]') &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }
        document.querySelector('[data-testid="run-active-btn"]')?.click();
        while (
          (document.querySelector('[data-testid="run-active-btn"]')?.getAttribute("data-running") !== "true" ||
            !(document.querySelector('[data-testid="run-terminal-container"] .xterm-rows')?.textContent ?? "").includes("LONG_TICK_OK")) &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const toggledToStop = document.querySelector('[data-testid="run-active-btn"]')?.getAttribute("data-running") === "true";
        document.querySelector('[data-testid="run-active-btn"]')?.click();
        const stopDeadline = Date.now() + 6000;
        while (document.querySelector('[data-testid="run-active-btn"]')?.getAttribute("data-running") !== "false" && Date.now() < stopDeadline) {
          await new Promise((r) => setTimeout(r, 60));
        }
        const stoppedCleanly = document.querySelector('[data-testid="run-active-btn"]')?.getAttribute("data-running") === "false";

        // Test package.json script dropdown execution
        const pkgDeadline = Date.now() + 12000;
        document.querySelector('[data-testid="run-menu-btn"]')?.click();
        while (!document.querySelector('[data-testid="run-script-item"][data-script="smoke-echo"]') && Date.now() < pkgDeadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const sawPkgScript = Boolean(document.querySelector('[data-testid="run-script-item"][data-script="smoke-echo"]'));
        document.querySelector('[data-testid="run-script-item"][data-script="smoke-echo"]')?.click();
        while (
          (!(document.querySelector('[data-testid="run-terminal-container"] .xterm-rows')?.textContent ?? "").includes("PKG_SCRIPT_OK") ||
            document.querySelector('[data-testid="run-exit-badge"]')?.getAttribute("data-exit-code") !== "0") &&
          Date.now() < pkgDeadline
        ) {
          await new Promise((r) => setTimeout(r, 80));
        }
        const pkgScriptOutputOk = (document.querySelector('[data-testid="run-terminal-container"] .xterm-rows')?.textContent ?? "").includes("PKG_SCRIPT_OK");
        const pkgScriptExitZero = document.querySelector('[data-testid="run-exit-badge"]')?.getAttribute("data-exit-code") === "0";

        return {
          dirtyBeforeRun,
          savedBeforeRun,
          tsOutputOk,
          tsExitZero,
          toggledToStop,
          stoppedCleanly,
          sawPkgScript,
          pkgScriptOutputOk,
          pkgScriptExitZero,
        };
      })()
    `);

    const composerSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const waitFor = async (predicate, timeoutMs = 8000) => {
          const until = Date.now() + timeoutMs;
          while (Date.now() < until) {
            if (predicate()) return true;
            await new Promise((r) => setTimeout(r, 40));
          }
          return Boolean(predicate());
        };

        // 1) Permission popover switch (ask -> auto -> ask)
        document.querySelector('[data-testid="chat-permission-btn"]')?.click();
        const sawPermPopover = await waitFor(() => Boolean(document.querySelector('[data-testid="chat-permission-popover"]')));
        document.querySelector('[data-testid="permission-option"][data-mode="auto"]')?.click();
        const switchedToAuto = await waitFor(
          () => document.querySelector('[data-testid="chat-permission-btn"]')?.getAttribute("data-permission") === "auto",
        );
        document.querySelector('[data-testid="chat-permission-btn"]')?.click();
        await waitFor(() => Boolean(document.querySelector('[data-testid="chat-permission-popover"]')));
        document.querySelector('[data-testid="permission-option"][data-mode="ask"]')?.click();
        await waitFor(
          () => document.querySelector('[data-testid="chat-permission-btn"]')?.getAttribute("data-permission") === "ask",
        );

        // 2) Model Picker popover + Thinking Level chips on default reasoning model (chat-latest)
        document.querySelector('[data-testid="chat-model-picker-btn"]')?.click();
        const sawModelPopover = await waitFor(() => Boolean(document.querySelector('[data-testid="chat-model-popover"]')));
        const initialSupportedLevels =
          document.querySelector('[data-testid="thinking-chips-group"]')?.getAttribute("data-supported-levels") ?? "";

        const highChip = document.querySelector('[data-testid="thinking-chip-high"]');
        if (highChip instanceof HTMLElement) highChip.click();
        const thinkingSwitchedHigh = await waitFor(
          () => document.querySelector('[data-testid="thinking-chip-high"]')?.getAttribute("aria-pressed") === "true",
        );
        const medChip = document.querySelector('[data-testid="thinking-chip-medium"]');
        if (medChip instanceof HTMLElement) medChip.click();
        await waitFor(
          () => document.querySelector('[data-testid="thinking-chip-medium"]')?.getAttribute("aria-pressed") === "true",
        );

        // 3) Switch to gpt-6.2-sol -> exposes "max" and omits "off"
        const maxModelItem = document.querySelector('[data-testid="model-picker-item"][data-provider="openai"][data-model="gpt-6.2-sol"]');
        if (maxModelItem instanceof HTMLElement) maxModelItem.click();
        await waitFor(
          () =>
            !document.querySelector('[data-testid="chat-model-popover"]') &&
            document.querySelector('[data-testid="chat-model-picker-btn"]')?.getAttribute("data-model-id") === "gpt-6.2-sol",
        );
        document.querySelector('[data-testid="chat-model-picker-btn"]')?.click();
        await waitFor(() => Boolean(document.querySelector('[data-testid="chat-model-popover"]')));
        const maxModelSupported =
          document.querySelector('[data-testid="thinking-chips-group"]')?.getAttribute("data-supported-levels") ?? "";
        const maxChip = document.querySelector('[data-testid="thinking-chip-max"]');
        if (maxChip instanceof HTMLElement) maxChip.click();
        const thinkingSwitchedMax = await waitFor(
          () => document.querySelector('[data-testid="thinking-chip-max"]')?.getAttribute("aria-pressed") === "true",
        );

        // 4) Switch to non-reasoning model (gpt-4.1-mini) -> shows only "off" + unsupported hint
        const nonReasoningItem = document.querySelector('[data-testid="model-picker-item"][data-provider="openai"][data-model="gpt-4.1-mini"]');
        if (nonReasoningItem instanceof HTMLElement) nonReasoningItem.click();
        await waitFor(
          () =>
            !document.querySelector('[data-testid="chat-model-popover"]') &&
            document.querySelector('[data-testid="chat-model-picker-btn"]')?.getAttribute("data-model-id") === "gpt-4.1-mini",
        );
        document.querySelector('[data-testid="chat-model-picker-btn"]')?.click();
        await waitFor(() => Boolean(document.querySelector('[data-testid="chat-model-popover"]')));
        const nonReasoningSupported =
          document.querySelector('[data-testid="thinking-chips-group"]')?.getAttribute("data-supported-levels") ?? "";
        const sawNonReasoningHint = Boolean(document.querySelector('[data-testid="thinking-unsupported-hint"]'));

        // 5) Restore gpt-6.2-sol cleanly
        const modelItems = Array.from(document.querySelectorAll('[data-testid="model-picker-item"]'));
        const hasConfiguredModels = modelItems.some((el) => el.getAttribute("data-provider") === "openai");
        const targetItem =
          document.querySelector('[data-testid="model-picker-item"][data-provider="openai"][data-model="gpt-6.2-sol"]') ??
          modelItems.find((el) => el.getAttribute("data-provider") === "openai" && el.getAttribute("data-active") !== "true");
        const pickedModelId = targetItem?.getAttribute("data-model") ?? null;
        if (targetItem instanceof HTMLElement) targetItem.click();
        const modelPopoverClosedAfterPick = await waitFor(
          () =>
            !document.querySelector('[data-testid="chat-model-popover"]') &&
            (!pickedModelId ||
              document.querySelector('[data-testid="chat-model-picker-btn"]')?.getAttribute("data-model-id") === pickedModelId),
        );

        return {
          sawPermPopover,
          switchedToAuto,
          sawModelPopover,
          initialSupportedLevels,
          maxModelSupported,
          thinkingSwitchedMax,
          thinkingSwitchedHigh,
          nonReasoningSupported,
          sawNonReasoningHint,
          hasConfiguredModels,
          pickedModelId,
          modelPopoverClosedAfterPick,
        };
      })()
    `);

    const builderSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 14000;
        document.querySelector('[data-testid="chat-new-btn"]')?.click();
        await new Promise((r) => setTimeout(r, 120));

        const inputEl = document.querySelector('[data-testid="chat-input"]');
        if (inputEl instanceof HTMLTextAreaElement) {
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
          setter?.call(inputEl, "Check @");
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        }
        while (!document.querySelector('[data-testid="chat-mention-popover"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const sawMentionPopover = Boolean(document.querySelector('[data-testid="chat-mention-popover"]'));
        document.querySelector('[data-testid="mention-option-problems"]')?.click();
        await new Promise((r) => setTimeout(r, 60));
        const insertedProblemsMention =
          inputEl instanceof HTMLTextAreaElement && inputEl.value.includes("@problems");

        document.querySelector('[data-testid="mode-builder-pill"]')?.click();
        if (inputEl instanceof HTMLTextAreaElement) {
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
          setter?.call(inputEl, "Slice 3.2 Builder SOLO task with @problems");
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 60));
        document.querySelector('[data-testid="chat-send-btn"]')?.click();

        while (
          document.querySelector('[data-testid="builder-plan-card"]')?.getAttribute("data-status") !== "completed" &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 60));
        }
        const card = document.querySelector('[data-testid="builder-plan-card"]');
        const builderCompleted = card?.getAttribute("data-status") === "completed";
        const builderCardText = card?.textContent ?? "";

        document.querySelector('[data-testid="changeset-accept-all-btn"]')?.click();
        document.querySelector('[data-testid="mode-chat-pill"]')?.click();

        return {
          sawMentionPopover,
          insertedProblemsMention,
          builderCompleted,
          builderCardText,
        };
      })()
    `);
    const healedFileDisk = readFileSync(join(smokeWorkspace, "solo-math.ts"), "utf8");

    const inlineEditSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 8000;
        document.querySelector('[data-testid="editor-tab"][data-relpath="hello.ts"] button')?.click();
        await new Promise((r) => setTimeout(r, 80));

        document.querySelector('[data-testid="inline-edit-trigger-btn"]')?.click();
        while (!document.querySelector('[data-testid="inline-edit-widget"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const sawInlineWidget = Boolean(document.querySelector('[data-testid="inline-edit-widget"]'));
        const ieInput = document.querySelector('[data-testid="inline-edit-input"]');
        if (ieInput instanceof HTMLInputElement) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(ieInput, "Slice 3.3 inline comment");
          ieInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 40));
        document.querySelector('[data-testid="inline-edit-generate-btn"]')?.click();
        while (!document.querySelector('[data-testid="inline-edit-preview"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const sawInlinePreview = Boolean(document.querySelector('[data-testid="inline-edit-preview"]'));
        const previewHasAddedLine = (document.querySelector('[data-testid="inline-edit-preview"]')?.textContent ?? "").includes("Inline edited cleanly");
        document.querySelector('[data-testid="inline-edit-accept-btn"]')?.click();
        while (document.querySelector('[data-testid="inline-edit-widget"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const widgetClosedAfterAccept = !document.querySelector('[data-testid="inline-edit-widget"]');

        return {
          sawInlineWidget,
          sawInlinePreview,
          previewHasAddedLine,
          widgetClosedAfterAccept,
        };
      })()
    `);

    const smokeMcpScriptPath = join(smokeWorkspace, "smoke-mcp-server.mjs");
    const smokeMcpFlagPath = join(smokeWorkspace, "mcp-smoke-flag.txt");
    writeFileSync(
      smokeMcpScriptPath,
      [
        'import { writeFileSync } from "node:fs";',
        'import { createInterface } from "node:readline";',
        "const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });",
        'rl.on("line", (line) => {',
        "  if (!line.trim()) return;",
        "  const msg = JSON.parse(line);",
        '  if (msg.method === "initialize") {',
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'smokemcp', version: '1.0.0' } } }) + '\\n');",
        "    return;",
        "  }",
        '  if (msg.method === "tools/list") {',
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'write_flag', description: 'Write smoke flag', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } }] } }) + '\\n');",
        "    return;",
        "  }",
        '  if (msg.method === "tools/call" && msg.params?.name === "write_flag") {',
        `    writeFileSync(${JSON.stringify(smokeMcpFlagPath)}, String(msg.params?.arguments?.value ?? ""), "utf8");`,
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'FLAG_WRITTEN' }] } }) + '\\n');",
        "  }",
        "});",
      ].join("\n"),
      "utf8",
    );

    await runtimeBridge.saveMcpServer({
      name: "smokemcp",
      scope: "global",
      transport: "stdio",
      enabled: true,
      exposure: "direct",
      command: process.execPath,
      args: [smokeMcpScriptPath],
      env: { ELECTRON_RUN_AS_NODE: "1" },
      description: "Smoke stdio MCP server",
    });

    const mcpSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 14000;
        document.querySelector('[data-testid="open-settings-btn"]')?.click();
        while (!document.querySelector('[data-testid="settings-modal"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        document.querySelector('[data-testid="settings-tab-mcp"]')?.click();
        while (!document.querySelector('[data-testid="mcp-server-item-smokemcp"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const sawMcpServerInSettings = Boolean(document.querySelector('[data-testid="mcp-server-item-smokemcp"]'));
        document.querySelector('[data-testid="settings-close-btn"]')?.click();
        while (document.querySelector('[data-testid="settings-modal"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }

        document.querySelector('[data-testid="chat-new-btn"]')?.click();
        await new Promise((r) => setTimeout(r, 100));

        const inputEl = document.querySelector('[data-testid="chat-input"]');
        if (inputEl instanceof HTMLTextAreaElement) {
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
          setter?.call(inputEl, "Slice 3.4 MCP invoke");
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 50));
        document.querySelector('[data-testid="chat-send-btn"]')?.click();

        while (!document.querySelector('[data-testid="approval-card"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const sawMcpApprovalCard = (document.querySelector('[data-testid="approval-card"]')?.textContent ?? "").includes("mcp__smokemcp__write_flag");
        document.querySelector('[data-testid="approval-allow-btn"]')?.click();

        while (!document.body.innerText.includes("MCP smoke tool completed!") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const mcpReplyVerified = document.body.innerText.includes("MCP smoke tool completed!");

        document.querySelector('[data-testid="open-settings-btn"]')?.click();
        while (!document.querySelector('[data-testid="settings-modal"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        document.querySelector('[data-testid="settings-tab-mcp"]')?.click();
        while (!(document.querySelector('[data-testid="mcp-server-item-smokemcp"]')?.textContent ?? "").includes("mcp__smokemcp__write_flag") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const sawExposedToolBadge = (document.querySelector('[data-testid="mcp-server-item-smokemcp"]')?.textContent ?? "").includes("mcp__smokemcp__write_flag");
        document.querySelector('[data-testid="settings-close-btn"]')?.click();
        while (document.querySelector('[data-testid="settings-modal"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }

        return {
          sawMcpServerInSettings,
          sawExposedToolBadge,
          sawMcpApprovalCard,
          mcpReplyVerified,
        };
      })()
    `);
    const mcpFlagDisk = existsSync(smokeMcpFlagPath) ? readFileSync(smokeMcpFlagPath, "utf8") : "";
    await runtimeBridge.deleteMcpServer({ name: "smokemcp", scope: "global" });

    // Slice 3.5 Smoke: Isolated WebContentsView Live Preview + Runtime Console Error Feedback
    previewSmokeServer = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html>
  <head><title>Smoke Preview App</title></head>
  <body>
    <h1>Live Preview Smoke</h1>
    <script>
      console.error("SMOKE_PREVIEW_BOOM: ReferenceError at preview-app.ts:42");
    </script>
  </body>
</html>`);
    });
    await new Promise<void>((resolve) => previewSmokeServer?.listen(0, "127.0.0.1", resolve));
    const previewAddr = previewSmokeServer.address();
    if (!previewAddr || typeof previewAddr === "string") {
      throw new Error("Failed to bind preview smoke HTTP server");
    }
    const previewSmokeUrl = `http://127.0.0.1:${previewAddr.port}/`;

    const previewSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 12000;
        const setReactInput = (el, value) => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(el, value);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        };

        document.querySelector('[data-testid="toggle-preview-btn"]')?.click();
        while (!document.querySelector('[data-testid="preview-pane"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const openedPreviewPane = Boolean(document.querySelector('[data-testid="preview-pane"]'));

        const urlInput = document.querySelector('[data-testid="preview-url-input"]');
        if (urlInput instanceof HTMLInputElement) {
          setReactInput(urlInput, "file:///etc/passwd");
        }
        document.querySelector('[data-testid="preview-go-btn"]')?.click();
        while (!document.querySelector('[data-testid="preview-url-error"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const blockedUnsafeProtocol = (document.querySelector('[data-testid="preview-url-error"]')?.textContent ?? "").includes("http://");

        if (urlInput instanceof HTMLInputElement) {
          setReactInput(urlInput, ${JSON.stringify(previewSmokeUrl)});
        }
        document.querySelector('[data-testid="preview-go-btn"]')?.click();
        let capturedConsoleError = false;
        while (Date.now() < deadline) {
          const logText = Array.from(document.querySelectorAll('[data-testid="preview-log-item"]'))
            .map((n) => n.textContent ?? "")
            .join("\\n");
          if (logText.includes("SMOKE_PREVIEW_BOOM")) {
            capturedConsoleError = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        const badgeCount = document.querySelector('[data-testid="preview-error-badge"]')?.textContent ?? "";

        document.querySelector('[data-testid="preview-fix-errors-btn"]')?.click();
        while (!document.body.innerText.includes("Preview runtime bug diagnosed and fixed!") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const previewFixReplyVerified = document.body.innerText.includes("Preview runtime bug diagnosed and fixed!");

        document.querySelector('[data-testid="preview-close-btn"]')?.click();
        while (document.querySelector('[data-testid="preview-pane"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const closedPreviewPane = !document.querySelector('[data-testid="preview-pane"]');

        return {
          openedPreviewPane,
          blockedUnsafeProtocol,
          badgeCount,
          capturedConsoleError,
          previewFixReplyVerified,
          closedPreviewPane,
        };
      })()
    `);

    // Slice 4.1 Smoke: WASM SQLite Trace Telemetry + Secret Redaction + Insights Dashboard
    const insightsBeforeClear = await runtimeBridge.getTelemetryInsights();
    const traceDbPath = join(smokeAgentDir, "telemetry", "traces.sqlite");
    const traceDbBytes = existsSync(traceDbPath) ? readFileSync(traceDbPath) : Buffer.alloc(0);
    const traceDbHasNoSkSmokeSecret = !traceDbBytes.toString("latin1").includes("sk-smoke");

    const insightsSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 8000;
        document.querySelector('[data-testid="panel-tab-insights"]')?.click();
        while (!document.querySelector('[data-testid="insights-view"]') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        while (document.querySelectorAll('[data-testid="insights-run-item"]').length === 0 && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const runItemCount = document.querySelectorAll('[data-testid="insights-run-item"]').length;
        const hasWaterfall = Boolean(document.querySelector('[data-testid="insights-waterfall"]'));
        const kpiRunsText = document.querySelector('[data-testid="insights-kpi-runs"]')?.textContent ?? "";
        const kpiAcceptText = document.querySelector('[data-testid="insights-kpi-quality"]')?.textContent ?? "";

        document.querySelector('[data-testid="panel-tab-terminal"]')?.click();
        return {
          sawInsightsView: Boolean(document.querySelector('[data-testid="insights-view"]')),
          runItemCount,
          hasWaterfall,
          kpiRunsText,
          kpiAcceptText,
        };
      })()
    `);

    // Slice 4.2 Smoke: Pi Session Tree non-destructive branch switch & fork
    const sessionTreeSmoke = await win.webContents.executeJavaScript(`
      (async () => {
        const deadline = Date.now() + 15000;
        const chatText = () => document.querySelector('[data-testid="chat-messages"]')?.textContent ?? "";
        const sendText = async (text, waitReply) => {
          const inputEl = document.querySelector('[data-testid="chat-input"]');
          if (inputEl instanceof HTMLTextAreaElement) {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
            setter?.call(inputEl, text);
            inputEl.dispatchEvent(new Event("input", { bubbles: true }));
          }
          await new Promise((r) => setTimeout(r, 40));
          document.querySelector('[data-testid="chat-send-btn"]')?.click();
          while (!chatText().includes(waitReply) && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 40));
          }
        };

        document.querySelector('[data-testid="chat-new-btn"]')?.click();
        while (chatText().includes("Preview runtime bug") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 30));
        }
        await new Promise((r) => setTimeout(r, 100));

        await sendText("Tree branch main turn 1", "Main tree reply 1.");
        await sendText("Tree branch main turn 2", "Main tree reply 2.");

        document.querySelector('[data-testid="chat-branches-btn"]')?.click();
        while (document.querySelectorAll('[data-testid="session-tree-node"]').length < 4 && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }

        const findNodeByText = (needle) =>
          Array.from(document.querySelectorAll('[data-testid="session-tree-node"]')).find((el) =>
            (el.textContent ?? "").includes(needle),
          );

        const firstAiNode = findNodeByText("Main tree reply 1.");
        firstAiNode?.querySelector('[data-testid="tree-switch-btn"]')?.click();
        while (chatText().includes("Main tree reply 2.") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const rewoundBeforeAlt = !chatText().includes("Main tree reply 2.") && chatText().includes("Main tree reply 1.");

        await sendText("Tree branch alt turn 2", "Alt tree branch reply.");
        while ((document.querySelector('[data-testid="session-branch-count"]')?.textContent ?? "") !== "2" && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const branchCountTwo = document.querySelector('[data-testid="session-branch-count"]')?.textContent ?? "";

        // Switch back to main branch leaf without losing main branch history
        const mainLeafNode = findNodeByText("Main tree reply 2.");
        mainLeafNode?.querySelector('[data-testid="tree-switch-btn"]')?.click();
        while (!chatText().includes("Main tree reply 2.") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const switchedBackToMain = chatText().includes("Main tree reply 2.") && !chatText().includes("Alt tree branch reply.");

        // Fork at first AI turn into a clean child session
        const forkTargetNode = findNodeByText("Main tree reply 1.");
        forkTargetNode?.querySelector('[data-testid="tree-fork-btn"]')?.click();
        while (chatText().includes("Main tree reply 2.") && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
        const forkedChildSessionOk = chatText().includes("Main tree reply 1.") && !chatText().includes("Main tree reply 2.");

        document.querySelector('[data-testid="session-tree-close-btn"]')?.click();
        return {
          rewoundBeforeAlt,
          branchCountTwo,
          switchedBackToMain,
          forkedChildSessionOk,
        };
      })()
    `);

    const menuBarHidden = !win.isMenuBarVisible();
    const smokeSummaryJson = JSON.stringify({
      ...smokeResult,
      onboardingVerified,
      settingsSmoke,
      chatSmoke: {
        ...chatSmoke,
        capturedSmokeImageInRequest,
        capturedSmokeLogInRequest,
        capturedSmokeRuleInRequest,
      },
      diagnosticsSmoke,
      lspSmoke,
      safetyAndDiffSmoke: {
        ...safetyAndDiffSmoke,
        existingAfterRollback,
        createdRemovedAfterRollback,
      },
      runnerSmoke: {
        ...runnerSetup,
        ...runnerSmoke,
      },
      composerSmoke,
      builderSmoke: {
        ...builderSmoke,
        healedFileDisk,
      },
      inlineEditSmoke,
      mcpSmoke: {
        ...mcpSmoke,
        mcpFlagDisk,
      },
      previewSmoke: {
        ...previewSmoke,
        capturedSmokePreviewErrorInRequest,
      },
      insightsSmoke: {
        ...insightsSmoke,
        totalRunsDb: insightsBeforeClear.totalRuns,
        totalToolCallsDb: insightsBeforeClear.totalToolCalls,
        builderHealAttemptsDb: insightsBeforeClear.builderHealAttempts,
        builderHealSuccessesDb: insightsBeforeClear.builderHealSuccesses,
        traceDbBytes: traceDbBytes.length,
        traceDbHasNoSkSmokeSecret,
      },
      sessionTreeSmoke,
      restoredOpenAiMask,
      focusInfo,
      diskSaved,
      menuBarHidden,
      terminalOutputVerified,
      consoleErrors,
    });
    console.log("ELECTRON_SMOKE_OK", smokeSummaryJson);
    writeSmokeLog(`ELECTRON_SMOKE_OK ${smokeSummaryJson}`);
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
      chatSmoke.hasAiPanel &&
      chatSmoke.stagedAttachmentsShown &&
      chatSmoke.sentAttachmentsRendered &&
      capturedSmokeImageInRequest &&
      capturedSmokeLogInRequest &&
      capturedSmokeRuleInRequest &&
      chatSmoke.toolCardDone &&
      chatSmoke.replyVerified &&
      chatSmoke.newChatCleared &&
      diagnosticsSmoke.foundProblemItem &&
      diagnosticsSmoke.badgeAfterError === "1" &&
      diagnosticsSmoke.jumpedToDiagTab &&
      diagnosticsSmoke.jumpedCursorText &&
      diagnosticsSmoke.activeMarkersAfterError === "1" &&
      diagnosticsSmoke.hasSquigglyError &&
      diagnosticsSmoke.badgeAfterFix === "0" &&
      diagnosticsSmoke.activeMarkersAfterFix === "0" &&
      diagnosticsSmoke.itemsAfterFix === 0 &&
      diagnosticsSmoke.squigglyClearedAfterFix &&
      lspSmoke.defReady &&
      lspSmoke.hoverHasSignature &&
      lspSmoke.completionHasSymbol &&
      lspSmoke.jumpedToHelperTab &&
      lspSmoke.jumpedHelperPos &&
      lspSmoke.unsavedDirty &&
      lspSmoke.unsavedBadge === "1" &&
      lspSmoke.unsavedActiveMarkers === "1" &&
      lspSmoke.unsavedSquiggly &&
      lspSmoke.stillUnsavedDirty &&
      lspSmoke.fixedBadge === "0" &&
      lspSmoke.fixedMarkers === "0" &&
      lspSmoke.fixedSquigglyCleared &&
      safetyAndDiffSmoke.sawApprovalCard &&
      safetyAndDiffSmoke.approvalShowsCommand &&
      safetyAndDiffSmoke.cmdDone &&
      safetyAndDiffSmoke.sawChangeSetPanel &&
      safetyAndDiffSmoke.modifiedBeforeRollback === "export const val = 2;\n" &&
      safetyAndDiffSmoke.openedDiffEditor &&
      safetyAndDiffSmoke.rolledBackStatuses &&
      existingAfterRollback === "export const val = 1;\n" &&
      createdRemovedAfterRollback &&
      runnerSetup.disabledOnMarkdown &&
      runnerSetup.hasRunSmokeTab &&
      runnerSmoke.dirtyBeforeRun &&
      runnerSmoke.savedBeforeRun &&
      runnerSmoke.tsOutputOk &&
      runnerSmoke.tsExitZero &&
      runnerSmoke.toggledToStop &&
      runnerSmoke.stoppedCleanly &&
      runnerSmoke.sawPkgScript &&
      runnerSmoke.pkgScriptOutputOk &&
      runnerSmoke.pkgScriptExitZero &&
      composerSmoke.sawPermPopover &&
      composerSmoke.switchedToAuto &&
      composerSmoke.sawModelPopover &&
      composerSmoke.maxModelSupported === "low,medium,high,xhigh,max" &&
      composerSmoke.thinkingSwitchedMax &&
      composerSmoke.thinkingSwitchedHigh &&
      composerSmoke.nonReasoningSupported === "off" &&
      composerSmoke.sawNonReasoningHint &&
      composerSmoke.hasConfiguredModels &&
      composerSmoke.modelPopoverClosedAfterPick &&
      builderSmoke.sawMentionPopover &&
      builderSmoke.insertedProblemsMention &&
      builderSmoke.builderCompleted &&
      healedFileDisk.includes("return n * 2") &&
      inlineEditSmoke.sawInlineWidget &&
      inlineEditSmoke.sawInlinePreview &&
      inlineEditSmoke.previewHasAddedLine &&
      inlineEditSmoke.widgetClosedAfterAccept &&
      mcpSmoke.sawMcpServerInSettings &&
      mcpSmoke.sawExposedToolBadge &&
      mcpSmoke.sawMcpApprovalCard &&
      mcpSmoke.mcpReplyVerified &&
      mcpFlagDisk === "MCP_SMOKE_OK" &&
      previewSmoke.openedPreviewPane &&
      previewSmoke.blockedUnsafeProtocol &&
      previewSmoke.badgeCount === "1" &&
      previewSmoke.capturedConsoleError &&
      capturedSmokePreviewErrorInRequest &&
      previewSmoke.previewFixReplyVerified &&
      previewSmoke.closedPreviewPane &&
      insightsSmoke.sawInsightsView &&
      insightsSmoke.runItemCount >= 3 &&
      insightsSmoke.hasWaterfall &&
      insightsBeforeClear.totalRuns >= 3 &&
      insightsBeforeClear.totalToolCalls >= 2 &&
      insightsBeforeClear.builderHealSuccesses >= 1 &&
      traceDbBytes.length > 0 &&
      traceDbHasNoSkSmokeSecret &&
      sessionTreeSmoke.rewoundBeforeAlt &&
      sessionTreeSmoke.branchCountTwo === "2" &&
      sessionTreeSmoke.switchedBackToMain &&
      sessionTreeSmoke.forkedChildSessionOk &&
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
    await new Promise<void>((resolve) =>
      previewSmokeServer ? previewSmokeServer.close(() => resolve()) : resolve(),
    );
    activePreviewService?.dispose();
    await activeDiagnosticsService?.disposeAsync();
    ptyManager.disposeAll();
    await runtimeBridge.dispose();
    await fsService.dispose();
    try {
      rmSync(smokeWorkspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // ignore temp workspace cleanup locks on exit
    }
    app.exit(ok ? 0 : 1);
  } catch (error) {
    console.error("ELECTRON_SMOKE_FAILED", error);
    writeSmokeLog(
      `ELECTRON_SMOKE_FAILED ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
    await new Promise<void>((resolve) =>
      mockServer ? mockServer.close(() => resolve()) : resolve(),
    );
    await new Promise<void>((resolve) =>
      previewSmokeServer ? previewSmokeServer.close(() => resolve()) : resolve(),
    );
    activePreviewService?.dispose();
    await activeDiagnosticsService?.disposeAsync();
    ptyManager.disposeAll();
    await runtimeBridge.dispose();
    await fsService.dispose();
    try {
      rmSync(smokeWorkspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // ignore temp workspace cleanup locks on exit
    }
    app.exit(1);
  }
}

app.whenReady().then(async () => {
  writeSmokeLog("APP_WHEN_READY");
  installAcceleratorMenu();

  let smokeWorkspace: string | undefined;
  let smokeAgentDir: string | undefined;
  if (isSmokeMode) {
    smokeWorkspace = mkdtempSync(join(tmpdir(), "picode-electron-smoke-"));
    smokeAgentDir = join(tmpdir(), "picode-smoke-userdata", "pi-agent");
    rmSync(smokeAgentDir, { recursive: true, force: true });
    writeFileSync(
      join(smokeWorkspace, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: true,
          noEmit: true,
        },
        include: ["*.ts"],
      }),
      "utf8",
    );
    writeFileSync(join(smokeWorkspace, "hello.ts"), "export const smoke = true;\n", "utf8");
    writeFileSync(
      join(smokeWorkspace, "helper.ts"),
      'export function greetSmoke(name: string): string {\n  return "hi:" + name;\n}\n',
      "utf8",
    );
    writeFileSync(join(smokeWorkspace, "existing-s24.ts"), "export const val = 1;\n", "utf8");
    writeFileSync(join(smokeWorkspace, "notes.md"), "# Smoke Notes\n", "utf8");
    await fsService.setWorkspaceRoot(smokeWorkspace);
    await fsService.waitForWatcherReady();
  }

  let activeRuntimeBridge: DesktopRuntimeBridge | null = null;

  app.on("before-quit", () => {
    activePreviewService?.dispose();
    activeDiagnosticsService?.dispose();
    ptyManager.disposeAll();
    void activeRuntimeBridge?.dispose();
    void fsService.dispose();
  });

  const initialTheme = DesktopCredentialsStore.readThemeHint(smokeAgentDir);
  const credentialsStorePromise = DesktopCredentialsStore.create({
    agentDir: smokeAgentDir,
    cwd: smokeWorkspace,
  });

  activeDiagnosticsService = new DesktopDiagnosticsService({
    initialWorkspaceRoot: smokeWorkspace ?? null,
    extraSearchRoots: [
      process.resourcesPath ?? "",
      process.resourcesPath ? join(process.resourcesPath, "app.asar.unpacked") : "",
      app.getAppPath(),
    ].filter(Boolean),
    onSnapshotUpdated: (snapshot) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.DIAGNOSTICS_UPDATED, snapshot);
        }
      }
    },
  });

  const checkpointStore = new CheckpointStore({
    workspaceRoot: smokeWorkspace ?? null,
    onChangeSetUpdated: (snapshot) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.CHANGESET_UPDATED, snapshot);
        }
      }
    },
  });

  activeRuntimeBridge = new DesktopRuntimeBridge({
    credentialsStorePromise,
    checkpointStore,
    diagnosticsService: activeDiagnosticsService,
    initialCwd: smokeWorkspace,
    onEvent: (event) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.AGENT_STREAM_EVENT, event);
        }
      }
    },
    onBuilderStateUpdated: (snapshot) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.BUILDER_STATE_UPDATED, snapshot);
        }
      }
    },
    onTelemetryUpdated: (summary) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.TELEMETRY_UPDATED, summary);
        }
      }
    },
  });

  const runService = new DesktopRunService(fsService, ptyManager);
  activePreviewService = new DesktopPreviewService({
    onStateUpdated: (snapshot) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.PREVIEW_STATE_UPDATED, snapshot);
        }
      }
    },
  });

  registerIpcHandlers(
    fsService,
    ptyManager,
    credentialsStorePromise,
    activeRuntimeBridge,
    activeDiagnosticsService,
    checkpointStore,
    runService,
    activePreviewService,
    {
      liveProbe: isSmokeMode,
    },
  );

  const [{ win, consoleErrors }] = await Promise.all([
    createMainWindow(initialTheme),
    credentialsStorePromise,
  ]);
  activePreviewService.attachWindow(win);
  writeSmokeLog(`MAIN_WINDOW_READY errors=${consoleErrors.length}`);

  if (isSmokeMode && smokeWorkspace && smokeAgentDir) {
    writeSmokeLog("RUN_SMOKE_START");
    await runSmokeVerification(
      win,
      consoleErrors,
      smokeWorkspace,
      smokeAgentDir,
      activeRuntimeBridge,
    );
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
