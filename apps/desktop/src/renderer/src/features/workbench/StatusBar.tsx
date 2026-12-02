import type { RuntimeInfo } from "@picode/protocol";
import { t } from "../../i18n/en";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { inferMonacoLanguage } from "../editor/language-map";

interface StatusBarProps {
  runtimeInfo: RuntimeInfo | null;
}

export function StatusBar({ runtimeInfo }: StatusBarProps) {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const activeTabPath = useWorkspaceStore((s) => s.activeTabPath);
  const tabsByPath = useWorkspaceStore((s) => s.tabsByPath);
  const cursorPos = useWorkspaceStore((s) => s.cursorPos);
  const setBottomPanelTab = useWorkspaceStore((s) => s.setBottomPanelTab);

  const activeTab = activeTabPath ? (tabsByPath[activeTabPath] ?? null) : null;
  const showEditorMeta = Boolean(activeTab && !activeTab.isBinary && !activeTab.tooLarge);

  return (
    <footer
      className="flex h-[22px] shrink-0 items-center justify-between border-t border-[var(--pc-border)] bg-[var(--pc-bg-titlebar)] px-2.5 text-[11px] text-[var(--pc-text-muted)] select-none"
      data-testid="statusbar"
    >
      <div className="flex items-center gap-3">
        <span className="text-[var(--pc-text)]">
          {workspace ? workspace.name : t.status.noWorkspace}
        </span>

        <button
          type="button"
          onClick={() => setBottomPanelTab("problems")}
          className="hover:text-[var(--pc-text)]"
        >
          0 errors, 0 warnings
        </button>

        {runtimeInfo ? (
          <div className="flex items-center gap-2.5">
            <span>Electron {runtimeInfo.electronVersion}</span>
            <span className="flex items-center gap-1">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  runtimeInfo.nodePtyReady ? "bg-[var(--pc-success)]" : "bg-[var(--pc-danger)]"
                }`}
              />
              pty: {runtimeInfo.nodePtyReady ? "OK" : "ERR"}
            </span>
            <span className="flex items-center gap-1">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  runtimeInfo.sqliteReady ? "bg-[var(--pc-success)]" : "bg-[var(--pc-danger)]"
                }`}
              />
              sqlite: {runtimeInfo.sqliteReady ? "OK" : "ERR"}
            </span>
          </div>
        ) : (
          <span>{t.status.probing}</span>
        )}
      </div>

      <div className="flex items-center gap-3">
        {showEditorMeta && activeTab && (
          <>
            <span>
              Ln {cursorPos.line}, Col {cursorPos.column}
            </span>
            <span>{t.status.utf8}</span>
            <span className="capitalize">{inferMonacoLanguage(activeTab.relPath)}</span>
          </>
        )}
      </div>
    </footer>
  );
}
