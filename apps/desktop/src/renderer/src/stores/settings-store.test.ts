import type { PicodeBridge, SettingsState } from "@picode/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "./settings-store";

function createBaseSettingsState(overrides?: Partial<SettingsState>): SettingsState {
  return {
    agentDir: "D:/tmp/pi-agent",
    safeStorageAvailable: true,
    onboardingCompleted: false,
    needsOnboarding: true,
    theme: "dark",
    locale: "en",
    defaultProvider: null,
    defaultModel: null,
    defaultThinkingLevel: "medium",
    compactionEnabled: true,
    compactionReserveTokens: 16384,
    compactionKeepRecentTokens: 20000,
    providers: [
      {
        id: "openai",
        name: "OpenAI",
        isCustom: false,
        hasKey: false,
        maskedKey: null,
        authSource: "none",
        baseUrlOverride: null,
        defaultApi: "openai-responses",
        models: [
          {
            id: "gpt-4.1-mini",
            name: "GPT-4.1 mini",
            api: "openai-responses",
            baseUrl: "https://api.openai.com/v1",
            reasoning: false,
            supportedThinkingLevels: ["off"],
            contextWindow: 128000,
            maxTokens: 16384,
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("useSettingsStore (Slice 1.4)", () => {
  beforeEach(() => {
    const initial = createBaseSettingsState();
    const baseProvider = initial.providers[0];
    if (!baseProvider) {
      throw new Error("Expected base provider in test fixture");
    }
    const mockBridge: Partial<PicodeBridge> = {
      getSettingsState: vi.fn(async () => initial),
      saveProviderConfig: vi.fn(async (req) =>
        createBaseSettingsState({
          needsOnboarding: false,
          providers: [
            {
              ...baseProvider,
              hasKey: !req.clearApiKey,
              maskedKey: req.clearApiKey ? null : "sk-***1234",
              authSource: req.clearApiKey ? "none" : "runtime",
            },
          ],
        }),
      ),
      testProviderConnection: vi.fn(async (req) => ({
        ok: true,
        latencyMs: 42,
        providerId: req.providerId,
        modelId: req.modelId ?? "gpt-4.1-mini",
        replyPreview: "OK",
      })),
      updateSettings: vi.fn(async (req) =>
        createBaseSettingsState({
          theme: req.theme ?? "dark",
          locale: req.locale ?? "en",
          onboardingCompleted: req.onboardingCompleted ?? false,
          needsOnboarding: !(req.onboardingCompleted ?? false),
        }),
      ),
    };

    vi.stubGlobal("window", { picodeBridge: mockBridge });
    useSettingsStore.setState({
      settings: null,
      theme: "dark",
      locale: "en",
      loading: false,
      saving: false,
      testing: false,
      settingsOpen: false,
      settingsTab: "providers",
      lastTestResult: null,
      errorMessage: null,
    });
  });

  it("hydrates settings, saves masked credentials, tests connection, and updates theme/locale", async () => {
    await useSettingsStore.getState().hydrateSettings();
    expect(useSettingsStore.getState().settings?.needsOnboarding).toBe(true);

    await useSettingsStore.getState().saveProviderConfig({
      providerId: "openai",
      apiKey: "sk-plain-1234",
    });
    expect(useSettingsStore.getState().settings?.providers[0]?.maskedKey).toBe("sk-***1234");

    const conn = await useSettingsStore
      .getState()
      .testProviderConnection({ providerId: "openai", modelId: "gpt-4.1-mini" });
    expect(conn.ok).toBe(true);
    expect(useSettingsStore.getState().lastTestResult?.replyPreview).toBe("OK");

    await useSettingsStore.getState().updateSettings({
      theme: "light",
      locale: "zh-CN",
      onboardingCompleted: true,
    });
    expect(useSettingsStore.getState().theme).toBe("light");
    expect(useSettingsStore.getState().locale).toBe("zh-CN");
    expect(useSettingsStore.getState().settings?.onboardingCompleted).toBe(true);
  });
});
