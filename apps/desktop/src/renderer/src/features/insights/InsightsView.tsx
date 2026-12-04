import { Activity, Clock, Cpu, RefreshCw, ShieldCheck, Trash2, Wrench } from "lucide-react";
import { useEffect } from "react";
import { useI18n } from "../../i18n";
import { useInsightsStore } from "../../stores/insights-store";

function formatMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatNumber(n: number): string {
  return n.toLocaleString();
}

export function InsightsView() {
  const t = useI18n();
  const summary = useInsightsStore((s) => s.summary);
  const loading = useInsightsStore((s) => s.loading);
  const selectedRunId = useInsightsStore((s) => s.selectedRunId);
  const hydrate = useInsightsStore((s) => s.hydrate);
  const selectRun = useInsightsStore((s) => s.selectRun);
  const clearTraces = useInsightsStore((s) => s.clearTraces);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const activeRun =
    summary.recentRuns.find((run) => run.runId === selectedRunId) ?? summary.recentRuns[0] ?? null;
  const runSpans = activeRun
    ? summary.recentSpans.filter((span) => span.runId === activeRun.runId)
    : [];
  const totalRunMs = Math.max(1, activeRun?.durationMs ?? 1);

  return (
    <div
      data-testid="insights-view"
      className="flex h-full min-h-0 flex-col bg-[var(--pc-bg-panel)] text-xs text-[var(--pc-text)]"
    >
      <div className="grid shrink-0 grid-cols-5 gap-2 border-b border-[var(--pc-border)] px-3 py-2">
        <div
          data-testid="insights-kpi-runs"
          className="rounded-[3px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-2.5 py-1.5"
        >
          <div className="flex items-center gap-1 text-[10px] text-[var(--pc-text-muted)]">
            <Activity className="h-3 w-3 text-[var(--pc-accent)]" />
            <span>{t.insights.runsKpi}</span>
          </div>
          <div className="mt-0.5 text-sm font-semibold text-[var(--pc-text-bright)]">
            {summary.totalRuns}{" "}
            <span className="text-[10px] font-normal text-[var(--pc-text-muted)]">
              ({summary.successRuns} ok / {summary.errorRuns} err)
            </span>
          </div>
        </div>

        <div
          data-testid="insights-kpi-latency"
          className="rounded-[3px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-2.5 py-1.5"
        >
          <div className="flex items-center gap-1 text-[10px] text-[var(--pc-text-muted)]">
            <Clock className="h-3 w-3 text-[var(--pc-accent)]" />
            <span>{t.insights.latencyKpi}</span>
          </div>
          <div className="mt-0.5 text-sm font-semibold text-[var(--pc-text-bright)]">
            {formatMs(summary.avgTtftMs)}{" "}
            <span className="text-[10px] font-normal text-[var(--pc-text-muted)]">
              / {formatMs(summary.avgDurationMs)}
            </span>
          </div>
        </div>

        <div
          data-testid="insights-kpi-tokens"
          className="rounded-[3px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-2.5 py-1.5"
        >
          <div className="flex items-center gap-1 text-[10px] text-[var(--pc-text-muted)]">
            <Cpu className="h-3 w-3 text-[var(--pc-accent)]" />
            <span>{t.insights.tokensKpi}</span>
          </div>
          <div className="mt-0.5 text-sm font-semibold text-[var(--pc-text-bright)]">
            {formatNumber(summary.totalTokens)}{" "}
            <span className="text-[10px] font-normal text-[var(--pc-text-muted)]">
              (${summary.totalCostUsd.toFixed(4)})
            </span>
          </div>
        </div>

        <div
          data-testid="insights-kpi-tools"
          className="rounded-[3px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-2.5 py-1.5"
        >
          <div className="flex items-center gap-1 text-[10px] text-[var(--pc-text-muted)]">
            <Wrench className="h-3 w-3 text-[var(--pc-success)]" />
            <span>{t.insights.toolsKpi}</span>
          </div>
          <div className="mt-0.5 text-sm font-semibold text-[var(--pc-text-bright)]">
            {summary.toolSuccessRate}%{" "}
            <span className="text-[10px] font-normal text-[var(--pc-text-muted)]">
              ({summary.totalToolCalls})
            </span>
          </div>
        </div>

        <div
          data-testid="insights-kpi-quality"
          className="flex items-center justify-between rounded-[3px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-2.5 py-1.5"
        >
          <div>
            <div className="flex items-center gap-1 text-[10px] text-[var(--pc-text-muted)]">
              <ShieldCheck className="h-3 w-3 text-[var(--pc-success)]" />
              <span>{t.insights.acceptanceKpi}</span>
            </div>
            <div className="mt-0.5 text-sm font-semibold text-[var(--pc-text-bright)]">
              {summary.changesetAcceptanceRate}%{" "}
              <span className="text-[10px] font-normal text-[var(--pc-text-muted)]">
                ({summary.builderHealSuccesses}/{summary.builderHealAttempts} heal)
              </span>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <button
              type="button"
              data-testid="insights-refresh-btn"
              title={t.insights.refresh}
              disabled={loading}
              onClick={() => void hydrate()}
              className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              data-testid="insights-clear-btn"
              title={t.insights.clear}
              disabled={loading || summary.totalRuns === 0}
              onClick={() => void clearTraces()}
              className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-danger)] disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="w-[42%] min-w-[240px] overflow-y-auto border-r border-[var(--pc-border)] p-2">
          {summary.recentRuns.length === 0 ? (
            <div className="py-6 text-center text-[var(--pc-text-muted)]">{t.insights.empty}</div>
          ) : (
            <div className="space-y-1">
              {summary.recentRuns.map((run) => {
                const isSelected = activeRun?.runId === run.runId;
                return (
                  <button
                    key={run.runId}
                    type="button"
                    data-testid="insights-run-item"
                    onClick={() => selectRun(run.runId)}
                    className={`w-full rounded-[3px] border px-2.5 py-1.5 text-left transition-colors ${
                      isSelected
                        ? "border-[var(--pc-accent)] bg-[var(--pc-bg-active)]"
                        : "border-[var(--pc-border)] bg-[var(--pc-bg-surface)] hover:bg-[var(--pc-bg-hover)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="rounded-[2px] bg-[var(--pc-bg-hover)] px-1 py-0 font-mono text-[10px] uppercase text-[var(--pc-accent)]">
                          {run.mode}
                        </span>
                        <span className="truncate font-medium text-[var(--pc-text-bright)]">
                          {run.modelId}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-[10px] ${
                          run.status === "success"
                            ? "text-[var(--pc-success)]"
                            : run.status === "error"
                              ? "text-[var(--pc-danger)]"
                              : "text-[var(--pc-warn-text)]"
                        }`}
                      >
                        {formatMs(run.durationMs)}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--pc-text-muted)]">
                      {run.promptPreview || t.insights.noPrompt}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div data-testid="insights-waterfall" className="flex-1 overflow-y-auto p-3">
          {!activeRun ? (
            <div className="py-6 text-center text-[var(--pc-text-muted)]">
              {t.insights.selectRunHint}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--pc-border)] pb-1.5">
                <div>
                  <div className="font-medium text-[var(--pc-text-bright)]">
                    {activeRun.provider} / {activeRun.modelId}
                  </div>
                  <div className="text-[11px] text-[var(--pc-text-muted)]">
                    {activeRun.promptPreview}
                  </div>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--pc-text-muted)]">
                  <span>TTFT: {formatMs(activeRun.ttftMs)}</span>
                  <span>
                    Tokens: {formatNumber(activeRun.inputTokens)} in /{" "}
                    {formatNumber(activeRun.outputTokens)} out
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="w-28 shrink-0 truncate font-mono text-[var(--pc-text-bright)]">
                    {activeRun.mode} turn
                  </span>
                  <div className="relative h-4 flex-1 rounded-[2px] bg-[var(--pc-bg-surface)]">
                    <div
                      className="h-full rounded-[2px] bg-[var(--pc-accent)]/70"
                      style={{ width: "100%" }}
                    />
                  </div>
                  <span className="w-16 shrink-0 text-right font-mono text-[10px] text-[var(--pc-text-muted)]">
                    {formatMs(activeRun.durationMs)}
                  </span>
                </div>

                {runSpans.map((span) => {
                  const offsetPct = Math.max(
                    0,
                    Math.min(95, ((span.startedAt - activeRun.startedAt) / totalRunMs) * 100),
                  );
                  const widthPct = Math.max(
                    4,
                    Math.min(100 - offsetPct, ((span.durationMs ?? 10) / totalRunMs) * 100),
                  );
                  return (
                    <div
                      key={span.spanId}
                      data-testid="insights-span-row"
                      className="flex items-center gap-2 text-[11px]"
                    >
                      <span
                        title={span.summary}
                        className="w-28 shrink-0 truncate font-mono text-[var(--pc-text)]"
                      >
                        {span.name}
                      </span>
                      <div className="relative h-4 flex-1 rounded-[2px] bg-[var(--pc-bg-surface)]">
                        <div
                          className={`absolute top-0 bottom-0 rounded-[2px] ${
                            span.status === "error" || span.status === "blocked"
                              ? "bg-[var(--pc-danger-btn)]/85"
                              : "bg-[var(--pc-success)]/80"
                          }`}
                          style={{ left: `${offsetPct}%`, width: `${widthPct}%` }}
                        />
                      </div>
                      <span className="w-16 shrink-0 text-right font-mono text-[10px] text-[var(--pc-text-muted)]">
                        {formatMs(span.durationMs)}
                      </span>
                    </div>
                  );
                })}
              </div>

              {activeRun.errorMessage && (
                <div className="rounded-[2px] border border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] px-2 py-1 font-mono text-[11px] text-[var(--pc-danger-text)]">
                  {activeRun.errorMessage}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
