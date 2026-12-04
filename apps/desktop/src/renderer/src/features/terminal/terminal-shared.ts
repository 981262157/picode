import type { UiTheme } from "@picode/protocol";
import type { Terminal } from "@xterm/xterm";

export const VSCODE_DARK_TERMINAL_THEME = {
  background: "#181818",
  foreground: "#cccccc",
  cursor: "#cccccc",
  cursorAccent: "#181818",
  selectionBackground: "#264f78",
  black: "#181818",
  red: "#cd3131",
  green: "#0dbc79",
  yellow: "#e5e510",
  blue: "#2472c8",
  magenta: "#bc3fbc",
  cyan: "#11a8cd",
  white: "#e5e5e5",
  brightBlack: "#666666",
  brightRed: "#f14c4c",
  brightGreen: "#23d18b",
  brightYellow: "#f5f543",
  brightBlue: "#3b8eea",
  brightMagenta: "#d670d6",
  brightCyan: "#29b8db",
  brightWhite: "#e5e5e5",
};

export const VSCODE_LIGHT_TERMINAL_THEME = {
  background: "#f3f3f3",
  foreground: "#333333",
  cursor: "#333333",
  cursorAccent: "#f3f3f3",
  selectionBackground: "#add6ff",
  black: "#000000",
  red: "#cd3131",
  green: "#00bc7c",
  yellow: "#949800",
  blue: "#0451a5",
  magenta: "#bc05bc",
  cyan: "#0598bc",
  white: "#555555",
  brightBlack: "#666666",
  brightRed: "#cd3131",
  brightGreen: "#14ce14",
  brightYellow: "#b5ba00",
  brightBlue: "#0451a5",
  brightMagenta: "#bc05bc",
  brightCyan: "#0598bc",
  brightWhite: "#a5a5a5",
};

export function getXtermTheme(theme: UiTheme) {
  return theme === "light" ? VSCODE_LIGHT_TERMINAL_THEME : VSCODE_DARK_TERMINAL_THEME;
}

/** Attach shared workbench shortcut bubbling and Ctrl+C copy handling to an xterm instance. */
export function attachTerminalKeyPolicy(term: Terminal): void {
  term.attachCustomKeyEventHandler((event) => {
    if (event.type !== "keydown") return true;
    if (event.key === "F5") {
      return false;
    }
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      if (key === "`" || key === "b" || key === "s") {
        return false;
      }
      if (key === "c" && term.hasSelection()) {
        const text = term.getSelection();
        if (text) {
          void navigator.clipboard.writeText(text);
        }
        return false;
      }
    }
    return true;
  });
}
