import { File, FileCode2, FileText, Save, X } from "lucide-react";
import { useState } from "react";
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
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-sky-400" />;
  }
  if (lower.endsWith(".md") || lower.endsWith(".txt")) {
    return <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />;
  }
  return <File className="h-3.5 w-3.5 shrink-0 text-slate-400" />;
}

function getFileName(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx === -1 ? relPath : relPath.slice(idx + 1);
}

export function EditorTabs() {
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
    <div className="flex flex-col border-b border-slate-800 bg-[#11141d]">
      <div className="flex h-9 items-center justify-between">
        <div
          role="tablist"
          aria-label="Open files"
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
                className={`group flex h-9 max-w-52 shrink-0 items-center border-r border-slate-800/80 border-t-2 text-xs transition-colors ${
                  isActive
                    ? "border-t-sky-400 bg-[#0f1117] text-slate-100"
                    : "border-t-transparent bg-[#151822] text-slate-400 hover:bg-[#191d29] hover:text-slate-200"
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
                    className={`truncate ${tab.deletedExternally ? "line-through text-rose-400" : ""}`}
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
                  className="mr-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-slate-700/80"
                >
                  {tab.isDirty ? (
                    <>
                      <span
                        data-testid="dirty-dot"
                        className="h-2 w-2 rounded-full bg-amber-400 group-hover:hidden"
                        title="未保存修改"
                      />
                      <X className="hidden h-3 w-3 text-slate-300 group-hover:block" />
                    </>
                  ) : (
                    <X className="h-3 w-3 text-slate-400 opacity-70 group-hover:opacity-100" />
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {dirtyCount > 1 && (
          <button
            type="button"
            title="全部保存 (Ctrl+Shift+S)"
            onClick={() => void saveAllTabs()}
            className="mx-2 flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            <Save className="h-3 w-3 text-sky-400" />
            <span>全部保存 ({dirtyCount})</span>
          </button>
        )}
      </div>

      {confirmClosePath && tabsByPath[confirmClosePath]?.isDirty && (
        <div className="flex items-center justify-between border-t border-amber-900/50 bg-amber-950/30 px-3 py-1.5 text-xs text-amber-200">
          <span className="truncate">
            文件 <strong className="font-mono">{confirmClosePath}</strong>{" "}
            有未保存修改，关闭前是否保存？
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
              className="rounded bg-sky-600 px-2 py-0.5 text-[11px] text-white hover:bg-sky-500"
            >
              保存并关闭
            </button>
            <button
              type="button"
              onClick={() => {
                const path = confirmClosePath;
                setConfirmClosePath(null);
                closeTab(path, { force: true });
              }}
              className="rounded bg-rose-700 px-2 py-0.5 text-[11px] text-white hover:bg-rose-600"
            >
              不保存丢弃
            </button>
            <button
              type="button"
              onClick={() => setConfirmClosePath(null)}
              className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
