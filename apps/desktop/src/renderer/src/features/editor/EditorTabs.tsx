import {
  ChevronDown,
  File,
  FileCode2,
  FileText,
  Globe,
  Play,
  Save,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { usePreviewStore } from "../../stores/preview-store";
import { useRunStore } from "../../stores/run-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { evaluateTabRunEligibility } from "./run-resolver";

function renderTabIcon(relPath: string) {
  const lower = relPath.toLowerCase();
  if (
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx") ||
    lower.endsWith(".js") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".json")
  ) {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#519aba]" />;
  }
  if (lower.endsWith(".md") || lower.endsWith(".txt")) {
    return <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />;
  }
  return <File className="h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />;
}

function getFileName(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx === -1 ? relPath : relPath.slice(idx + 1);
}

export function EditorTabs() {
  const t = useI18n();
  const workspace = useWorkspaceStore((s) => s.workspace);
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const tabsByPath = useWorkspaceStore((s) => s.tabsByPath);
  const activeTabPath = useWorkspaceStore((s) => s.activeTabPath);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const closeTab = useWorkspaceStore((s) => s.closeTab);
  const saveTab = useWorkspaceStore((s) => s.saveTab);
  const saveAllTabs = useWorkspaceStore((s) => s.saveAllTabs);

  const runStatus = useRunStore((s) => s.status);
  const runOptions = useRunStore((s) => s.options);
  const runError = useRunStore((s) => s.runError);
  const runActiveFile = useRunStore((s) => s.runActiveFile);
  const runProjectScript = useRunStore((s) => s.runProjectScript);
  const stopRun = useRunStore((s) => s.stopRun);
  const hydrateRunOptions = useRunStore((s) => s.hydrateRunOptions);
  const clearRunError = useRunStore((s) => s.clearRunError);

  const previewOpen = usePreviewStore((s) => s.snapshot.open);
  const previewErrorCount = usePreviewStore((s) => s.snapshot.errorCount);
  const togglePreview = usePreviewStore((s) => s.toggleOpen);

  const [confirmClosePath, setConfirmClosePath] = useState<string | null>(null);
  const [runMenuOpen, setRunMenuOpen] = useState(false);
  const runMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!runMenuOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (runMenuRef.current && !runMenuRef.current.contains(event.target as Node)) {
        setRunMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setRunMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [runMenuOpen]);

  if (openTabs.length === 0 && !previewOpen) return null;

  const dirtyCount = openTabs.filter((p) => tabsByPath[p]?.isDirty).length;
  const activeTab = activeTabPath ? (tabsByPath[activeTabPath] ?? null) : null;
  const activeEligibility = evaluateTabRunEligibility(activeTab, t);
  const isRunning = runStatus === "running";

  const handleCloseClick = (relPath: string) => {
    const closed = closeTab(relPath);
    if (!closed) {
      setActiveTab(relPath);
      setConfirmClosePath(relPath);
    }
  };

  return (
    <div className="flex flex-col border-b border-[var(--pc-border)] bg-[var(--pc-bg-titlebar)]">
      <div className="flex h-[35px] items-center justify-between">
        <div
          role="tablist"
          aria-label={t.tabs.openFilesLabel}
          className="flex min-w-0 flex-1 items-center overflow-x-auto"
        >
          {openTabs.map((relPath) => {
            const tab = tabsByPath[relPath];
            if (!tab) return null;
            const isActive = relPath === activeTabPath;

            return (
              <div
                key={relPath}
                data-testid="editor-tab"
                data-relpath={relPath}
                data-dirty={tab.isDirty ? "true" : "false"}
                className={`group flex h-[35px] max-w-52 shrink-0 items-center border-r border-[var(--pc-border)] border-t text-xs transition-colors ${
                  isActive
                    ? "border-t-[var(--pc-accent)] bg-[var(--pc-bg-editor)] text-[var(--pc-text-bright)]"
                    : "border-t-transparent bg-[var(--pc-bg-titlebar)] text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-surface)] hover:text-[var(--pc-text)]"
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  title={relPath}
                  onClick={() => setActiveTab(relPath)}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      handleCloseClick(relPath);
                    }
                  }}
                  className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2.5 text-left"
                >
                  {renderTabIcon(relPath)}
                  <span
                    className={`truncate ${
                      tab.deletedExternally ? "line-through text-[var(--pc-danger)]" : ""
                    }`}
                  >
                    {getFileName(relPath)}
                  </span>
                </button>

                <button
                  type="button"
                  aria-label={`Close ${relPath}`}
                  data-testid="close-tab-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCloseClick(relPath);
                  }}
                  className="mr-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-[var(--pc-bg-active)]"
                >
                  {tab.isDirty ? (
                    <>
                      <span
                        data-testid="dirty-dot"
                        className="h-2 w-2 rounded-full bg-[var(--pc-dirty)] group-hover:hidden"
                        title={t.tabs.unsavedTooltip}
                      />
                      <X className="hidden h-3 w-3 text-[var(--pc-text)] group-hover:block" />
                    </>
                  ) : (
                    <X className="h-3 w-3 text-[var(--pc-text-muted)] opacity-75 group-hover:text-[var(--pc-text)] group-hover:opacity-100" />
                  )}
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1 pr-2">
          {dirtyCount > 1 && (
            <button
              type="button"
              title={t.tabs.saveAllTitle}
              onClick={() => void saveAllTabs()}
              className="flex shrink-0 items-center gap-1 rounded-[2px] bg-[var(--pc-bg-hover)] px-2 py-1 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-active)] hover:text-[var(--pc-text-bright)]"
            >
              <Save className="h-3 w-3 text-[var(--pc-accent)]" />
              <span>
                {t.tabs.saveAllButton} ({dirtyCount})
              </span>
            </button>
          )}

          <div
            ref={runMenuRef}
            data-testid="editor-run-controls"
            className="relative flex items-center"
          >
            <button
              type="button"
              data-testid="run-active-btn"
              data-running={isRunning ? "true" : "false"}
              disabled={!isRunning && !activeEligibility.runnable}
              title={
                isRunning
                  ? t.runner.stopTooltip
                  : activeEligibility.runnable
                    ? `${t.runner.runTooltip} (${activeTabPath})`
                    : (activeEligibility.reason ?? t.runner.runTooltip)
              }
              onClick={() => {
                setRunMenuOpen(false);
                if (isRunning) {
                  void stopRun();
                } else {
                  void runActiveFile();
                }
              }}
              className={`flex h-6 items-center gap-1 rounded-l-[2px] border border-[var(--pc-border)] px-2 text-[11px] font-medium transition-colors ${
                isRunning
                  ? "bg-[var(--pc-danger-btn)] text-white hover:bg-[var(--pc-danger-btn-hover)]"
                  : activeEligibility.runnable
                    ? "bg-[var(--pc-bg-hover)] text-[var(--pc-text-bright)] hover:bg-[var(--pc-bg-active)]"
                    : "cursor-not-allowed bg-[var(--pc-bg-surface)] text-[var(--pc-text-muted)] opacity-55"
              }`}
            >
              {isRunning ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  <span>{t.runner.stop}</span>
                </>
              ) : (
                <>
                  <Play
                    className={`h-3 w-3 fill-current ${
                      activeEligibility.runnable
                        ? "text-[var(--pc-success)]"
                        : "text-[var(--pc-text-muted)]"
                    }`}
                  />
                  <span>{t.runner.run}</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="run-menu-btn"
              aria-label={t.runner.moreActions}
              aria-expanded={runMenuOpen}
              disabled={!workspace}
              title={t.runner.moreActions}
              onClick={() => {
                const next = !runMenuOpen;
                setRunMenuOpen(next);
                if (next) {
                  void hydrateRunOptions();
                }
              }}
              className="flex h-6 items-center justify-center rounded-r-[2px] border border-l-0 border-[var(--pc-border)] bg-[var(--pc-bg-hover)] px-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-active)] hover:text-[var(--pc-text-bright)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ChevronDown className="h-3 w-3" />
            </button>

            {runMenuOpen && (
              <div
                data-testid="run-menu-dropdown"
                className="absolute top-7 right-0 z-30 min-w-60 max-w-80 rounded-[3px] border border-[var(--pc-border)] bg-[var(--pc-bg-sidebar)] py-1 shadow-lg"
              >
                <button
                  type="button"
                  data-testid="run-menu-active-file"
                  disabled={!activeEligibility.runnable}
                  onClick={() => {
                    setRunMenuOpen(false);
                    void runActiveFile();
                  }}
                  className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Play className="h-3 w-3 shrink-0 fill-current text-[var(--pc-success)]" />
                    <span className="truncate">
                      {t.runner.runActiveFile}
                      {activeTabPath ? ` (${getFileName(activeTabPath)})` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-[var(--pc-text-muted)]">
                    F5
                  </span>
                </button>
                {!activeEligibility.runnable && activeEligibility.reason && (
                  <div className="px-2.5 pb-1 text-[10px] text-[var(--pc-text-muted)]">
                    {activeEligibility.reason}
                  </div>
                )}

                <div className="my-1 border-t border-[var(--pc-border)]" />
                <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-[var(--pc-text-muted)]">
                  {t.runner.projectScripts}
                </div>

                {runOptions.scripts.length === 0 ? (
                  <div className="px-2.5 py-1 text-[11px] text-[var(--pc-text-muted)]">
                    {t.runner.noScripts}
                  </div>
                ) : (
                  <div className="max-h-52 overflow-y-auto">
                    {runOptions.scripts.map((script) => (
                      <button
                        key={script.name}
                        type="button"
                        data-testid="run-script-item"
                        data-script={script.name}
                        onClick={() => {
                          setRunMenuOpen(false);
                          void runProjectScript(script.name);
                        }}
                        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Terminal className="h-3 w-3 shrink-0 text-[var(--pc-accent)]" />
                          <span className="truncate font-mono text-[11px] font-medium text-[var(--pc-text-bright)]">
                            {runOptions.packageManager} run {script.name}
                          </span>
                        </span>
                        <span className="max-w-28 truncate font-mono text-[10px] text-[var(--pc-text-muted)]">
                          {script.command}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="toggle-preview-btn"
            aria-pressed={previewOpen}
            title={t.preview.buttonTooltip}
            onClick={() => void togglePreview()}
            className={`flex h-6 shrink-0 items-center gap-1 rounded-[2px] border px-2 text-[11px] font-medium transition-colors ${
              previewOpen
                ? "border-[var(--pc-accent)] bg-[var(--pc-accent)]/15 text-[var(--pc-text-bright)]"
                : "border-[var(--pc-border)] bg-[var(--pc-bg-hover)] text-[var(--pc-text)] hover:bg-[var(--pc-bg-active)] hover:text-[var(--pc-text-bright)]"
            }`}
          >
            <Globe className="h-3 w-3 text-[var(--pc-accent)]" />
            <span>{t.preview.button}</span>
            {previewErrorCount > 0 && (
              <span className="rounded-full bg-[var(--pc-danger-bg)] px-1 text-[10px] text-[var(--pc-danger-text)]">
                {previewErrorCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {runError && (
        <div
          data-testid="run-error-banner"
          className="flex items-center justify-between border-t border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] px-3 py-1 text-xs text-[var(--pc-danger-text)]"
        >
          <span className="truncate">{runError}</span>
          <button
            type="button"
            onClick={clearRunError}
            className="ml-3 rounded-[2px] px-1.5 py-0.5 text-[11px] hover:bg-[var(--pc-bg-hover)]"
          >
            {t.app.dismiss}
          </button>
        </div>
      )}

      {confirmClosePath && tabsByPath[confirmClosePath]?.isDirty && (
        <div className="flex items-center justify-between border-t border-[var(--pc-warn-border)] bg-[var(--pc-warn-bg)] px-3 py-1.5 text-xs text-[var(--pc-warn-text)]">
          <span className="truncate">
            {t.tabs.confirmDirtyPromptPrefix}{" "}
            <strong className="font-mono">{confirmClosePath}</strong>.{" "}
            {t.tabs.confirmDirtyPromptSuffix}
          </span>
          <div className="ml-3 flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const path = confirmClosePath;
                setConfirmClosePath(null);
                void saveTab(path).then(() => {
                  if (!useWorkspaceStore.getState().tabsByPath[path]?.isDirty) {
                    closeTab(path, { force: true });
                  }
                });
              }}
              className="rounded-[2px] bg-[var(--pc-accent)] px-2 py-0.5 text-[11px] text-white hover:bg-[var(--pc-accent-hover)]"
            >
              {t.tabs.saveAndClose}
            </button>
            <button
              type="button"
              onClick={() => {
                const path = confirmClosePath;
                setConfirmClosePath(null);
                closeTab(path, { force: true });
              }}
              className="rounded-[2px] bg-[var(--pc-danger-btn)] px-2 py-0.5 text-[11px] text-white hover:bg-[var(--pc-danger-btn-hover)]"
            >
              {t.tabs.discard}
            </button>
            <button
              type="button"
              onClick={() => setConfirmClosePath(null)}
              className="rounded-[2px] bg-[var(--pc-bg-hover)] px-2 py-0.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-active)]"
            >
              {t.tabs.cancel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
