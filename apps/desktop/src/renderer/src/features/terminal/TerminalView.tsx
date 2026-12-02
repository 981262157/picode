import type { TerminalInfo } from "@picode/protocol";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { t } from "../../i18n/en";
import { useWorkspaceStore } from "../../stores/workspace-store";

export interface TerminalViewHandle {
  clear: () => void;
  restart: () => void;
  kill: () => void;
  focus: () => void;
}

interface TerminalViewProps {
  visible: boolean;
  onStatusChange: (status: { info: TerminalInfo | null; exitedCode: number | null }) => void;
}

const VSCODE_TERMINAL_THEME = {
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

export const TerminalView = forwardRef<TerminalViewHandle, TerminalViewProps>(function TerminalView(
  { visible, onStatusChange },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const terminalIdRef = useRef<string | null>(null);
  const spawnSeqRef = useRef(0);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const fitAndSyncSize = useCallback(() => {
    const el = containerRef.current;
    const term = termRef.current;
    const fitAddon = fitAddonRef.current;
    if (!el || !term || !fitAddon || !visibleRef.current) return;
    if (el.clientWidth < 24 || el.clientHeight < 24) return;

    fitAddon.fit();
    const id = terminalIdRef.current;
    if (id && term.cols >= 2 && term.rows >= 1) {
      void window.picodeBridge.resizeTerminal({ id, cols: term.cols, rows: term.rows });
    }
  }, []);

  const spawnSession = useCallback(async () => {
    const term = termRef.current;
    const fitAddon = fitAddonRef.current;
    if (!term || !fitAddon) return;

    const prevId = terminalIdRef.current;
    terminalIdRef.current = null;
    if (prevId) {
      void window.picodeBridge.killTerminal({ id: prevId });
    }

    const seq = ++spawnSeqRef.current;
    fitAddon.fit();
    const cols = Math.max(20, term.cols);
    const rows = Math.max(4, term.rows);
    const cwd = useWorkspaceStore.getState().workspace?.rootPath;

    onStatusChange({ info: null, exitedCode: null });

    try {
      const info = await window.picodeBridge.createTerminal({ cols, rows, cwd });
      if (seq !== spawnSeqRef.current) {
        void window.picodeBridge.killTerminal({ id: info.id });
        return;
      }
      terminalIdRef.current = info.id;
      onStatusChange({ info, exitedCode: null });
      fitAndSyncSize();
    } catch (err) {
      if (seq !== spawnSeqRef.current) return;
      const message = err instanceof Error ? err.message : String(err);
      term.writeln(`\r\n[Pi-Code Terminal Error] ${message}`);
    }
  }, [fitAndSyncSize, onStatusChange]);

  useImperativeHandle(
    ref,
    () => ({
      clear: () => {
        termRef.current?.clear();
        termRef.current?.focus();
      },
      restart: () => {
        termRef.current?.clear();
        void spawnSession().then(() => termRef.current?.focus());
      },
      kill: () => {
        const id = terminalIdRef.current;
        terminalIdRef.current = null;
        if (id) {
          void window.picodeBridge.killTerminal({ id });
        }
        onStatusChange({ info: null, exitedCode: 0 });
      },
      focus: () => {
        termRef.current?.focus();
      },
    }),
    [onStatusChange, spawnSession],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: "Consolas, 'Cascadia Mono', 'Courier New', monospace",
      theme: VSCODE_TERMINAL_THEME,
      scrollback: 5000,
      allowProposedApi: false,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    // Allow workbench shortcuts (Ctrl+`, Ctrl+B, Ctrl+S) to bubble instead of entering shell
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true;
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

    const dataSub = term.onData((data) => {
      const id = terminalIdRef.current;
      if (id) {
        void window.picodeBridge.writeTerminal({ id, data });
      }
    });

    const unsubPtyData = window.picodeBridge.onTerminalData((event) => {
      if (event.id === terminalIdRef.current) {
        term.write(event.data);
      }
    });

    const unsubPtyExit = window.picodeBridge.onTerminalExit((event) => {
      if (event.id === terminalIdRef.current) {
        terminalIdRef.current = null;
        term.writeln(`\r\n\x1b[90m[${t.panel.exitedWithCode(event.exitCode)}]\x1b[0m`);
        onStatusChange({ info: null, exitedCode: event.exitCode });
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      fitAndSyncSize();
    });
    resizeObserver.observe(el);

    void spawnSession();

    return () => {
      spawnSeqRef.current++;
      resizeObserver.disconnect();
      unsubPtyExit();
      unsubPtyData();
      dataSub.dispose();
      const activeId = terminalIdRef.current;
      terminalIdRef.current = null;
      if (activeId) {
        void window.picodeBridge.killTerminal({ id: activeId });
      }
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, [fitAndSyncSize, onStatusChange, spawnSession]);

  useEffect(() => {
    if (visible) {
      const timer = setTimeout(() => {
        fitAndSyncSize();
      }, 20);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [fitAndSyncSize, visible]);

  return (
    <div
      data-testid="terminal-container"
      className={`h-full w-full overflow-hidden bg-[#181818] px-2 py-1 ${visible ? "block" : "hidden"}`}
    >
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
});
