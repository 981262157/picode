import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Globe,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { usePreviewStore } from "../../stores/preview-store";
import { useSettingsStore } from "../../stores/settings-store";

export function PreviewPane() {
  const t = useI18n();
  const snapshot = usePreviewStore((s) => s.snapshot);
  const logsExpanded = usePreviewStore((s) => s.logsExpanded);
  const urlError = usePreviewStore((s) => s.urlError);
  const openUrl = usePreviewStore((s) => s.openUrl);
  const reload = usePreviewStore((s) => s.reload);
  const close = usePreviewStore((s) => s.close);
  const setBounds = usePreviewStore((s) => s.setBounds);
  const clearLogs = usePreviewStore((s) => s.clearLogs);
  const toggleLogsExpanded = usePreviewStore((s) => s.toggleLogsExpanded);
  const sendErrorsToAgent = usePreviewStore((s) => s.sendErrorsToAgent);

  const settingsOpen = useSettingsStore((s) => s.settingsOpen);
  const showOnboarding = useSettingsStore((s) =>
    Boolean(s.settings?.needsOnboarding && !s.settingsOpen),
  );
  const overlayObscuresPreview = settingsOpen || showOnboarding;

  const [urlInput, setUrlInput] = useState(snapshot.url);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setUrlInput(snapshot.url);
  }, [snapshot.url]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;

    const syncBounds = () => {
      const rect = el.getBoundingClientRect();
      const visible =
        snapshot.open && !overlayObscuresPreview && rect.width >= 20 && rect.height >= 20;
      void setBounds({
        x: Math.max(0, Math.round(rect.left)),
        y: Math.max(0, Math.round(rect.top)),
        width: Math.max(0, Math.round(rect.width)),
        height: Math.max(0, Math.round(rect.height)),
        visible,
      });
    };

    syncBounds();
    const observer = new ResizeObserver(syncBounds);
    observer.observe(el);
    window.addEventListener("resize", syncBounds);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncBounds);
      void setBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
    };
  }, [snapshot.open, overlayObscuresPreview, setBounds]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void openUrl(urlInput);
  };

  const hasErrors = snapshot.errorCount > 0 || Boolean(snapshot.loadError);

  return (
    <section
      data-testid="preview-pane"
      className="flex h-full min-h-0 flex-1 flex-col border-l border-[var(--pc-border)] bg-[var(--pc-bg-editor)]"
    >
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-[var(--pc-border)] bg-[var(--pc-bg-titlebar)] px-2">
        <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
        <form onSubmit={handleSubmit} className="flex min-w-0 flex-1 items-center gap-1">
          <input
            type="text"
            data-testid="preview-url-input"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder={t.preview.urlPlaceholder}
            className="h-6 min-w-0 flex-1 rounded-[2px] border border-[var(--pc-border)] bg-[var(--pc-bg-input)] px-2 font-mono text-[11px] text-[var(--pc-text-bright)] focus:border-[var(--pc-border-focus)] focus:outline-none"
          />
          <button
            type="submit"
            data-testid="preview-go-btn"
            className="h-6 shrink-0 rounded-[2px] bg-[var(--pc-accent)] px-2 text-[11px] font-medium text-white hover:bg-[var(--pc-accent-hover)]"
          >
            {t.preview.go}
          </button>
        </form>

        <button
          type="button"
          data-testid="preview-reload-btn"
          onClick={() => void reload()}
          title={t.preview.reload}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${snapshot.loading ? "animate-spin" : ""}`} />
        </button>

        <button
          type="button"
          data-testid="preview-close-btn"
          onClick={() => void close()}
          title={t.preview.close}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {(urlError || snapshot.loadError) && (
        <div
          data-testid="preview-url-error"
          className="flex shrink-0 items-center gap-1.5 border-b border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] px-2.5 py-1 text-[11px] text-[var(--pc-danger-text)]"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{urlError ?? snapshot.loadError}</span>
        </div>
      )}

      <div
        ref={viewportRef}
        data-testid="preview-viewport"
        className="relative flex min-h-0 flex-1 items-center justify-center bg-[#1e1e1e]"
      >
        <span className="select-none text-xs text-[var(--pc-text-muted)]">
          {snapshot.loading ? t.preview.loading : t.preview.sandboxReady}
        </span>
      </div>

      <div className="flex shrink-0 flex-col border-t border-[var(--pc-border)] bg-[var(--pc-bg-sidebar)]">
        <div className="flex h-8 items-center justify-between gap-2 px-2">
          <button
            type="button"
            data-testid="preview-toggle-logs-btn"
            onClick={toggleLogsExpanded}
            className="flex items-center gap-1.5 rounded-[2px] px-1.5 py-0.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
          >
            {logsExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 text-[var(--pc-text-muted)]" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5 text-[var(--pc-text-muted)]" />
            )}
            <span>{t.preview.consoleTitle}</span>
            <span
              data-testid="preview-error-badge"
              className={`rounded-full px-1.5 py-0 text-[10px] font-medium ${
                hasErrors
                  ? "bg-[var(--pc-danger-bg)] text-[var(--pc-danger-text)]"
                  : "bg-[var(--pc-bg-hover)] text-[var(--pc-text-muted)]"
              }`}
            >
              {snapshot.errorCount}
            </span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="preview-fix-errors-btn"
              disabled={!hasErrors && snapshot.logs.length === 0}
              onClick={() => void sendErrorsToAgent()}
              className="flex h-6 items-center gap-1 rounded-[2px] bg-[var(--pc-accent)] px-2 text-[11px] font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Sparkles className="h-3 w-3" />
              <span>{t.preview.fixWithAi}</span>
            </button>
            <button
              type="button"
              data-testid="preview-clear-logs-btn"
              disabled={snapshot.logs.length === 0 && !snapshot.loadError}
              onClick={() => void clearLogs()}
              title={t.preview.clearLogs}
              className="flex h-6 w-6 items-center justify-center rounded-[2px] text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>

        {logsExpanded && (
          <div className="max-h-36 overflow-y-auto border-t border-[var(--pc-border)] bg-[var(--pc-bg-panel)] px-2 py-1 font-mono text-[11px]">
            {snapshot.logs.length === 0 ? (
              <div className="py-2 text-center text-[var(--pc-text-muted)]">{t.preview.noLogs}</div>
            ) : (
              snapshot.logs.map((entry) => (
                <div
                  key={entry.id}
                  data-testid="preview-log-item"
                  data-level={entry.level}
                  className={`flex items-start gap-2 border-b border-[var(--pc-border)]/40 py-1 last:border-b-0 ${
                    entry.level === "error" || entry.level === "network"
                      ? "text-[var(--pc-danger-text)]"
                      : entry.level === "warn"
                        ? "text-[var(--pc-warn-text)]"
                        : "text-[var(--pc-text)]"
                  }`}
                >
                  <span className="shrink-0 uppercase opacity-80">[{entry.level}]</span>
                  <span className="min-w-0 flex-1 break-all">
                    {entry.message}
                    {entry.source && (
                      <span className="ml-1.5 opacity-70">
                        ({entry.source}
                        {entry.lineNumber ? `:${entry.lineNumber}` : ""})
                      </span>
                    )}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </section>
  );
}
