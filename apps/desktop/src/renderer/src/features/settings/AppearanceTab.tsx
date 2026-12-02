import { Globe, Moon, Sun } from "lucide-react";
import { useI18n } from "../../i18n";
import { useSettingsStore } from "../../stores/settings-store";

export function AppearanceTab() {
  const t = useI18n();
  const theme = useSettingsStore((s) => s.theme);
  const locale = useSettingsStore((s) => s.locale);
  const saving = useSettingsStore((s) => s.saving);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  return (
    <div className="space-y-5">
      <div>
        <h3 className="mb-2 text-xs font-medium text-[var(--pc-text-muted)]">
          {t.settings.themeLabel}
        </h3>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            data-testid="theme-dark-btn"
            disabled={saving}
            onClick={() => void updateSettings({ theme: "dark" })}
            className={`flex items-center gap-2.5 rounded-[4px] border px-3 py-2.5 text-left text-xs transition-colors ${
              theme === "dark"
                ? "border-[var(--pc-accent)] bg-[var(--pc-bg-active)] text-[var(--pc-text-bright)]"
                : "border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
            }`}
          >
            <Moon className="h-4 w-4 text-[var(--pc-accent)]" />
            <span className="font-medium">{t.settings.themeDark}</span>
          </button>

          <button
            type="button"
            data-testid="theme-light-btn"
            disabled={saving}
            onClick={() => void updateSettings({ theme: "light" })}
            className={`flex items-center gap-2.5 rounded-[4px] border px-3 py-2.5 text-left text-xs transition-colors ${
              theme === "light"
                ? "border-[var(--pc-accent)] bg-[var(--pc-bg-active)] text-[var(--pc-text-bright)]"
                : "border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
            }`}
          >
            <Sun className="h-4 w-4 text-[var(--pc-dirty)]" />
            <span className="font-medium">{t.settings.themeLight}</span>
          </button>
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-xs font-medium text-[var(--pc-text-muted)]">
          {t.settings.localeLabel}
        </h3>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            data-testid="locale-en-btn"
            disabled={saving}
            onClick={() => void updateSettings({ locale: "en" })}
            className={`flex items-center gap-2.5 rounded-[4px] border px-3 py-2.5 text-left text-xs transition-colors ${
              locale === "en"
                ? "border-[var(--pc-accent)] bg-[var(--pc-bg-active)] text-[var(--pc-text-bright)]"
                : "border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
            }`}
          >
            <Globe className="h-4 w-4 text-[var(--pc-accent)]" />
            <span className="font-medium">{t.settings.localeEn}</span>
          </button>

          <button
            type="button"
            data-testid="locale-zh-btn"
            disabled={saving}
            onClick={() => void updateSettings({ locale: "zh-CN" })}
            className={`flex items-center gap-2.5 rounded-[4px] border px-3 py-2.5 text-left text-xs transition-colors ${
              locale === "zh-CN"
                ? "border-[var(--pc-accent)] bg-[var(--pc-bg-active)] text-[var(--pc-text-bright)]"
                : "border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
            }`}
          >
            <Globe className="h-4 w-4 text-[var(--pc-accent)]" />
            <span className="font-medium">{t.settings.localeZhCn}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
