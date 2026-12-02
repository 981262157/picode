import { File, FileCode2, FileText, Save, X } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n";
import { useWorkspaceStore } from "../../stores/workspace-store";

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
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const tabsByPath = useWorkspaceStore((s) => s.tabsByPath);
  const activeTabPath = useWorkspaceStore((s) => s.activeTabPath);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const closeTab = useWorkspaceStore((s) => s.closeTab);
  const saveTab = useWorkspaceStore((s) => s.saveTab);
  const saveAllTabs = useWorkspaceStore((s) => s.saveAllTabs);

  const [confirmClosePath, setConfirmClosePath] = useState<string | null>(null);

  if (openTabs.length === 0) return null;

  const dirtyCount = openTabs.filter((p) => tabsByPath[p]?.isDirty).length;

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

        {dirtyCount > 1 && (
          <button
            type="button"
            title={t.tabs.saveAllTitle}
            onClick={() => void saveAllTabs()}
            className="mx-2 flex shrink-0 items-center gap-1 rounded-[2px] bg-[var(--pc-bg-hover)] px-2 py-1 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-active)] hover:text-[var(--pc-text-bright)]"
          >
            <Save className="h-3 w-3 text-[var(--pc-accent)]" />
            <span>
              {t.tabs.saveAllButton} ({dirtyCount})
            </span>
          </button>
        )}
      </div>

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
