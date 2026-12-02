import type { DiagnosticItem, DiagnosticSeverity } from "@picode/protocol";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, RotateCw } from "lucide-react";
import { useMemo } from "react";
import { useI18n } from "../../i18n";
import {
  type DiagnosticsSeverityFilter,
  useDiagnosticsStore,
} from "../../stores/diagnostics-store";
import { useWorkspaceStore } from "../../stores/workspace-store";

function renderSeverityIcon(severity: DiagnosticSeverity) {
  if (severity === "error") {
    return <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--pc-danger)]" />;
  }
  if (severity === "warning") {
    return <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--pc-warn-text)]" />;
  }
  return <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />;
}

function matchesSeverityFilter(
  severity: DiagnosticSeverity,
  filter: DiagnosticsSeverityFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "info") return severity === "info" || severity === "hint";
  return severity === filter;
}

export function ProblemsView() {
  const t = useI18n();
  const snapshot = useDiagnosticsStore((s) => s.snapshot);
  const severityFilter = useDiagnosticsStore((s) => s.severityFilter);
  const setSeverityFilter = useDiagnosticsStore((s) => s.setSeverityFilter);
  const runChecks = useDiagnosticsStore((s) => s.runChecks);
  const lastError = useDiagnosticsStore((s) => s.lastError);
  const workspace = useWorkspaceStore((s) => s.workspace);
  const revealLocation = useWorkspaceStore((s) => s.revealLocation);

  const filteredItems = useMemo(
    () => snapshot.items.filter((item) => matchesSeverityFilter(item.severity, severityFilter)),
    [snapshot.items, severityFilter],
  );

  const filterButtons: Array<{
    key: DiagnosticsSeverityFilter;
    label: string;
    count: number;
  }> = [
    { key: "all", label: t.panel.filterAll, count: snapshot.summary.total },
    { key: "error", label: t.panel.filterErrors, count: snapshot.summary.errors },
    { key: "warning", label: t.panel.filterWarnings, count: snapshot.summary.warnings },
    { key: "info", label: t.panel.filterInfo, count: snapshot.summary.infos },
  ];

  const handleOpenDiagnostic = (item: DiagnosticItem) => {
    void revealLocation(item.file, item.line, item.column);
  };

  return (
    <div
      data-testid="problems-container"
      className="flex h-full w-full flex-col bg-[var(--pc-bg-sidebar)] text-xs text-[var(--pc-text)]"
    >
      <div className="flex h-7 shrink-0 items-center justify-between border-b border-[var(--pc-border)] px-3">
        <div className="flex items-center gap-1">
          {filterButtons.map((btn) => {
            const active = severityFilter === btn.key;
            return (
              <button
                key={btn.key}
                type="button"
                data-testid={`problems-filter-${btn.key}`}
                onClick={() => setSeverityFilter(btn.key)}
                className={`flex items-center gap-1 rounded-[2px] px-2 py-0.5 text-[11px] transition-colors ${
                  active
                    ? "bg-[var(--pc-bg-active)] text-[var(--pc-text-bright)]"
                    : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text)]"
                }`}
              >
                <span>{btn.label}</span>
                <span className="text-[10px] opacity-80">{btn.count}</span>
              </button>
            );
          })}
          {snapshot.running && (
            <span className="ml-2 text-[11px] text-[var(--pc-text-muted)]">{t.panel.checking}</span>
          )}
        </div>

        <button
          type="button"
          data-testid="problems-run-btn"
          disabled={!workspace || snapshot.running}
          onClick={() => void runChecks()}
          title={t.panel.runChecks}
          className="flex items-center gap-1 rounded-[2px] px-2 py-0.5 text-[11px] text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCw className={`h-3 w-3 ${snapshot.running ? "animate-spin" : ""}`} />
          <span>{t.panel.runChecks}</span>
        </button>
      </div>

      {(lastError || snapshot.checkerErrors.length > 0) && (
        <div
          data-testid="problems-checker-errors"
          className="border-b border-[var(--pc-warn-border)] bg-[var(--pc-warn-bg)] px-3 py-1 text-[11px] text-[var(--pc-warn-text)]"
        >
          {lastError ?? snapshot.checkerErrors.join(" | ")}
        </div>
      )}

      {filteredItems.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-xs text-[var(--pc-text-muted)]">
          <CheckCircle2 className="h-5 w-5 text-[var(--pc-text-muted)] opacity-60" />
          <p>{snapshot.summary.total > 0 ? t.panel.noFilteredProblems : t.panel.noProblems}</p>
        </div>
      ) : (
        <div data-testid="problems-list" className="min-h-0 flex-1 overflow-y-auto py-1">
          {filteredItems.map((item) => {
            const firstLine = item.message.split(/\r?\n/)[0] ?? item.message;
            const badgeText =
              item.code !== undefined ? `${item.source}(${item.code})` : item.source;
            return (
              <button
                key={item.id}
                type="button"
                data-testid="problem-item"
                data-severity={item.severity}
                data-file={item.file}
                data-line={item.line}
                data-column={item.column}
                title={item.message}
                onClick={() => handleOpenDiagnostic(item)}
                className="flex w-full items-start gap-2 px-3 py-1 text-left transition-colors hover:bg-[var(--pc-bg-hover)]"
              >
                {renderSeverityIcon(item.severity)}
                <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--pc-text)]">
                  {firstLine}
                </span>
                <span className="shrink-0 rounded-[2px] bg-[var(--pc-bg-surface)] px-1.5 py-0 text-[10px] text-[var(--pc-text-muted)]">
                  {badgeText}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-[var(--pc-text-muted)]">
                  {item.file}:{item.line}:{item.column}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
