import type { RuntimeInfo } from "@picode/protocol";
import { useEffect, useState } from "react";
import { CodeEditorPane } from "./features/editor/CodeEditorPane";
import { FileTree } from "./features/explorer/FileTree";
import { BottomPanel } from "./features/workbench/BottomPanel";
import { StatusBar } from "./features/workbench/StatusBar";
import { TitleBar } from "./features/workbench/TitleBar";
import { t } from "./i18n/en";
import { useWorkspaceStore } from "./stores/workspace-store";

export function App() {
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
  const [ipcError, setIpcError] = useState<string | null>(null);

  const explorerVisible = useWorkspaceStore((s) => s.explorerVisible);
  const fsError = useWorkspaceStore((s) => s.errorMessage);
  const clearError = useWorkspaceStore((s) => s.clearError);
  const hydrateCurrentWorkspace = useWorkspaceStore((s) => s.hydrateCurrentWorkspace);
  const handleWatchEvent = useWorkspaceStore((s) => s.handleWatchEvent);

  useEffect(() => {
    let cancelled = false;

    void hydrateCurrentWorkspace();

    window.picodeBridge
      .getRuntimeInfo()
      .then((info) => {
        if (!cancelled) setRuntimeInfo(info);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setIpcError(err instanceof Error ? err.message : String(err));
        }
      });

    const unsubWatch = window.picodeBridge.onFsWatchEvent((event) => {
      handleWatchEvent(event);
    });

    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
        if (e.key.toLowerCase() === "b") {
          e.preventDefault();
          useWorkspaceStore.getState().toggleExplorer();
        } else if (e.key === "`") {
          e.preventDefault();
          useWorkspaceStore.getState().toggleBottomPanel();
        }
      }
    };
    window.addEventListener("keydown", handleGlobalShortcuts);

    return () => {
      cancelled = true;
      unsubWatch();
      window.removeEventListener("keydown", handleGlobalShortcuts);
    };
  }, [handleWatchEvent, hydrateCurrentWorkspace]);

  const activeError = fsError ?? ipcError;

  return (
    <div className="flex h-screen w-screen flex-col bg-[var(--pc-bg-editor)] text-[var(--pc-text)]">
      <TitleBar />

      {activeError && (
        <div className="flex items-center justify-between border-b border-[#5a1d1d] bg-[#3a1d1d] px-3 py-1 text-xs text-[#f48771]">
          <span className="truncate">{activeError}</span>
          <button
            type="button"
            onClick={() => {
              clearError();
              setIpcError(null);
            }}
            className="ml-3 rounded-[2px] px-1.5 py-0.5 text-[11px] hover:bg-[#5a1d1d]"
          >
            {t.app.dismiss}
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {explorerVisible && <FileTree />}

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
            <CodeEditorPane />
          </div>
          <BottomPanel />
        </div>
      </div>

      <StatusBar runtimeInfo={runtimeInfo} />
    </div>
  );
}
