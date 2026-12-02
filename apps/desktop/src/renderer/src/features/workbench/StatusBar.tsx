import type { RuntimeInfo } from "@picode/protocol";
import { useI18n } from "../../i18n";
import { useDiagnosticsStore } from "../../stores/diagnostics-store";
import { useSettingsStore } from "../../stores/settings-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { inferMonacoLanguage } from "../editor/language-map";

interface StatusBarProps {
  runtimeInfo: RuntimeInfo | null;
}

export function StatusBar({ runtimeInfo }: StatusBarProps) {
  const t = useI18n();
  const workspace = useWorkspaceStore((s) => s.workspace);
  const activeTabPath = useWorkspaceStore((s) => s.activeTabPath);
  const tabsByPath = useWorkspaceStore((s) => s.tabsByPath);
  const cursorPos = useWorkspaceStore((s) => s.cursorPos);
  const setBottomPanelTab = useWorkspaceStore((s) => s.setBottomPanelTab);

  const settings = useSettingsStore((s) => s.settings);
  const openSettings = useSettingsStore((s) => s.openSettings);
  const diagnosticsSummary = useDiagnosticsStore((s) => s.snapshot.summary);
  const diagnosticsRunning = useDiagnosticsStore((s) => s.snapshot.running);

  const activeTab = activeTabPath ? (tabsByPath[activeTabPath] ?? null) : null;
  const showEditorMeta = Boolean(activeTab && !activeTab.isBinary && !activeTab.tooLarge);

  const activeModelText =
    settings?.defaultProvider && settings?.defaultModel
      ? `${settings.defaultProvider} / ${settings.defaultModel}`
      : t.status.noModelSelected;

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
          data-testid="statusbar-problems-btn"
          onClick={() => setBottomPanelTab("problems")}
          className={`flex items-center gap-1.5 hover:text-[var(--pc-text)] ${
            diagnosticsSummary.errors > 0
              ? "text-[var(--pc-danger-text)]"
              : diagnosticsSummary.warnings > 0
                ? "text-[var(--pc-warn-text)]"
                : ""
          }`}
        >
          <span>
            {t.status.diagnosticsSummary(diagnosticsSummary.errors, diagnosticsSummary.warnings)}
          </span>
          {diagnosticsRunning && <span>({t.status.checkingDiagnostics})</span>}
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
        <button
          type="button"
          data-testid="statusbar-model-btn"
          onClick={() => openSettings("models")}
          className="rounded px-1.5 py-0.5 text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
        >
          {activeModelText}
        </button>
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
