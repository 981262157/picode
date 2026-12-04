import type { AgentStateSnapshot, SettingsState } from "@picode/protocol";
import { describe, expect, it } from "vitest";
import { formatSupportedLevelsSummary, resolveToolbarThinkingState } from "./thinking-display";

function createSettingsFixture(overrides?: Partial<SettingsState>): SettingsState {
  return {
    agentDir: "D:/tmp/pi-agent",
    safeStorageAvailable: true,
    onboardingCompleted: true,
    needsOnboarding: false,
    theme: "dark",
    locale: "zh-CN",
    defaultProvider: "deepseek",
    defaultModel: "deepseek-v4-pro",
    defaultThinkingLevel: "max",
    compactionEnabled: true,
    compactionReserveTokens: 16384,
    compactionKeepRecentTokens: 20000,
    providers: [
      {
        id: "deepseek",
        name: "DeepSeek",
        isCustom: false,
        hasKey: true,
        maskedKey: "sk-***1234",
        authSource: "runtime",
        baseUrlOverride: null,
        defaultApi: "openai-completions",
        models: [
          {
            id: "deepseek-v4-pro",
            name: "DeepSeek V4 Pro",
            api: "openai-completions",
            baseUrl: "https://api.deepseek.com",
            reasoning: true,
            supportedThinkingLevels: ["off", "high", "max"],
            contextWindow: 128000,
            maxTokens: 8192,
          },
          {
            id: "deepseek-chat",
            name: "DeepSeek Chat",
            api: "openai-completions",
            baseUrl: "https://api.deepseek.com",
            reasoning: false,
            supportedThinkingLevels: ["off"],
            contextWindow: 128000,
            maxTokens: 8192,
          },
        ],
      },
    ],
    ...overrides,
  };
}

function createAgentFixture(overrides?: Partial<AgentStateSnapshot>): AgentStateSnapshot {
  return {
    sessionId: "sess-1",
    cwd: "D:/ws",
    isStreaming: false,
    activeModel: {
      provider: "deepseek",
      id: "deepseek-v4-pro",
      name: "DeepSeek V4 Pro",
      supportsImageInput: false,
      supportedThinkingLevels: ["off", "high", "max"],
    },
    thinkingLevel: "max",
    permissionMode: "ask",
    activeTools: ["read"],
    pendingSteering: [],
    pendingFollowUp: [],
    contextUsage: null,
    ...overrides,
  };
}

describe("resolveToolbarThinkingState", () => {
  it("shows exact supported levels and highlights max cleanly on deepseek-v4-pro", () => {
    const resolved = resolveToolbarThinkingState(createAgentFixture(), createSettingsFixture());
    expect(resolved.supportedThinkingLevels).toEqual(["off", "high", "max"]);
    expect(resolved.effectiveThinkingLevel).toBe("max");
    expect(resolved.thinkingUnsupported).toBe(false);
    expect(resolved.showsAdaptedHint).toBe(false);
    expect(formatSupportedLevelsSummary(resolved.supportedThinkingLevels)).toBe("Off / High / Max");
  });

  it("highlights actual clamped level when saved preference differs from active model support", () => {
    const settings = createSettingsFixture({ defaultThinkingLevel: "medium" });
    const agent = createAgentFixture({ thinkingLevel: "high" });
    const resolved = resolveToolbarThinkingState(agent, settings);
    expect(resolved.supportedThinkingLevels).toEqual(["off", "high", "max"]);
    expect(resolved.requestedThinkingLevel).toBe("medium");
    expect(resolved.effectiveThinkingLevel).toBe("high");
    expect(resolved.showsAdaptedHint).toBe(true);
  });

  it("marks non-reasoning models as thinkingUnsupported with only off available", () => {
    const settings = createSettingsFixture({
      defaultModel: "deepseek-chat",
      defaultThinkingLevel: "high",
    });
    const agent = createAgentFixture({
      activeModel: {
        provider: "deepseek",
        id: "deepseek-chat",
        name: "DeepSeek Chat",
        supportsImageInput: false,
        supportedThinkingLevels: ["off"],
      },
      thinkingLevel: "off",
    });
    const resolved = resolveToolbarThinkingState(agent, settings);
    expect(resolved.supportedThinkingLevels).toEqual(["off"]);
    expect(resolved.effectiveThinkingLevel).toBe("off");
    expect(resolved.thinkingUnsupported).toBe(true);
    expect(resolved.showsAdaptedHint).toBe(false);
  });
});
