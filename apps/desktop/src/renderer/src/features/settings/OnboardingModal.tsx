import { CheckCircle2, KeyRound, X, XCircle } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import { useSettingsStore } from "../../stores/settings-store";

export function OnboardingModal() {
  const t = useI18n();
  const settings = useSettingsStore((s) => s.settings);
  const settingsOpen = useSettingsStore((s) => s.settingsOpen);
  const saving = useSettingsStore((s) => s.saving);
  const testing = useSettingsStore((s) => s.testing);
  const lastTestResult = useSettingsStore((s) => s.lastTestResult);
  const saveProviderConfig = useSettingsStore((s) => s.saveProviderConfig);
  const testProviderConnection = useSettingsStore((s) => s.testProviderConnection);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const visible = Boolean(settings?.needsOnboarding && !settingsOpen);
  const providers = useMemo(
    () => (settings?.providers ?? []).filter((p) => p.models.length > 0),
    [settings?.providers],
  );

  const [providerId, setProviderId] = useState("anthropic");
  const [modelId, setModelId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");

  const activeProvider = providers.find((p) => p.id === providerId) ?? providers[0];

  useEffect(() => {
    if (!activeProvider) return;
    setModelId(activeProvider.models[0]?.id ?? "");
  }, [activeProvider]);

  if (!visible) return null;

  const handleSkip = async () => {
    await updateSettings({ onboardingCompleted: true });
  };

  const handleTest = async () => {
    if (!activeProvider) return;
    await testProviderConnection({
      providerId: activeProvider.id,
      ...(modelId ? { modelId } : {}),
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProvider || !apiKey.trim()) return;
    await saveProviderConfig({
      providerId: activeProvider.id,
      apiKey: apiKey.trim(),
      ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
    });
    await updateSettings({
      onboardingCompleted: true,
      defaultProvider: activeProvider.id,
      ...(modelId ? { defaultModel: modelId } : {}),
    });
    setApiKey("");
  };

  return (
    <div
      data-testid="onboarding-modal"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-6"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-lg rounded-[6px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-editor)] p-5 text-[var(--pc-text)] shadow-2xl"
      >
        <div className="mb-3 flex items-start justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--pc-accent)]" />
            <h2 className="text-sm font-semibold text-[var(--pc-text-bright)]">
              {t.onboarding.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => void handleSkip()}
            className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-4 text-xs leading-relaxed text-[var(--pc-text-muted)]">
          {t.onboarding.subtitle}
        </p>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.onboarding.providerLabel}
              </span>
              <select
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              >
                {providers.slice(0, 20).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.onboarding.modelLabel}
              </span>
              <select
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              >
                {(activeProvider?.models ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block text-xs">
            <span className="mb-1 block text-[var(--pc-text-muted)]">
              {t.onboarding.apiKeyLabel}
            </span>
            <input
              type="password"
              required
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={t.onboarding.apiKeyPlaceholder}
              autoComplete="off"
              className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
            />
          </label>

          <label className="block text-xs">
            <span className="mb-1 block text-[var(--pc-text-muted)]">
              {t.onboarding.baseUrlLabel}
            </span>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={t.onboarding.baseUrlPlaceholder}
              className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
            />
          </label>
        </div>

        {lastTestResult && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-[3px] border px-3 py-2 text-xs ${
              lastTestResult.ok
                ? "border-[var(--pc-success-border)] bg-[var(--pc-success-bg)] text-[var(--pc-success)]"
                : "border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] text-[var(--pc-danger-text)]"
            }`}
          >
            {lastTestResult.ok ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>
              {lastTestResult.ok
                ? t.settings.testSuccess(
                    lastTestResult.latencyMs,
                    lastTestResult.replyPreview ?? "OK",
                  )
                : t.settings.testFailure(lastTestResult.errorMessage ?? "Unknown error")}
            </span>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between">
          <button
            type="button"
            data-testid="onboarding-skip-btn"
            disabled={saving}
            onClick={() => void handleSkip()}
            className="rounded-[3px] px-2.5 py-1.5 text-xs text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text)]"
          >
            {t.onboarding.skipButton}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={testing || !apiKey.trim()}
              onClick={() => void handleTest()}
              className="rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] px-3 py-1.5 text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] disabled:opacity-50"
            >
              {testing ? t.settings.testingButton : t.onboarding.testFirstButton}
            </button>
            <button
              type="submit"
              disabled={saving || !apiKey.trim()}
              className="rounded-[3px] bg-[var(--pc-accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:opacity-50"
            >
              {t.onboarding.saveAndContinueButton}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
