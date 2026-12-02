import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  Wrench,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n";
import type { ChatToolCall } from "../../stores/chat-store";

export function ToolCallCard({ tool }: { tool: ChatToolCall }) {
  const t = useI18n();
  const [expanded, setExpanded] = useState(tool.status === "blocked" || tool.status === "error");

  const statusBadge = (() => {
    switch (tool.status) {
      case "running":
        return (
          <span className="inline-flex items-center gap-1 text-[10px] text-[var(--pc-accent)]">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>{t.chat.toolRunning}</span>
          </span>
        );
      case "blocked":
        return (
          <span className="inline-flex items-center gap-1 text-[10px] text-[var(--pc-danger-text)]">
            <ShieldAlert className="h-3 w-3" />
            <span>{t.chat.toolBlocked}</span>
          </span>
        );
      case "error":
        return (
          <span className="inline-flex items-center gap-1 text-[10px] text-[var(--pc-danger-text)]">
            <XCircle className="h-3 w-3" />
            <span>{t.chat.toolError}</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 text-[10px] text-[var(--pc-success)]">
            <CheckCircle2 className="h-3 w-3" />
            <span>
              {t.chat.toolDone}
              {typeof tool.durationMs === "number" ? ` (${tool.durationMs}ms)` : ""}
            </span>
          </span>
        );
    }
  })();

  return (
    <div
      data-testid="tool-call-card"
      data-toolname={tool.name}
      data-status={tool.status}
      className={`rounded-[4px] border text-xs ${
        tool.status === "blocked" || tool.status === "error"
          ? "border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)]"
          : "border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)]"
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-[var(--pc-bg-hover)]"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />
          )}
          <Wrench className="h-3 w-3 shrink-0 text-[var(--pc-text-muted)]" />
          <span className="font-mono text-[11px] font-medium text-[var(--pc-text-bright)]">
            {tool.name}
          </span>
          {tool.argsPreview && !expanded && (
            <span className="truncate font-mono text-[10px] text-[var(--pc-text-muted)]">
              {tool.argsPreview}
            </span>
          )}
        </div>
        <div className="shrink-0">{statusBadge}</div>
      </button>

      {expanded && (
        <div className="space-y-1.5 border-t border-[var(--pc-border)] px-2.5 py-2 text-[11px]">
          {tool.argsPreview && (
            <div>
              <div className="mb-0.5 text-[10px] font-medium uppercase text-[var(--pc-text-muted)]">
                {t.chat.argsLabel}
              </div>
              <pre className="max-h-24 overflow-auto rounded bg-[var(--pc-bg-sidebar)] p-1.5 font-mono text-[10px] text-[var(--pc-text)]">
                {tool.argsPreview}
              </pre>
            </div>
          )}

          {tool.blockReason && (
            <div>
              <div className="mb-0.5 text-[10px] font-medium uppercase text-[var(--pc-danger-text)]">
                {t.chat.blockedReasonLabel}
              </div>
              <pre className="max-h-24 overflow-auto rounded bg-[var(--pc-bg-sidebar)] p-1.5 font-mono text-[10px] text-[var(--pc-danger-text)]">
                {tool.blockReason}
              </pre>
            </div>
          )}

          {tool.outputPreview && (
            <div>
              <div className="mb-0.5 text-[10px] font-medium uppercase text-[var(--pc-text-muted)]">
                {t.chat.outputLabel}
              </div>
              <pre className="max-h-36 overflow-auto rounded bg-[var(--pc-bg-sidebar)] p-1.5 font-mono text-[10px] text-[var(--pc-text)]">
                {tool.outputPreview}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
