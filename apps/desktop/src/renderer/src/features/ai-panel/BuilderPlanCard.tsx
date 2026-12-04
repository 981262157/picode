import type { BuilderStateSnapshot } from "@picode/protocol";
import { AlertCircle, CheckCircle2, Circle, Loader2, Square, Wrench } from "lucide-react";
import { useI18n } from "../../i18n";

interface BuilderPlanCardProps {
  builderState: BuilderStateSnapshot;
  onStop: () => void;
}

export function BuilderPlanCard({ builderState, onStop }: BuilderPlanCardProps) {
  const t = useI18n();
  if (builderState.status === "idle") return null;

  const statusText = (() => {
    switch (builderState.status) {
      case "planning":
        return t.builder.statusPlanning;
      case "executing":
        return t.builder.statusExecuting;
      case "verifying":
        return t.builder.statusVerifying;
      case "healing":
        return t.builder.statusHealing(builderState.iteration, builderState.maxIterations);
      case "completed":
        return t.builder.statusCompleted;
      case "stopped":
        return t.builder.statusStopped;
      case "failed":
        return t.builder.statusFailed;
      default:
        return "";
    }
  })();

  const statusPillClass =
    builderState.status === "completed"
      ? "bg-[var(--pc-success-bg)] text-[var(--pc-success)]"
      : builderState.status === "failed"
        ? "bg-[var(--pc-danger-bg)] text-[var(--pc-danger-text)]"
        : builderState.status === "healing"
          ? "bg-[var(--pc-warn-bg)] text-[var(--pc-warn-text)]"
          : "bg-[var(--pc-bg-active)] text-[var(--pc-accent)]";

  return (
    <div
      data-testid="builder-plan-card"
      data-status={builderState.status}
      className="border-b border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-3 py-2 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Wrench className="h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
          <span className="truncate text-[11px] font-medium text-[var(--pc-text-bright)]">
            {t.builder.title}
          </span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${statusPillClass}`}
          >
            {statusText}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="font-mono text-[10px] text-[var(--pc-text-muted)]">
            {builderState.iteration}/{builderState.maxIterations}
          </span>
          {builderState.active && (
            <button
              type="button"
              data-testid="builder-stop-btn"
              onClick={onStop}
              className="flex items-center gap-1 rounded-[3px] bg-[var(--pc-danger-btn)] px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-[var(--pc-danger-btn-hover)]"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              <span>{t.chat.stop}</span>
            </button>
          )}
        </div>
      </div>

      {builderState.planSteps.length > 0 && (
        <ul className="mt-2 space-y-1">
          {builderState.planSteps.map((step) => (
            <li key={step.id} className="flex items-start gap-1.5 text-[11px]">
              {step.status === "done" ? (
                <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-[var(--pc-success)]" />
              ) : step.status === "in_progress" ? (
                <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin text-[var(--pc-accent)]" />
              ) : step.status === "failed" ? (
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-[var(--pc-danger-text)]" />
              ) : (
                <Circle className="mt-0.5 h-3 w-3 shrink-0 text-[var(--pc-text-muted)]" />
              )}
              <span
                className={
                  step.status === "done" ? "text-[var(--pc-text-muted)]" : "text-[var(--pc-text)]"
                }
              >
                {step.title}
              </span>
            </li>
          ))}
        </ul>
      )}

      {builderState.summary && (
        <p className="mt-1.5 text-[10px] leading-snug text-[var(--pc-text-muted)]">
          {builderState.summary}
        </p>
      )}
    </div>
  );
}
