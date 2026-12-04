import { type Static, Type } from "typebox";

export const UiThemeSchema = Type.Union([Type.Literal("dark"), Type.Literal("light")]);
export type UiTheme = Static<typeof UiThemeSchema>;

export const UiLocaleSchema = Type.Union([Type.Literal("en"), Type.Literal("zh-CN")]);
export type UiLocale = Static<typeof UiLocaleSchema>;

export const ThinkingLevelSchema = Type.Union([
  Type.Literal("off"),
  Type.Literal("minimal"),
  Type.Literal("low"),
  Type.Literal("medium"),
  Type.Literal("high"),
  Type.Literal("xhigh"),
  Type.Literal("max"),
]);
export type ThinkingLevel = Static<typeof ThinkingLevelSchema>;

export const THINKING_LEVEL_ORDER: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/** Validate and normalize an untrusted thinking level string onto the known enum. */
export function normalizeThinkingLevel(
  value: string | undefined | null,
  fallback: ThinkingLevel = "medium",
): ThinkingLevel {
  if (value && (THINKING_LEVEL_ORDER as readonly string[]).includes(value)) {
    return value as ThinkingLevel;
  }
  return fallback;
}

/**
 * Clamp a requested thinking level onto the set supported by a specific model,
 * matching Pi SDK's upward-then-downward resolution semantics.
 */
export function clampThinkingToSupported(
  supportedLevels: readonly ThinkingLevel[],
  requested: ThinkingLevel,
): ThinkingLevel {
  if (supportedLevels.length === 0) return "off";
  const supported = new Set<ThinkingLevel>(supportedLevels);
  if (supported.has(requested)) return requested;
  const idx = THINKING_LEVEL_ORDER.indexOf(requested);
  if (idx === -1) return supportedLevels[0] ?? "off";
  for (let i = idx + 1; i < THINKING_LEVEL_ORDER.length; i += 1) {
    const candidate = THINKING_LEVEL_ORDER[i];
    if (candidate && supported.has(candidate)) return candidate;
  }
  for (let i = idx - 1; i >= 0; i -= 1) {
    const candidate = THINKING_LEVEL_ORDER[i];
    if (candidate && supported.has(candidate)) return candidate;
  }
  return supportedLevels[0] ?? "off";
}

export const AuthSourceSchema = Type.Union([
  Type.Literal("stored"),
  Type.Literal("runtime"),
  Type.Literal("environment"),
  Type.Literal("fallback"),
  Type.Literal("models_json_key"),
  Type.Literal("models_json_command"),
  Type.Literal("none"),
]);
export type AuthSource = Static<typeof AuthSourceSchema>;

export const ProviderModelSummarySchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 1 }),
  api: Type.String({ minLength: 1 }),
  baseUrl: Type.String(),
  reasoning: Type.Boolean(),
  supportedThinkingLevels: Type.Array(ThinkingLevelSchema),
  contextWindow: Type.Integer({ minimum: 1 }),
  maxTokens: Type.Integer({ minimum: 1 }),
});
export type ProviderModelSummary = Static<typeof ProviderModelSummarySchema>;

export const ProviderStatusInfoSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 1 }),
  isCustom: Type.Boolean(),
  hasKey: Type.Boolean(),
  maskedKey: Type.Union([Type.String(), Type.Null()]),
  authSource: AuthSourceSchema,
  baseUrlOverride: Type.Union([Type.String(), Type.Null()]),
  defaultApi: Type.String(),
  models: Type.Array(ProviderModelSummarySchema),
});
export type ProviderStatusInfo = Static<typeof ProviderStatusInfoSchema>;

export const SettingsStateSchema = Type.Object({
  agentDir: Type.String({ minLength: 1 }),
  safeStorageAvailable: Type.Boolean(),
  onboardingCompleted: Type.Boolean(),
  needsOnboarding: Type.Boolean(),
  theme: UiThemeSchema,
  locale: UiLocaleSchema,
  defaultProvider: Type.Union([Type.String(), Type.Null()]),
  defaultModel: Type.Union([Type.String(), Type.Null()]),
  defaultThinkingLevel: ThinkingLevelSchema,
  compactionEnabled: Type.Boolean(),
  compactionReserveTokens: Type.Integer({ minimum: 0 }),
  compactionKeepRecentTokens: Type.Integer({ minimum: 0 }),
  providers: Type.Array(ProviderStatusInfoSchema),
});
export type SettingsState = Static<typeof SettingsStateSchema>;

export const CustomProviderModelInputSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  name: Type.Optional(Type.String()),
  reasoning: Type.Optional(Type.Boolean()),
  supportsImageInput: Type.Optional(Type.Boolean()),
  contextWindow: Type.Optional(Type.Integer({ minimum: 1 })),
  maxTokens: Type.Optional(Type.Integer({ minimum: 1 })),
});
export type CustomProviderModelInput = Static<typeof CustomProviderModelInputSchema>;

export const SaveProviderConfigRequestSchema = Type.Object({
  providerId: Type.String({ minLength: 1 }),
  providerName: Type.Optional(Type.String()),
  apiKey: Type.Optional(Type.String()),
  clearApiKey: Type.Optional(Type.Boolean()),
  baseUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  api: Type.Optional(Type.String()),
  customModels: Type.Optional(Type.Array(CustomProviderModelInputSchema)),
});
export type SaveProviderConfigRequest = Static<typeof SaveProviderConfigRequestSchema>;

export const DeleteCustomProviderRequestSchema = Type.Object({
  providerId: Type.String({ minLength: 1 }),
});
export type DeleteCustomProviderRequest = Static<typeof DeleteCustomProviderRequestSchema>;

export const TestProviderConnectionRequestSchema = Type.Object({
  providerId: Type.String({ minLength: 1 }),
  modelId: Type.Optional(Type.String()),
  apiKey: Type.Optional(Type.String()),
  baseUrl: Type.Optional(Type.String()),
  api: Type.Optional(Type.String()),
});
export type TestProviderConnectionRequest = Static<typeof TestProviderConnectionRequestSchema>;

export const TestProviderConnectionResultSchema = Type.Object({
  ok: Type.Boolean(),
  latencyMs: Type.Number({ minimum: 0 }),
  providerId: Type.String({ minLength: 1 }),
  modelId: Type.String(),
  replyPreview: Type.Optional(Type.String()),
  errorMessage: Type.Optional(Type.String()),
});
export type TestProviderConnectionResult = Static<typeof TestProviderConnectionResultSchema>;

export const UpdateSettingsRequestSchema = Type.Object({
  theme: Type.Optional(UiThemeSchema),
  locale: Type.Optional(UiLocaleSchema),
  onboardingCompleted: Type.Optional(Type.Boolean()),
  defaultProvider: Type.Optional(Type.String({ minLength: 1 })),
  defaultModel: Type.Optional(Type.String({ minLength: 1 })),
  defaultThinkingLevel: Type.Optional(ThinkingLevelSchema),
  compactionEnabled: Type.Optional(Type.Boolean()),
  compactionReserveTokens: Type.Optional(Type.Integer({ minimum: 1024 })),
  compactionKeepRecentTokens: Type.Optional(Type.Integer({ minimum: 512 })),
});
export type UpdateSettingsRequest = Static<typeof UpdateSettingsRequestSchema>;
