import { Cpu, KeyRound, Palette, Plug, ShieldCheck, X } from "lucide-react";
import { useEffect } from "react";
import { useI18n } from "../../i18n";
import { type SettingsTab, useSettingsStore } from "../../stores/settings-store";
import { AppearanceTab } from "./AppearanceTab";
import { McpTab } from "./McpTab";
import { ModelsTab } from "./ModelsTab";
import { ProvidersTab } from "./ProvidersTab";

export function SettingsModal() {
  const t = useI18n();
  const settingsOpen = useSettingsStore((s) => s.settingsOpen);
  const settingsTab = useSettingsStore((s) => s.settingsTab);
  const settings = useSettingsStore((s) => s.settings);
  const errorMessage = useSettingsStore((s) => s.errorMessage);
  const openSettings = useSettingsStore((s) => s.openSettings);
  const closeSettings = useSettingsStore((s) => s.closeSettings);
  const clearError = useSettingsStore((s) => s.clearError);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeSettings();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeSettings, settingsOpen]);

  if (!settingsOpen) return null;

  const navItems: Array<{ id: SettingsTab; label: string; icon: typeof KeyRound }> = [
    { id: "providers", label: t.settings.tabProviders, icon: KeyRound },
    { id: "models", label: t.settings.tabModels, icon: Cpu },
    { id: "mcp", label: t.settings.tabMcp, icon: Plug },
    { id: "appearance", label: t.settings.tabAppearance, icon: Palette },
  ];

  return (
    <div
      data-testid="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6"
    >
      <div className="flex h-[560px] w-full max-w-4xl flex-col overflow-hidden rounded-[6px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-editor)] text-[var(--pc-text)] shadow-2xl">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--pc-border)] bg-[var(--pc-bg-titlebar)] px-4">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-[var(--pc-text-bright)]">
              {t.settings.title}
            </h2>
            {settings && (
              <span className="inline-flex items-center gap-1 rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] px-2 py-0.5 text-[10px] text-[var(--pc-text-muted)]">
                <ShieldCheck className="h-3 w-3 text-[var(--pc-success)]" />
                <span>
                  {settings.safeStorageAvailable
                    ? t.settings.vaultStatusEncrypted
                    : t.settings.vaultStatusPlain}
                </span>
              </span>
            )}
          </div>

          <button
            type="button"
            data-testid="settings-close-btn"
            title={t.settings.close}
            onClick={closeSettings}
            className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMessage && (
          <div className="flex items-center justify-between border-b border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] px-4 py-1.5 text-xs text-[var(--pc-danger-text)]">
            <span className="truncate">{errorMessage}</span>
            <button
              type="button"
              onClick={clearError}
              className="ml-3 rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--pc-bg-hover)]"
            >
              {t.app.dismiss}
            </button>
          </div>
        )}

        <div className="flex min-h-0 flex-1">
          <nav className="w-48 shrink-0 space-y-1 border-r border-[var(--pc-border)] bg-[var(--pc-bg-sidebar)] p-2.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = settingsTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`settings-tab-${item.id}`}
                  onClick={() => openSettings(item.id)}
                  className={`flex w-full items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--pc-bg-selection)] text-[var(--pc-bg-selection-text)] font-medium"
                      : "text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4">
            {settingsTab === "providers" && <ProvidersTab />}
            {settingsTab === "models" && <ModelsTab />}
            {settingsTab === "mcp" && <McpTab />}
            {settingsTab === "appearance" && <AppearanceTab />}
          </main>
        </div>

        {settings && (
          <div className="flex h-7 shrink-0 items-center justify-between border-t border-[var(--pc-border)] bg-[var(--pc-bg-titlebar)] px-4 text-[11px] text-[var(--pc-text-muted)]">
            <span className="truncate font-mono">
              {t.settings.dataDirLabel} {settings.agentDir}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
