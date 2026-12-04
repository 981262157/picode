import type { TerminalInfo } from "@picode/protocol";
import { Eraser, RotateCw, Square, Trash2, X } from "lucide-react";
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { useDiagnosticsStore } from "../../stores/diagnostics-store";
import { useRunStore } from "../../stores/run-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import type { RunTerminalViewHandle } from "../terminal/RunTerminalView";
import type { TerminalViewHandle } from "../terminal/TerminalView";

const TerminalView = lazy(() =>
  import("../terminal/TerminalView").then((m) => ({ default: m.TerminalView })),
);
const RunTerminalView = lazy(() =>
  import("../terminal/RunTerminalView").then((m) => ({ default: m.RunTerminalView })),
);
const ProblemsView = lazy(() =>
  import("../terminal/ProblemsView").then((m) => ({ default: m.ProblemsView })),
);
const InsightsView = lazy(() =>
  import("../insights/InsightsView").then((m) => ({ default: m.InsightsView })),
);

export function BottomPanel() {
  const t = useI18n();
  const terminalRef = useRef<TerminalViewHandle | null>(null);
  const runTerminalRef = useRef<RunTerminalViewHandle | null>(null);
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

  const hasRunSession = useRunStore((s) => s.hasRunSession);
  const activeTerminalSession = useRunStore((s) => s.activeTerminalSession);
  const setActiveTerminalSession = useRunStore((s) => s.setActiveTerminalSession);
  const runStatus = useRunStore((s) => s.status);
  const activeRunLabel = useRunStore((s) => s.activeLabel);
  const lastExitCode = useRunStore((s) => s.lastExitCode);
  const rerunLastTarget = useRunStore((s) => s.rerunLastTarget);
  const stopRun = useRunStore((s) => s.stopRun);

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

          <button
            type="button"
            data-testid="panel-tab-insights"
            onClick={() => setBottomPanelTab("insights")}
            className={`border-b py-1.5 text-[11px] font-medium uppercase tracking-wide transition-colors ${
              bottomPanelTab === "insights"
                ? "border-[var(--pc-accent)] text-[var(--pc-text-bright)]"
                : "border-transparent text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
            }`}
          >
            {t.panel.insights}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {bottomPanelTab === "terminal" && (
            <>
              {hasRunSession && (
                <div className="mr-2 flex items-center gap-1 rounded-[2px] bg-[var(--pc-bg-editor)] p-0.5">
                  <button
                    type="button"
                    data-testid="terminal-session-shell"
                    onClick={() => {
                      setActiveTerminalSession("shell");
                      setTimeout(() => terminalRef.current?.focus(), 0);
                    }}
                    className={`rounded-[2px] px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                      activeTerminalSession === "shell"
                        ? "bg-[var(--pc-bg-active)] text-[var(--pc-text-bright)]"
                        : "text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
                    }`}
                  >
                    {t.runner.shellTab}
                  </button>
                  <button
                    type="button"
                    data-testid="terminal-session-run"
                    onClick={() => {
                      setActiveTerminalSession("run");
                      setTimeout(() => runTerminalRef.current?.focus(), 0);
                    }}
                    className={`flex items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                      activeTerminalSession === "run"
                        ? "bg-[var(--pc-bg-active)] text-[var(--pc-text-bright)]"
                        : "text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
                    }`}
                  >
                    <span>{t.runner.runTab}</span>
                    {runStatus === "running" && (
                      <span
                        data-testid="run-running-dot"
                        className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--pc-success)]"
                      />
                    )}
                  </button>
                </div>
              )}

              {activeTerminalSession === "run" && hasRunSession ? (
                <>
                  <span className="mr-1 flex max-w-52 items-center gap-1.5 truncate text-[11px] text-[var(--pc-text-muted)]">
                    {activeRunLabel && <span className="truncate">{activeRunLabel}</span>}
                    {runStatus === "running" ? (
                      <span className="shrink-0 text-[var(--pc-success)]">{t.runner.running}</span>
                    ) : (
                      lastExitCode !== null && (
                        <span
                          data-testid="run-exit-badge"
                          data-exit-code={String(lastExitCode)}
                          className={`shrink-0 ${
                            lastExitCode === 0
                              ? "text-[var(--pc-success)]"
                              : "text-[var(--pc-danger)]"
                          }`}
                        >
                          {t.runner.exitedBadge(lastExitCode)}
                        </span>
                      )
                    )}
                  </span>
                  <button
                    type="button"
                    title={t.runner.clearOutput}
                    data-testid="run-clear-btn"
                    onClick={() => runTerminalRef.current?.clear()}
                    className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title={t.runner.rerun}
                    data-testid="run-rerun-btn"
                    onClick={() => void rerunLastTarget()}
                    className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  {runStatus === "running" && (
                    <button
                      type="button"
                      title={t.runner.stopTooltip}
                      data-testid="run-panel-stop-btn"
                      onClick={() => void stopRun()}
                      className="rounded p-1 text-[var(--pc-danger)] hover:bg-[var(--pc-bg-hover)]"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                    </button>
                  )}
                </>
              ) : (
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
            visible={
              bottomPanelTab === "terminal" && (!hasRunSession || activeTerminalSession === "shell")
            }
            onStatusChange={handleStatusChange}
          />
          {hasRunSession && (
            <RunTerminalView
              ref={runTerminalRef}
              visible={bottomPanelTab === "terminal" && activeTerminalSession === "run"}
            />
          )}
          {bottomPanelTab === "problems" && <ProblemsView />}
          {bottomPanelTab === "insights" && <InsightsView />}
        </Suspense>
      </div>
    </section>
  );
}
