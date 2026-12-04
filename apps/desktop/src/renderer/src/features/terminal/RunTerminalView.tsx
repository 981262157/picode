import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { getMessages } from "../../i18n";
import { useRunStore } from "../../stores/run-store";
import { useSettingsStore } from "../../stores/settings-store";
import { attachTerminalKeyPolicy, getXtermTheme } from "./terminal-shared";

export interface RunTerminalViewHandle {
  clear: () => void;
  focus: () => void;
}

interface RunTerminalViewProps {
  visible: boolean;
}

export const RunTerminalView = forwardRef<RunTerminalViewHandle, RunTerminalViewProps>(
  function RunTerminalView({ visible }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const termRef = useRef<Terminal | null>(null);
    const fitAddonRef = useRef<FitAddon | null>(null);
    const visibleRef = useRef(visible);
    visibleRef.current = visible;

    const consumedRef = useRef<{
      runId: string | null;
      chunkIndex: number;
      wroteBanner: boolean;
      wroteExit: boolean;
      lastClearNonce: number;
    }>({
      runId: null,
      chunkIndex: 0,
      wroteBanner: false,
      wroteExit: false,
      lastClearNonce: 0,
    });

    const theme = useSettingsStore((s) => s.theme);
    const activeRunId = useRunStore((s) => s.activeRunId);
    const bannerById = useRunStore((s) => s.bannerById);
    const chunksById = useRunStore((s) => s.chunksById);
    const exitById = useRunStore((s) => s.exitById);
    const clearNonce = useRunStore((s) => s.clearNonce);

    const fitAndSyncSize = useCallback(() => {
      const el = containerRef.current;
      const term = termRef.current;
      const fitAddon = fitAddonRef.current;
      if (!el || !term || !fitAddon || !visibleRef.current) return;
      if (el.clientWidth < 24 || el.clientHeight < 24) return;

      fitAddon.fit();
      if (term.cols >= 2 && term.rows >= 1) {
        useRunStore.getState().setTerminalSize(term.cols, term.rows);
        const { activeRunId: runId, status } = useRunStore.getState();
        if (runId && status === "running") {
          void window.picodeBridge
            .resizeTerminal({
              id: runId,
              cols: term.cols,
              rows: term.rows,
            })
            .catch(() => undefined);
        }
      }
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        clear: () => {
          useRunStore.getState().clearRunOutput();
          termRef.current?.clear();
          termRef.current?.focus();
        },
        focus: () => {
          termRef.current?.focus();
        },
      }),
      [],
    );

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const initialTheme = useSettingsStore.getState().theme;
      const term = new Terminal({
        cursorBlink: false,
        fontSize: 13,
        fontFamily: "Consolas, 'Cascadia Mono', 'Courier New', monospace",
        theme: getXtermTheme(initialTheme),
        scrollback: 5000,
        allowProposedApi: false,
      });
      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.open(el);

      termRef.current = term;
      fitAddonRef.current = fitAddon;
      consumedRef.current = {
        runId: null,
        chunkIndex: 0,
        wroteBanner: false,
        wroteExit: false,
        lastClearNonce: useRunStore.getState().clearNonce,
      };

      attachTerminalKeyPolicy(term);

      const dataSub = term.onData((data) => {
        const { activeRunId: runId, status } = useRunStore.getState();
        if (runId && status === "running") {
          void window.picodeBridge.writeTerminal({ id: runId, data });
        }
      });

      const resizeObserver = new ResizeObserver(() => {
        fitAndSyncSize();
      });
      resizeObserver.observe(el);

      fitAndSyncSize();

      return () => {
        resizeObserver.disconnect();
        dataSub.dispose();
        term.dispose();
        termRef.current = null;
        fitAddonRef.current = null;
      };
    }, [fitAndSyncSize]);

    useEffect(() => {
      const term = termRef.current;
      if (term) {
        term.options.theme = getXtermTheme(theme);
      }
    }, [theme]);

    useEffect(() => {
      if (visible) {
        const timer = setTimeout(() => {
          fitAndSyncSize();
        }, 20);
        return () => clearTimeout(timer);
      }
      return undefined;
    }, [fitAndSyncSize, visible]);

    useEffect(() => {
      const term = termRef.current;
      if (!term) return;

      const cursor = consumedRef.current;
      if (clearNonce !== cursor.lastClearNonce) {
        term.reset();
        cursor.lastClearNonce = clearNonce;
        cursor.chunkIndex = 0;
        cursor.wroteBanner = false;
        cursor.wroteExit = false;
      }

      if (!activeRunId) return;

      if (cursor.runId !== activeRunId) {
        term.reset();
        cursor.runId = activeRunId;
        cursor.chunkIndex = 0;
        cursor.wroteBanner = false;
        cursor.wroteExit = false;
      }

      const banner = bannerById[activeRunId];
      if (!cursor.wroteBanner && banner) {
        cursor.wroteBanner = true;
        term.writeln(`\x1b[90m> ${banner}\x1b[0m`);
      }

      const chunks = chunksById[activeRunId] ?? [];
      while (cursor.chunkIndex < chunks.length) {
        const chunk = chunks[cursor.chunkIndex];
        cursor.chunkIndex += 1;
        if (chunk) {
          term.write(chunk);
        }
      }

      const exitCode = exitById[activeRunId];
      if (!cursor.wroteExit && exitCode !== undefined) {
        cursor.wroteExit = true;
        const messages = getMessages(useSettingsStore.getState().locale);
        term.writeln(`\r\n\x1b[90m[${messages.runner.exitedBanner(exitCode)}]\x1b[0m`);
      }
    }, [activeRunId, bannerById, chunksById, clearNonce, exitById]);

    return (
      <div
        data-testid="run-terminal-container"
        className={`h-full w-full overflow-hidden bg-[var(--pc-bg-sidebar)] px-2 py-1 ${visible ? "block" : "hidden"}`}
      >
        <div ref={containerRef} className="h-full w-full" />
      </div>
    );
  },
);
