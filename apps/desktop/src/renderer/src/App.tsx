import type { RuntimeInfo } from "@picode/protocol";
import { useEffect, useState } from "react";
import { CodeEditorPane } from "./features/editor/CodeEditorPane";
import { FileTree } from "./features/explorer/FileTree";
import { OnboardingModal } from "./features/settings/OnboardingModal";
import { SettingsModal } from "./features/settings/SettingsModal";
import { BottomPanel } from "./features/workbench/BottomPanel";
import { StatusBar } from "./features/workbench/StatusBar";
import { TitleBar } from "./features/workbench/TitleBar";
import { useI18n } from "./i18n";
import { useSettingsStore } from "./stores/settings-store";
import { useWorkspaceStore } from "./stores/workspace-store";

export function App() {
  const t = useI18n();
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
  const [ipcError, setIpcError] = useState<string | null>(null);

  const explorerVisible = useWorkspaceStore((s) => s.explorerVisible);
  const fsError = useWorkspaceStore((s) => s.errorMessage);
  const clearError = useWorkspaceStore((s) => s.clearError);
  const hydrateCurrentWorkspace = useWorkspaceStore((s) => s.hydrateCurrentWorkspace);
  const handleWatchEvent = useWorkspaceStore((s) => s.handleWatchEvent);
  const hydrateSettings = useSettingsStore((s) => s.hydrateSettings);

  useEffect(() => {
    let cancelled = false;

    void hydrateCurrentWorkspace();
    void hydrateSettings();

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
        } else if (e.key === ",") {
          e.preventDefault();
          const settingsState = useSettingsStore.getState();
          if (settingsState.settingsOpen) {
            settingsState.closeSettings();
          } else {
            settingsState.openSettings("providers");
          }
        }
      }
    };
    window.addEventListener("keydown", handleGlobalShortcuts);

    return () => {
      cancelled = true;
      unsubWatch();
      window.removeEventListener("keydown", handleGlobalShortcuts);
    };
  }, [handleWatchEvent, hydrateCurrentWorkspace, hydrateSettings]);

  const activeError = fsError ?? ipcError;

  return (
    <div className="flex h-screen w-screen flex-col bg-[var(--pc-bg-editor)] text-[var(--pc-text)]">
      <TitleBar />

      {activeError && (
        <div className="flex items-center justify-between border-b border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] px-3 py-1 text-xs text-[var(--pc-danger-text)]">
          <span className="truncate">{activeError}</span>
          <button
            type="button"
            onClick={() => {
              clearError();
              setIpcError(null);
            }}
            className="ml-3 rounded-[2px] px-1.5 py-0.5 text-[11px] hover:bg-[var(--pc-bg-hover)]"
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
      <SettingsModal />
      <OnboardingModal />
    </div>
  );
}
