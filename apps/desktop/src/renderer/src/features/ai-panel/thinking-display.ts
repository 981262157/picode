import {
  type AgentStateSnapshot,
  clampThinkingToSupported,
  type ProviderModelSummary,
  type SettingsState,
  THINKING_LEVEL_ORDER,
  type ThinkingLevel,
} from "@picode/protocol";

export const THINKING_LEVEL_LABELS: Record<ThinkingLevel, string> = {
  off: "Off",
  minimal: "Min",
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
};

const DEFAULT_REASONING_LEVELS: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
];

export interface ResolvedToolbarThinkingState {
  activeProviderId: string | null;
  activeModelId: string | null;
  supportedThinkingLevels: ThinkingLevel[];
  requestedThinkingLevel: ThinkingLevel;
  effectiveThinkingLevel: ThinkingLevel;
  thinkingUnsupported: boolean;
  showsAdaptedHint: boolean;
}

function findSummaryModel(
  settings: SettingsState | null,
  providerId: string | null,
  modelId: string | null,
): ProviderModelSummary | undefined {
  if (!settings || !providerId || !modelId) return undefined;
  return settings.providers.find((p) => p.id === providerId)?.models.find((m) => m.id === modelId);
}

/**
 * Derive the real supported thinking levels and active effective level
 * from runtime agent state and settings metadata so the UI always highlights
 * what the model is actually running.
 */
export function resolveToolbarThinkingState(
  agentState: AgentStateSnapshot | null,
  settings: SettingsState | null,
): ResolvedToolbarThinkingState {
  const activeProviderId = agentState?.activeModel?.provider ?? settings?.defaultProvider ?? null;
  const activeModelId = agentState?.activeModel?.id ?? settings?.defaultModel ?? null;

  const summary = findSummaryModel(settings, activeProviderId, activeModelId);

  let rawSupported: readonly ThinkingLevel[];
  if (
    agentState?.activeModel &&
    agentState.activeModel.provider === activeProviderId &&
    agentState.activeModel.id === activeModelId &&
    agentState.activeModel.supportedThinkingLevels.length > 0
  ) {
    rawSupported = agentState.activeModel.supportedThinkingLevels;
  } else if (summary && summary.supportedThinkingLevels.length > 0) {
    rawSupported = summary.supportedThinkingLevels;
  } else if (summary && !summary.reasoning) {
    rawSupported = ["off"];
  } else {
    rawSupported = DEFAULT_REASONING_LEVELS;
  }

  const supportedSet = new Set<ThinkingLevel>(rawSupported);
  const ordered = THINKING_LEVEL_ORDER.filter((lvl) => supportedSet.has(lvl));
  const supportedThinkingLevels: ThinkingLevel[] = ordered.length > 0 ? [...ordered] : ["off"];

  const requestedThinkingLevel: ThinkingLevel =
    settings?.defaultThinkingLevel ?? agentState?.thinkingLevel ?? "medium";

  const runtimeLevel = agentState?.thinkingLevel;
  const effectiveThinkingLevel: ThinkingLevel =
    runtimeLevel && supportedSet.has(runtimeLevel)
      ? runtimeLevel
      : clampThinkingToSupported(supportedThinkingLevels, requestedThinkingLevel);

  const thinkingUnsupported =
    supportedThinkingLevels.length === 0 ||
    (supportedThinkingLevels.length === 1 && supportedThinkingLevels[0] === "off");

  const showsAdaptedHint =
    !thinkingUnsupported && requestedThinkingLevel !== effectiveThinkingLevel;

  return {
    activeProviderId,
    activeModelId,
    supportedThinkingLevels,
    requestedThinkingLevel,
    effectiveThinkingLevel,
    thinkingUnsupported,
    showsAdaptedHint,
  };
}

export function formatSupportedLevelsSummary(levels: readonly ThinkingLevel[]): string {
  return levels.map((lvl) => THINKING_LEVEL_LABELS[lvl]).join(" / ");
}
