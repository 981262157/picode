import type { ThinkingLevel } from "@picode/protocol";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import { useSettingsStore } from "../../stores/settings-store";

const THINKING_LEVELS: ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh"];

export function ModelsTab() {
  const t = useI18n();
  const settings = useSettingsStore((s) => s.settings);
  const saving = useSettingsStore((s) => s.saving);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const providers = useMemo(
    () => (settings?.providers ?? []).filter((p) => p.models.length > 0),
    [settings?.providers],
  );

  const [providerId, setProviderId] = useState<string>(
    settings?.defaultProvider || providers[0]?.id || "anthropic",
  );
  const [modelId, setModelId] = useState<string>(settings?.defaultModel || "");
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>(
    settings?.defaultThinkingLevel ?? "medium",
  );
  const [compactionEnabled, setCompactionEnabled] = useState<boolean>(
    settings?.compactionEnabled ?? true,
  );
  const [reserveTokens, setReserveTokens] = useState<number>(
    settings?.compactionReserveTokens ?? 16384,
  );
  const [keepRecentTokens, setKeepRecentTokens] = useState<number>(
    settings?.compactionKeepRecentTokens ?? 20000,
  );
  const [savedNotice, setSavedNotice] = useState(false);

  const selectedProvider = providers.find((p) => p.id === providerId) ?? providers[0];
  const models = selectedProvider?.models ?? [];

  useEffect(() => {
    if (!settings) return;
    const nextProvider = settings.defaultProvider || providers[0]?.id || "anthropic";
    setProviderId(nextProvider);
    const providerModels = providers.find((p) => p.id === nextProvider)?.models ?? [];
    setModelId(settings.defaultModel || providerModels[0]?.id || "");
    setThinkingLevel(settings.defaultThinkingLevel);
    setCompactionEnabled(settings.compactionEnabled);
    setReserveTokens(settings.compactionReserveTokens);
    setKeepRecentTokens(settings.compactionKeepRecentTokens);
  }, [providers, settings]);

  const handleProviderChange = (nextId: string) => {
    setProviderId(nextId);
    const nextModels = providers.find((p) => p.id === nextId)?.models ?? [];
    setModelId(nextModels[0]?.id ?? "");
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSavedNotice(false);
    await updateSettings({
      ...(providerId ? { defaultProvider: providerId } : {}),
      ...(modelId ? { defaultModel: modelId } : {}),
      defaultThinkingLevel: thinkingLevel,
      compactionEnabled,
      compactionReserveTokens: Math.max(1024, Math.floor(reserveTokens || 16384)),
      compactionKeepRecentTokens: Math.max(512, Math.floor(keepRecentTokens || 20000)),
    });
    setSavedNotice(true);
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <label className="block text-xs">
          <span className="mb-1 block text-[var(--pc-text-muted)]">
            {t.settings.defaultProviderLabel}
          </span>
          <select
            data-testid="default-provider-select"
            value={providerId}
            onChange={(e) => handleProviderChange(e.target.value)}
            className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.hasKey ? ` (${t.settings.configuredBadge})` : ""}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs">
          <span className="mb-1 block text-[var(--pc-text-muted)]">
            {t.settings.defaultModelLabel}
          </span>
          <select
            data-testid="default-model-select"
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.id})
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block max-w-xs text-xs">
        <span className="mb-1 block text-[var(--pc-text-muted)]">
          {t.settings.thinkingLevelLabel}
        </span>
        <select
          data-testid="default-thinking-select"
          value={thinkingLevel}
          onChange={(e) => setThinkingLevel(e.target.value as ThinkingLevel)}
          className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
        >
          {THINKING_LEVELS.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </label>

      <div className="space-y-3 rounded-[4px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)] p-3">
        <label className="flex items-start gap-2.5 text-xs">
          <input
            type="checkbox"
            checked={compactionEnabled}
            onChange={(e) => setCompactionEnabled(e.target.checked)}
            className="mt-0.5 accent-[var(--pc-accent)]"
          />
          <div>
            <div className="font-medium text-[var(--pc-text-bright)]">
              {t.settings.compactionEnabledLabel}
            </div>
            <div className="text-[11px] text-[var(--pc-text-muted)]">
              {t.settings.compactionEnabledDesc}
            </div>
          </div>
        </label>

        <div className="grid grid-cols-2 gap-4 pt-1">
          <label className="block text-xs">
            <span className="mb-1 block text-[var(--pc-text-muted)]">
              {t.settings.reserveTokensLabel}
            </span>
            <input
              type="number"
              min={1024}
              step={512}
              value={reserveTokens}
              onChange={(e) => setReserveTokens(Number(e.target.value))}
              className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
            />
          </label>

          <label className="block text-xs">
            <span className="mb-1 block text-[var(--pc-text-muted)]">
              {t.settings.keepRecentTokensLabel}
            </span>
            <input
              type="number"
              min={512}
              step={512}
              value={keepRecentTokens}
              onChange={(e) => setKeepRecentTokens(Number(e.target.value))}
              className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
            />
          </label>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          data-testid="save-model-settings-btn"
          disabled={saving}
          className="rounded-[3px] bg-[var(--pc-accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:opacity-50"
        >
          {t.settings.saveModelSettingsButton}
        </button>
        {savedNotice && (
          <span className="text-xs text-[var(--pc-success)]">{t.settings.savedBanner}</span>
        )}
      </div>
    </form>
  );
}
