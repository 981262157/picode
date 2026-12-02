import type { TerminalInfo } from "@picode/protocol";
import { Eraser, RotateCw, Trash2, X } from "lucide-react";
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { useDiagnosticsStore } from "../../stores/diagnostics-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import type { TerminalViewHandle } from "../terminal/TerminalView";

const TerminalView = lazy(() =>
  import("../terminal/TerminalView").then((m) => ({ default: m.TerminalView })),
);
const ProblemsView = lazy(() =>
  import("../terminal/ProblemsView").then((m) => ({ default: m.ProblemsView })),
);

export function BottomPanel() {
  const t = useI18n();
  const terminalRef = useRef<TerminalViewHandle | null>(null);
  const [termStatus, setTermStatus] = useState<{
    info: TerminalInfo | null;
    exitedCode: number | null;
  }>({ info: null, exitedCode: null });

  const bottomPanelVisible = useWorkspaceStore((s) => s.bottomPanelVisible);
  const bottomPanelTab = useWorkspaceStore((s) => s.bottomPanelTab);
  const bottomPanelHeight = useWorkspaceStore((s) => s.bottomPanelHeight);
  const setBottomPanelTab = useWorkspaceStore((s) => s.setBottomPanelTab);
  const toggleBottomPanel = useWorkspaceStore((s) => s.toggleBottomPanel);
  const setBottomPanelHeight = useWorkspaceStore((s) => s.setBottomPanelHeight);
  const workspace = useWorkspaceStore((s) => s.workspace);

  const diagnosticsSummary = useDiagnosticsStore((s) => s.snapshot.summary);
  const diagnosticsRunning = useDiagnosticsStore((s) => s.snapshot.running);
  const runChecks = useDiagnosticsStore((s) => s.runChecks);

  const handleStatusChange = useCallback(
    (status: { info: TerminalInfo | null; exitedCode: number | null }) => {
      setTermStatus(status);
    },
    [],
  );

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = bottomPanelHeight;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = startY - moveEvent.clientY;
      setBottomPanelHeight(startHeight + delta);
    };

    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  if (!bottomPanelVisible) return null;

  return (
    <section
      data-testid="bottom-panel"
      style={{ height: `${bottomPanelHeight}px` }}
      className="flex shrink-0 flex-col border-t border-[var(--pc-border)] bg-[var(--pc-bg-titlebar)]"
    >
      <hr
        aria-orientation="horizontal"
        aria-valuenow={bottomPanelHeight}
        aria-valuemin={120}
        aria-valuemax={520}
        onMouseDown={startResize}
        className="m-0 h-1 w-full cursor-ns-resize border-0 bg-transparent transition-colors hover:bg-[var(--pc-accent)]"
      />

      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--pc-border)] px-3 text-xs select-none">
        <div className="flex items-center gap-4">
          <button
            type="button"
            data-testid="panel-tab-terminal"
            onClick={() => {
              setBottomPanelTab("terminal");
              setTimeout(() => terminalRef.current?.focus(), 0);
            }}
            className={`border-b py-1.5 text-[11px] font-medium uppercase tracking-wide transition-colors ${
              bottomPanelTab === "terminal"
                ? "border-[var(--pc-accent)] text-[var(--pc-text-bright)]"
                : "border-transparent text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
            }`}
          >
            {t.panel.terminal}
          </button>

          <button
            type="button"
            data-testid="panel-tab-problems"
            onClick={() => setBottomPanelTab("problems")}
            className={`flex items-center gap-1.5 border-b py-1.5 text-[11px] font-medium uppercase tracking-wide transition-colors ${
              bottomPanelTab === "problems"
                ? "border-[var(--pc-accent)] text-[var(--pc-text-bright)]"
                : "border-transparent text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
            }`}
          >
            <span>{t.panel.problems}</span>
            <span
              data-testid="problems-count-badge"
              className={`rounded-full px-1.5 py-0 text-[10px] ${
                diagnosticsSummary.errors > 0
                  ? "bg-[var(--pc-danger-bg)] text-[var(--pc-danger-text)]"
                  : diagnosticsSummary.warnings > 0
                    ? "bg-[var(--pc-warn-bg)] text-[var(--pc-warn-text)]"
                    : "bg-[var(--pc-bg-active)] text-[var(--pc-text)]"
              }`}
            >
              {diagnosticsSummary.total}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {bottomPanelTab === "terminal" && (
            <>
              <span className="mr-1 text-[11px] text-[var(--pc-text-muted)]">
                {termStatus.info
                  ? `${termStatus.info.shell}`
                  : termStatus.exitedCode !== null
                    ? `exited (${termStatus.exitedCode})`
                    : t.panel.startingShell}
              </span>
              <button
                type="button"
                title={t.panel.clear}
                data-testid="terminal-clear-btn"
                onClick={() => terminalRef.current?.clear()}
                className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
              >
                <Eraser className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title={t.panel.restart}
                data-testid="terminal-restart-btn"
                onClick={() => terminalRef.current?.restart()}
                className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title={t.panel.kill}
                data-testid="terminal-kill-btn"
                onClick={() => terminalRef.current?.kill()}
                className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {bottomPanelTab === "problems" && (
            <button
              type="button"
              title={t.panel.runChecks}
              data-testid="problems-header-run-btn"
              disabled={!workspace || diagnosticsRunning}
              onClick={() => void runChecks()}
              className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RotateCw className={`h-3.5 w-3.5 ${diagnosticsRunning ? "animate-spin" : ""}`} />
            </button>
          )}

          <button
            type="button"
            title={`${t.panel.close} (Ctrl+\`)`}
            onClick={toggleBottomPanel}
            className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <Suspense fallback={null}>
          <TerminalView
            ref={terminalRef}
            visible={bottomPanelTab === "terminal"}
            onStatusChange={handleStatusChange}
          />
          {bottomPanelTab === "problems" && <ProblemsView />}
        </Suspense>
      </div>
    </section>
  );
}
