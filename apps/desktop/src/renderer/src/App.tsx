import type { RuntimeInfo } from "@picode/protocol";
import { lazy, Suspense, useEffect, useState } from "react";
import { FileTree } from "./features/explorer/FileTree";
import { BottomPanel } from "./features/workbench/BottomPanel";
import { StatusBar } from "./features/workbench/StatusBar";
import { TitleBar } from "./features/workbench/TitleBar";
import { useI18n } from "./i18n";
import { useChangeSetStore } from "./stores/changeset-store";
import { useChatStore } from "./stores/chat-store";
import { useDiagnosticsStore } from "./stores/diagnostics-store";
import { useInsightsStore } from "./stores/insights-store";
import { usePreviewStore } from "./stores/preview-store";
import { useRunStore } from "./stores/run-store";
import { useSettingsStore } from "./stores/settings-store";
import { useWorkspaceStore } from "./stores/workspace-store";

const CodeEditorPane = lazy(() =>
  import("./features/editor/CodeEditorPane").then((m) => ({ default: m.CodeEditorPane })),
);
const AiChatPanel = lazy(() =>
  import("./features/ai-panel/AiChatPanel").then((m) => ({ default: m.AiChatPanel })),
);
const SettingsModal = lazy(() =>
  import("./features/settings/SettingsModal").then((m) => ({ default: m.SettingsModal })),
);
const OnboardingModal = lazy(() =>
  import("./features/settings/OnboardingModal").then((m) => ({ default: m.OnboardingModal })),
);

export function App() {
  const t = useI18n();
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
  const [ipcError, setIpcError] = useState<string | null>(null);

  const explorerVisible = useWorkspaceStore((s) => s.explorerVisible);
  const workspace = useWorkspaceStore((s) => s.workspace);
  const fsError = useWorkspaceStore((s) => s.errorMessage);
  const clearError = useWorkspaceStore((s) => s.clearError);
  const hydrateCurrentWorkspace = useWorkspaceStore((s) => s.hydrateCurrentWorkspace);
  const handleWatchEvent = useWorkspaceStore((s) => s.handleWatchEvent);

  const settings = useSettingsStore((s) => s.settings);
  const settingsOpen = useSettingsStore((s) => s.settingsOpen);
  const hydrateSettings = useSettingsStore((s) => s.hydrateSettings);

  const chatVisible = useChatStore((s) => s.panelVisible);
  const hydrateAgentState = useChatStore((s) => s.hydrateAgentState);
  const hydrateBuilderState = useChatStore((s) => s.hydrateBuilderState);
  const handleAgentEvent = useChatStore((s) => s.handleAgentEvent);
  const handleBuilderStateUpdated = useChatStore((s) => s.handleBuilderStateUpdated);

  const hydrateDiagnostics = useDiagnosticsStore((s) => s.hydrateDiagnostics);
  const handleDiagnosticsUpdated = useDiagnosticsStore((s) => s.handleDiagnosticsUpdated);

  const hydrateChangeSet = useChangeSetStore((s) => s.hydrateChangeSet);
  const handleChangeSetUpdated = useChangeSetStore((s) => s.handleChangeSetUpdated);
  const hydratePreview = usePreviewStore((s) => s.hydrate);
  const handlePreviewUpdated = usePreviewStore((s) => s.handleStateUpdated);
  const hydrateInsights = useInsightsStore((s) => s.hydrate);
  const handleInsightsUpdated = useInsightsStore((s) => s.handleUpdated);

  useEffect(() => {
    let cancelled = false;

    void hydrateCurrentWorkspace();
    void hydrateSettings();
    void hydrateAgentState();
    void hydrateBuilderState();
    void hydrateDiagnostics();
    void hydrateChangeSet();
    void hydratePreview();
    void hydrateInsights();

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
      if (event.relPath === "package.json") {
        void useRunStore.getState().hydrateRunOptions();
      }
    });

    const unsubTermData = window.picodeBridge.onTerminalData((event) => {
      useRunStore.getState().handleTerminalData(event);
    });

    const unsubTermExit = window.picodeBridge.onTerminalExit((event) => {
      useRunStore.getState().handleTerminalExit(event);
    });

    const unsubAgent = window.picodeBridge.onAgentEvent((event) => {
      handleAgentEvent(event);
    });

    const unsubBuilder = window.picodeBridge.onBuilderStateUpdated((snapshot) => {
      handleBuilderStateUpdated(snapshot);
    });

    const unsubDiagnostics = window.picodeBridge.onDiagnosticsUpdated((snapshot) => {
      handleDiagnosticsUpdated(snapshot);
    });

    const unsubChangeSet = window.picodeBridge.onChangeSetUpdated((snapshot) => {
      handleChangeSetUpdated(snapshot);
    });

    const unsubPreview = window.picodeBridge.onPreviewStateUpdated((snapshot) => {
      handlePreviewUpdated(snapshot);
    });

    const unsubInsights = window.picodeBridge.onTelemetryUpdated((summary) => {
      handleInsightsUpdated(summary);
    });

    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === "F5" && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
          void useRunStore.getState().stopRun();
        } else if (!e.shiftKey) {
          void useRunStore.getState().runDefaultTarget();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
        const lower = e.key.toLowerCase();
        if (lower === "b") {
          e.preventDefault();
          useWorkspaceStore.getState().toggleExplorer();
        } else if (e.key === "`") {
          e.preventDefault();
          useWorkspaceStore.getState().toggleBottomPanel();
        } else if (lower === "l") {
          e.preventDefault();
          useChatStore.getState().togglePanel();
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
      unsubTermData();
      unsubTermExit();
      unsubAgent();
      unsubBuilder();
      unsubDiagnostics();
      unsubChangeSet();
      unsubPreview();
      unsubInsights();
      window.removeEventListener("keydown", handleGlobalShortcuts);
    };
  }, [
    handleAgentEvent,
    handleBuilderStateUpdated,
    handleChangeSetUpdated,
    handleDiagnosticsUpdated,
    handleInsightsUpdated,
    handlePreviewUpdated,
    handleWatchEvent,
    hydrateAgentState,
    hydrateBuilderState,
    hydrateChangeSet,
    hydrateCurrentWorkspace,
    hydrateDiagnostics,
    hydrateInsights,
    hydratePreview,
    hydrateSettings,
  ]);

  useEffect(() => {
    if (settings) {
      void hydrateAgentState();
    }
  }, [hydrateAgentState, settings]);

  useEffect(() => {
    void workspace?.rootPath;
    void useRunStore.getState().hydrateRunOptions();
  }, [workspace?.rootPath]);

  const activeError = fsError ?? ipcError;
  const showOnboarding = Boolean(settings?.needsOnboarding && !settingsOpen);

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
            <Suspense fallback={<div className="flex-1 bg-[var(--pc-bg-editor)]" />}>
              <CodeEditorPane />
            </Suspense>
          </div>
          <BottomPanel />
        </div>

        {chatVisible && (
          <Suspense fallback={null}>
            <AiChatPanel />
          </Suspense>
        )}
      </div>

      <StatusBar runtimeInfo={runtimeInfo} />

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal />
        </Suspense>
      )}
      {showOnboarding && (
        <Suspense fallback={null}>
          <OnboardingModal />
        </Suspense>
      )}
    </div>
  );
}
