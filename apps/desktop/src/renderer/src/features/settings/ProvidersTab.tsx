import type { AuthSource, ProviderStatusInfo } from "@picode/protocol";
import { CheckCircle2, KeyRound, Plus, Trash2, XCircle } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { type AppMessages, useI18n } from "../../i18n";
import { useSettingsStore } from "../../stores/settings-store";

function authSourceLabel(source: AuthSource, t: AppMessages): string {
  switch (source) {
    case "runtime":
      return t.settings.authSourceRuntime;
    case "stored":
      return t.settings.authSourceStored;
    case "environment":
      return t.settings.authSourceEnvironment;
    case "fallback":
    case "models_json_key":
    case "models_json_command":
      return t.settings.authSourceFallback;
    default:
      return t.settings.authSourceNone;
  }
}

export function ProvidersTab() {
  const t = useI18n();
  const settings = useSettingsStore((s) => s.settings);
  const saving = useSettingsStore((s) => s.saving);
  const testing = useSettingsStore((s) => s.testing);
  const lastTestResult = useSettingsStore((s) => s.lastTestResult);
  const saveProviderConfig = useSettingsStore((s) => s.saveProviderConfig);
  const deleteCustomProvider = useSettingsStore((s) => s.deleteCustomProvider);
  const testProviderConnection = useSettingsStore((s) => s.testProviderConnection);
  const clearTestResult = useSettingsStore((s) => s.clearTestResult);

  const providers = settings?.providers ?? [];
  const [filterQuery, setFilterQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>("anthropic");
  const [showCustomForm, setShowCustomForm] = useState(false);

  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
  const [apiProtocolDraft, setApiProtocolDraft] = useState("");
  const [testModelDraft, setTestModelDraft] = useState("");

  const [customId, setCustomId] = useState("");
  const [customName, setCustomName] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("http://127.0.0.1:11434/v1");
  const [customModelId, setCustomModelId] = useState("");
  const [customApiKey, setCustomApiKey] = useState("");
  const [customReasoning, setCustomReasoning] = useState(false);
  const [providerReasoningDraft, setProviderReasoningDraft] = useState(false);

  const filteredProviders = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return providers;
    return providers.filter(
      (p) => p.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q),
    );
  }, [filterQuery, providers]);

  const selectedProvider: ProviderStatusInfo | null = useMemo(() => {
    return providers.find((p) => p.id === selectedId) ?? providers[0] ?? null;
  }, [providers, selectedId]);

  useEffect(() => {
    if (!selectedProvider) return;
    setBaseUrlDraft(selectedProvider.baseUrlOverride ?? "");
    setApiProtocolDraft(selectedProvider.defaultApi || "openai-completions");
    setTestModelDraft(selectedProvider.models[0]?.id ?? "");
    setProviderReasoningDraft(Boolean(selectedProvider.models[0]?.reasoning));
    setApiKeyDraft("");
  }, [selectedProvider]);

  const handleSaveProvider = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProvider) return;
    const trimmedKey = apiKeyDraft.trim();
    setApiKeyDraft("");
    const customModelIdValue = testModelDraft.trim() || selectedProvider.models[0]?.id || "";
    const existingModel = selectedProvider.models[0];
    await saveProviderConfig({
      providerId: selectedProvider.id,
      ...(trimmedKey ? { apiKey: trimmedKey } : {}),
      baseUrl: baseUrlDraft.trim() || null,
      ...(apiProtocolDraft.trim() && apiProtocolDraft !== selectedProvider.defaultApi
        ? { api: apiProtocolDraft.trim() }
        : {}),
      ...(selectedProvider.isCustom && customModelIdValue
        ? {
            customModels: [
              {
                id: customModelIdValue,
                name: existingModel?.name || customModelIdValue,
                reasoning: providerReasoningDraft,
                contextWindow: existingModel?.contextWindow,
                maxTokens: existingModel?.maxTokens,
              },
            ],
          }
        : {}),
    });
  };

  const handleClearKey = async () => {
    if (!selectedProvider) return;
    await saveProviderConfig({
      providerId: selectedProvider.id,
      clearApiKey: true,
    });
    setApiKeyDraft("");
  };

  const handleTest = async () => {
    if (!selectedProvider) return;
    await testProviderConnection({
      providerId: selectedProvider.id,
      ...(testModelDraft.trim() ? { modelId: testModelDraft.trim() } : {}),
      ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      ...(baseUrlDraft.trim() ? { baseUrl: baseUrlDraft.trim() } : {}),
      ...(apiProtocolDraft.trim() ? { api: apiProtocolDraft.trim() } : {}),
    });
  };

  const handleCreateCustom = async (e: FormEvent) => {
    e.preventDefault();
    const id = customId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, "-");
    const baseUrl = customBaseUrl.trim();
    const modelId = customModelId.trim();
    if (!id || !baseUrl || !modelId) return;

    await saveProviderConfig({
      providerId: id,
      providerName: customName.trim() || id,
      baseUrl,
      api: "openai-completions",
      ...(customApiKey.trim() ? { apiKey: customApiKey.trim() } : {}),
      customModels: [{ id: modelId, name: modelId, reasoning: customReasoning }],
    });
    setShowCustomForm(false);
    setSelectedId(id);
    setCustomId("");
    setCustomName("");
    setCustomModelId("");
    setCustomApiKey("");
    setCustomReasoning(false);
  };

  return (
    <div className="flex h-full min-h-0 gap-4">
      <div className="flex w-56 shrink-0 flex-col border-r border-[var(--pc-border)] pr-3">
        <input
          type="text"
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
          placeholder={t.settings.searchProvidersPlaceholder}
          className="mb-2 rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
        />

        <button
          type="button"
          data-testid="add-custom-provider-btn"
          onClick={() => {
            clearTestResult();
            setShowCustomForm((prev) => !prev);
          }}
          className="mb-2 flex items-center justify-center gap-1 rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] px-2 py-1 text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t.settings.addCustomProvider}</span>
        </button>

        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1">
          {filteredProviders.map((provider) => {
            const isActive = !showCustomForm && selectedProvider?.id === provider.id;
            return (
              <button
                key={provider.id}
                type="button"
                data-testid={`provider-item-${provider.id}`}
                onClick={() => {
                  setShowCustomForm(false);
                  clearTestResult();
                  setSelectedId(provider.id);
                }}
                className={`flex w-full items-center justify-between rounded-[3px] px-2 py-1.5 text-left text-xs transition-colors ${
                  isActive
                    ? "bg-[var(--pc-bg-selection)] text-[var(--pc-bg-selection-text)]"
                    : "text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
                }`}
              >
                <span className="truncate font-medium">{provider.name}</span>
                {provider.hasKey && (
                  <span
                    className={`ml-1.5 h-2 w-2 shrink-0 rounded-full ${
                      isActive ? "bg-white" : "bg-[var(--pc-success)]"
                    }`}
                    title={t.settings.configuredBadge}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-w-0 flex-1 overflow-y-auto pr-1">
        {showCustomForm ? (
          <form onSubmit={(e) => void handleCreateCustom(e)} className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--pc-text-bright)]">
              {t.settings.customProviderHeading}
            </h3>

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs">
                <span className="mb-1 block text-[var(--pc-text-muted)]">
                  {t.settings.customIdLabel}
                </span>
                <input
                  required
                  value={customId}
                  onChange={(e) => setCustomId(e.target.value)}
                  placeholder={t.settings.customIdPlaceholder}
                  className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
                />
              </label>

              <label className="block text-xs">
                <span className="mb-1 block text-[var(--pc-text-muted)]">
                  {t.settings.customNameLabel}
                </span>
                <input
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder={t.settings.customNamePlaceholder}
                  className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
                />
              </label>
            </div>

            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.customBaseUrlLabel}
              </span>
              <input
                required
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder={t.settings.customBaseUrlPlaceholder}
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.customModelIdLabel}
              </span>
              <input
                required
                value={customModelId}
                onChange={(e) => setCustomModelId(e.target.value)}
                placeholder={t.settings.customModelIdPlaceholder}
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.customApiKeyLabel}
              </span>
              <input
                type="password"
                value={customApiKey}
                onChange={(e) => setCustomApiKey(e.target.value)}
                placeholder={t.settings.apiKeyPlaceholder}
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              />
            </label>

            <label className="flex items-center gap-2 text-xs text-[var(--pc-text)]">
              <input
                type="checkbox"
                data-testid="custom-provider-reasoning"
                checked={customReasoning}
                onChange={(e) => setCustomReasoning(e.target.checked)}
                className="accent-[var(--pc-accent)]"
              />
              <span>{t.settings.customReasoningLabel}</span>
            </label>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={saving}
                className="rounded-[3px] bg-[var(--pc-accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:opacity-50"
              >
                {t.settings.createProviderButton}
              </button>
              <button
                type="button"
                onClick={() => setShowCustomForm(false)}
                className="rounded-[3px] border border-[var(--pc-border-strong)] px-3 py-1.5 text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
              >
                {t.tabs.cancel}
              </button>
            </div>
          </form>
        ) : selectedProvider ? (
          <form onSubmit={(e) => void handleSaveProvider(e)} className="space-y-3.5">
            <div className="flex items-center justify-between border-b border-[var(--pc-border)] pb-2.5">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-[var(--pc-text-bright)]">
                    {selectedProvider.name}
                  </h3>
                  <span className="rounded bg-[var(--pc-bg-hover)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--pc-text-muted)]">
                    {selectedProvider.id}
                  </span>
                  {selectedProvider.isCustom && (
                    <span className="rounded bg-[var(--pc-bg-active)] px-1.5 py-0.5 text-[10px] text-[var(--pc-text)]">
                      {t.settings.customBadge}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--pc-text-muted)]">
                  {authSourceLabel(selectedProvider.authSource, t)}
                  {selectedProvider.maskedKey ? ` • ${selectedProvider.maskedKey}` : ""}
                </p>
              </div>

              {selectedProvider.isCustom && (
                <button
                  type="button"
                  onClick={() => void deleteCustomProvider({ providerId: selectedProvider.id })}
                  className="flex items-center gap-1 rounded-[3px] border border-[var(--pc-danger-border)] px-2 py-1 text-[11px] text-[var(--pc-danger-text)] hover:bg-[var(--pc-danger-bg)]"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{t.settings.deleteProviderButton}</span>
                </button>
              )}
            </div>

            {selectedProvider.maskedKey && (
              <div
                data-testid="provider-masked-key"
                className="flex items-center justify-between rounded-[3px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-3 py-2 text-xs"
              >
                <span className="flex items-center gap-1.5 text-[var(--pc-text-muted)]">
                  <KeyRound className="h-3.5 w-3.5 text-[var(--pc-success)]" />
                  <span>{t.settings.storedKeyLabel}:</span>
                </span>
                <code className="font-mono text-[var(--pc-text-bright)]">
                  {selectedProvider.maskedKey}
                </code>
              </div>
            )}

            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.onboarding.apiKeyLabel}
              </span>
              <input
                type="password"
                data-testid="provider-apikey-input"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={t.settings.apiKeyPlaceholder}
                autoComplete="off"
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.baseUrlLabel}
              </span>
              <input
                type="url"
                data-testid="provider-baseurl-input"
                value={baseUrlDraft}
                onChange={(e) => setBaseUrlDraft(e.target.value)}
                placeholder={selectedProvider.models[0]?.baseUrl || t.settings.baseUrlPlaceholder}
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs">
                <span className="mb-1 block text-[var(--pc-text-muted)]">
                  {t.settings.apiProtocolLabel}
                </span>
                <select
                  data-testid="provider-api-select"
                  value={apiProtocolDraft}
                  onChange={(e) => setApiProtocolDraft(e.target.value)}
                  className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
                >
                  {Array.from(
                    new Set([
                      selectedProvider.defaultApi || "openai-completions",
                      "openai-completions",
                      "openai-responses",
                      "anthropic-messages",
                      "google-generative-ai",
                    ]),
                  ).map((apiOpt) => (
                    <option key={apiOpt} value={apiOpt}>
                      {apiOpt}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs">
                <span className="mb-1 block text-[var(--pc-text-muted)]">
                  {t.settings.modelForTestLabel}
                </span>
                <input
                  type="text"
                  data-testid="provider-test-model-input"
                  list={`models-${selectedProvider.id}`}
                  value={testModelDraft}
                  onChange={(e) => setTestModelDraft(e.target.value)}
                  placeholder={t.settings.modelForTestPlaceholder}
                  className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2.5 py-1.5 font-mono text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
                />
                <datalist id={`models-${selectedProvider.id}`}>
                  {selectedProvider.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </datalist>
              </label>
            </div>

            {selectedProvider.isCustom && (
              <label className="flex items-center gap-2 text-xs text-[var(--pc-text)]">
                <input
                  type="checkbox"
                  data-testid="provider-reasoning-toggle"
                  checked={providerReasoningDraft}
                  onChange={(e) => setProviderReasoningDraft(e.target.checked)}
                  className="accent-[var(--pc-accent)]"
                />
                <span>{t.settings.customReasoningLabel}</span>
              </label>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                data-testid="provider-save-btn"
                disabled={saving}
                className="rounded-[3px] bg-[var(--pc-accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:opacity-50"
              >
                {t.settings.saveKeyButton}
              </button>

              <button
                type="button"
                data-testid="provider-test-btn"
                disabled={testing}
                onClick={() => void handleTest()}
                className="rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] px-3 py-1.5 text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] disabled:opacity-50"
              >
                {testing ? t.settings.testingButton : t.settings.testConnectionButton}
              </button>

              {selectedProvider.hasKey && (
                <button
                  type="button"
                  data-testid="provider-clear-btn"
                  disabled={saving}
                  onClick={() => void handleClearKey()}
                  className="rounded-[3px] border border-[var(--pc-danger-border)] px-3 py-1.5 text-xs text-[var(--pc-danger-text)] hover:bg-[var(--pc-danger-bg)] disabled:opacity-50"
                >
                  {t.settings.clearKeyButton}
                </button>
              )}
            </div>

            {lastTestResult && lastTestResult.providerId === selectedProvider.id && (
              <div
                data-testid="provider-test-result"
                className={`flex items-start gap-2 rounded-[3px] border px-3 py-2 text-xs ${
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
                <span className="break-words">
                  {lastTestResult.ok
                    ? t.settings.testSuccess(
                        lastTestResult.latencyMs,
                        lastTestResult.replyPreview ?? "OK",
                      )
                    : t.settings.testFailure(lastTestResult.errorMessage ?? "Unknown error")}
                </span>
              </div>
            )}
          </form>
        ) : null}
      </div>
    </div>
  );
}
