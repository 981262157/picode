import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { ModelRuntime, SettingsManager } from "@earendil-works/pi-coding-agent";
import {
  type AgentPermissionMode,
  type AuthSource,
  type DeleteCustomProviderRequest,
  normalizeThinkingLevel,
  type ProviderModelSummary,
  type ProviderStatusInfo,
  type SaveProviderConfigRequest,
  type SettingsState,
  type TestProviderConnectionRequest,
  type TestProviderConnectionResult,
  THINKING_LEVEL_ORDER,
  type ThinkingLevel,
  type UiLocale,
  type UiTheme,
  type UpdateSettingsRequest,
} from "@picode/protocol";

export interface SecretEncryptor {
  isAvailable: () => boolean | Promise<boolean>;
  encrypt: (plaintext: string) => string | Promise<string>;
  decrypt: (payload: string) => string | Promise<string>;
}

interface EncryptedVaultEntry {
  mode: "safeStorage" | "plain";
  payload: string;
}

interface EncryptedVaultFile {
  version: 1;
  entries: Record<string, EncryptedVaultEntry>;
}

interface UiPreferencesFile {
  theme: UiTheme;
  locale: UiLocale;
  onboardingCompleted: boolean;
  permissionMode: AgentPermissionMode;
}

interface CustomModelConfig {
  id: string;
  name?: string;
  api?: string;
  reasoning?: boolean;
  thinkingLevelMap?: Parameters<typeof getSupportedThinkingLevels>[0]["thinkingLevelMap"];
  input?: Array<"text" | "image">;
  cost?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
  contextWindow?: number;
  maxTokens?: number;
}

interface CustomProviderFileEntry {
  name?: string;
  baseUrl?: string;
  api?: string;
  models?: CustomModelConfig[];
}

interface ModelsJsonFile {
  providers: Record<string, CustomProviderFileEntry>;
}

export interface SettingsCenterServiceOptions {
  agentDir: string;
  cwd?: string;
  encryptor?: SecretEncryptor;
}

const DEFAULT_THINKING_LEVEL: ThinkingLevel = "medium";
const DEFAULT_RESERVE_TOKENS = 16384;
const DEFAULT_KEEP_RECENT_TOKENS = 20000;

const PRIORITY_PROVIDER_IDS = [
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "openrouter",
  "xiaomi",
  "zai",
  "zai-coding-cn",
  "groq",
  "mistral",
  "xai",
];

const NOOP_ENCRYPTOR: SecretEncryptor = {
  isAvailable: () => false,
  encrypt: (plaintext) => plaintext,
  decrypt: (payload) => payload,
};

/** Produce a non-reversible masked representation of an API key for UI display. */
export function maskApiKey(rawKey: string | null | undefined): string | null {
  if (!rawKey) return null;
  const trimmed = rawKey.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return "***";
  const prefix = trimmed.startsWith("sk-") ? "sk-" : trimmed.slice(0, 3);
  return `${prefix}***${trimmed.slice(-4)}`;
}

function readJsonFileSafe<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonFileSecure(filePath: string, data: unknown, restrictedMode = false): void {
  const dir = join(filePath, "..");
  mkdirSync(dir, { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: "utf8",
    ...(restrictedMode ? { mode: 0o600 } : {}),
  });
}

function extractSupportedThinkingLevels(
  model: Parameters<typeof getSupportedThinkingLevels>[0],
): ThinkingLevel[] {
  const supportedSet = new Set<string>(getSupportedThinkingLevels(model));
  const ordered = THINKING_LEVEL_ORDER.filter((level) => supportedSet.has(level));
  return ordered.length > 0 ? [...ordered] : ["off"];
}

export class SettingsCenterService {
  private readonly agentDir: string;
  private cwd: string;
  private readonly encryptor: SecretEncryptor;
  private readonly vaultPath: string;
  private readonly modelsPath: string;
  private readonly authPath: string;
  private readonly preferencesPath: string;
  private readonly settingsPath: string;

  private readonly vaultKeys = new Map<string, string>();
  private modelRuntime!: ModelRuntime;
  private settingsManager!: SettingsManager;
  private builtInProviderIds = new Set<string>();
  private encryptionAvailable = false;
  private preferences: UiPreferencesFile = {
    theme: "dark",
    locale: "en",
    onboardingCompleted: false,
    permissionMode: "ask",
  };
  private opQueue: Promise<unknown> = Promise.resolve();

  private constructor(options: SettingsCenterServiceOptions) {
    this.agentDir = options.agentDir;
    this.cwd = options.cwd ?? options.agentDir;
    this.encryptor = options.encryptor ?? NOOP_ENCRYPTOR;
    this.vaultPath = join(this.agentDir, "credentials.enc.json");
    this.modelsPath = join(this.agentDir, "models.json");
    this.authPath = join(this.agentDir, "auth.json");
    this.preferencesPath = join(this.agentDir, "picode-preferences.json");
    this.settingsPath = join(this.agentDir, "settings.json");
  }

  static async create(options: SettingsCenterServiceOptions): Promise<SettingsCenterService> {
    const service = new SettingsCenterService(options);
    await service.initialize();
    return service;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(fn, fn);
    this.opQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async initialize(): Promise<void> {
    mkdirSync(this.agentDir, { recursive: true });
    this.encryptionAvailable = await this.encryptor.isAvailable();
    this.loadPreferencesFromDisk();
    await this.loadVaultFromDisk();

    this.settingsManager = SettingsManager.create(this.cwd, this.agentDir);

    const hasCustomModelsFile =
      existsSync(this.modelsPath) && Object.keys(this.readModelsConfig().providers).length > 0;
    if (!hasCustomModelsFile) {
      // Fast path: create ModelRuntime once on clean startup instead of instantiating twice.
      await this.rebuildModelRuntime(null);
      this.builtInProviderIds = new Set(this.modelRuntime.getProviders().map((p) => p.id));
      return;
    }

    const baselineRuntime = await ModelRuntime.create({ refreshOnCreate: false });
    this.builtInProviderIds = new Set(baselineRuntime.getProviders().map((p) => p.id));
    await this.rebuildModelRuntime(this.modelsPath);
  }

  private loadPreferencesFromDisk(): void {
    const parsed = readJsonFileSafe<Partial<UiPreferencesFile>>(this.preferencesPath);
    const rawPermission = parsed?.permissionMode;
    this.preferences = {
      theme: parsed?.theme === "light" ? "light" : "dark",
      locale: parsed?.locale === "zh-CN" ? "zh-CN" : "en",
      onboardingCompleted: parsed?.onboardingCompleted === true,
      permissionMode:
        rawPermission === "auto" || rawPermission === "readOnly" ? rawPermission : "ask",
    };
  }

  private savePreferencesToDisk(): void {
    writeJsonFileSecure(this.preferencesPath, this.preferences);
  }

  private async loadVaultFromDisk(): Promise<void> {
    this.vaultKeys.clear();
    const parsed = readJsonFileSafe<Partial<EncryptedVaultFile>>(this.vaultPath);
    if (!parsed || typeof parsed.entries !== "object" || !parsed.entries) {
      return;
    }

    for (const [providerId, entry] of Object.entries(parsed.entries)) {
      if (!entry || typeof entry.payload !== "string") continue;
      try {
        const decrypted =
          entry.mode === "safeStorage"
            ? this.encryptionAvailable
              ? await this.encryptor.decrypt(entry.payload)
              : null
            : entry.payload;
        if (decrypted?.trim()) {
          this.vaultKeys.set(providerId, decrypted.trim());
        }
      } catch (err) {
        console.warn(`[credentials] Failed to decrypt key for ${providerId}:`, err);
      }
    }
  }

  private async saveVaultToDisk(): Promise<void> {
    const entries: Record<string, EncryptedVaultEntry> = {};
    this.encryptionAvailable = await this.encryptor.isAvailable();
    const useSafeStorage = this.encryptionAvailable;

    for (const [providerId, plainKey] of this.vaultKeys.entries()) {
      entries[providerId] = useSafeStorage
        ? { mode: "safeStorage", payload: await this.encryptor.encrypt(plainKey) }
        : { mode: "plain", payload: plainKey };
    }

    const file: EncryptedVaultFile = { version: 1, entries };
    writeJsonFileSecure(this.vaultPath, file, true);
  }

  private readModelsConfig(): ModelsJsonFile {
    const parsed = readJsonFileSafe<Partial<ModelsJsonFile>>(this.modelsPath);
    if (parsed && typeof parsed.providers === "object" && parsed.providers !== null) {
      return { providers: { ...parsed.providers } };
    }
    return { providers: {} };
  }

  private writeModelsConfig(config: ModelsJsonFile): void {
    if (Object.keys(config.providers).length === 0) {
      writeJsonFileSecure(this.modelsPath, { providers: {} });
      return;
    }
    writeJsonFileSecure(this.modelsPath, config);
  }

  private async rebuildModelRuntime(overrideModelsPath?: string | null): Promise<void> {
    const modelsPathToLoad =
      overrideModelsPath !== undefined
        ? overrideModelsPath
        : existsSync(this.modelsPath)
          ? this.modelsPath
          : null;
    this.modelRuntime = await ModelRuntime.create({
      authPath: this.authPath,
      modelsPath: modelsPathToLoad,
      refreshOnCreate: false,
    });

    for (const [providerId, key] of this.vaultKeys.entries()) {
      await this.modelRuntime.setRuntimeApiKey(providerId, key);
    }
  }

  async setWorkspaceCwd(cwd: string): Promise<void> {
    await this.enqueue(async () => {
      this.cwd = cwd;
      this.settingsManager = SettingsManager.create(this.cwd, this.agentDir);
    });
  }

  getModelRuntime(): ModelRuntime {
    return this.modelRuntime;
  }

  getSettingsManager(): SettingsManager {
    return this.settingsManager;
  }

  getVaultProviderIds(): string[] {
    return Array.from(this.vaultKeys.keys());
  }

  getUiPreferences(): UiPreferencesFile {
    return { ...this.preferences };
  }

  getPermissionMode(): AgentPermissionMode {
    return this.preferences.permissionMode;
  }

  async setPermissionMode(permissionMode: AgentPermissionMode): Promise<void> {
    await this.enqueue(async () => {
      if (this.preferences.permissionMode !== permissionMode) {
        this.preferences.permissionMode = permissionMode;
        this.savePreferencesToDisk();
      }
    });
  }

  private buildStateSnapshot(): SettingsState {
    const modelsConfig = this.readModelsConfig();
    const providersList = this.modelRuntime.getProviders();
    const providerIdsSeen = new Set<string>();
    const providerInfos: ProviderStatusInfo[] = [];

    const mapProvider = (providerId: string): ProviderStatusInfo | null => {
      if (providerIdsSeen.has(providerId)) return null;
      const runtimeProvider = this.modelRuntime.getProvider(providerId);
      const fileConfig = modelsConfig.providers[providerId];
      if (!runtimeProvider && !fileConfig) return null;

      providerIdsSeen.add(providerId);
      const isCustom = !this.builtInProviderIds.has(providerId);
      const authStatus = this.modelRuntime.getProviderAuthStatus(providerId);
      const vaultKey = this.vaultKeys.get(providerId) ?? null;
      const hasKey = authStatus.configured || vaultKey !== null;
      const maskedKey = vaultKey ? maskApiKey(vaultKey) : authStatus.configured ? "***" : null;

      const models = this.modelRuntime.getModels(providerId);
      const modelSummaries: ProviderModelSummary[] = models.map((m) => ({
        id: m.id,
        name: m.name || m.id,
        api: String(m.api),
        baseUrl: m.baseUrl || "",
        reasoning: Boolean(m.reasoning),
        supportedThinkingLevels: extractSupportedThinkingLevels(m),
        contextWindow: Math.max(1, m.contextWindow || 128000),
        maxTokens: Math.max(1, m.maxTokens || 8192),
      }));

      const authSource: AuthSource = authStatus.configured
        ? (authStatus.source ?? "runtime")
        : vaultKey
          ? "runtime"
          : "none";

      return {
        id: providerId,
        name: fileConfig?.name || runtimeProvider?.name || providerId,
        isCustom,
        hasKey,
        maskedKey,
        authSource,
        baseUrlOverride: fileConfig?.baseUrl ?? null,
        defaultApi: fileConfig?.api || modelSummaries[0]?.api || "openai-completions",
        models: modelSummaries,
      };
    };

    // Priority/configured/custom providers first, then remaining built-ins sorted alphabetically.
    const configuredCustomIds = Object.keys(modelsConfig.providers).filter(
      (id) => !this.builtInProviderIds.has(id),
    );
    const orderedFirst = [
      ...configuredCustomIds,
      ...Array.from(this.vaultKeys.keys()),
      ...PRIORITY_PROVIDER_IDS,
    ];
    for (const id of orderedFirst) {
      const info = mapProvider(id);
      if (info) providerInfos.push(info);
    }

    const remaining = providersList
      .map((p) => p.id)
      .filter((id) => !providerIdsSeen.has(id))
      .sort((a, b) => a.localeCompare(b));
    for (const id of remaining) {
      const info = mapProvider(id);
      if (info) providerInfos.push(info);
    }

    const anyConfiguredProvider = providerInfos.some((p) => p.hasKey);
    const compaction = this.settingsManager.getCompactionSettings();

    return {
      agentDir: this.agentDir,
      safeStorageAvailable: this.encryptionAvailable,
      onboardingCompleted: this.preferences.onboardingCompleted,
      needsOnboarding: !this.preferences.onboardingCompleted && !anyConfiguredProvider,
      theme: this.preferences.theme,
      locale: this.preferences.locale,
      defaultProvider: this.settingsManager.getDefaultProvider() ?? null,
      defaultModel: this.settingsManager.getDefaultModel() ?? null,
      defaultThinkingLevel: normalizeThinkingLevel(
        this.settingsManager.getDefaultThinkingLevel(),
        DEFAULT_THINKING_LEVEL,
      ),
      compactionEnabled: compaction.enabled,
      compactionReserveTokens: compaction.reserveTokens ?? DEFAULT_RESERVE_TOKENS,
      compactionKeepRecentTokens: compaction.keepRecentTokens ?? DEFAULT_KEEP_RECENT_TOKENS,
      providers: providerInfos,
    };
  }

  async getState(): Promise<SettingsState> {
    return this.enqueue(async () => this.buildStateSnapshot());
  }

  async saveProviderConfig(req: SaveProviderConfigRequest): Promise<SettingsState> {
    return this.enqueue(async () => {
      const providerId = req.providerId.trim();
      if (!providerId) {
        throw new Error("providerId must not be empty");
      }

      if (req.clearApiKey) {
        this.vaultKeys.delete(providerId);
        await this.saveVaultToDisk();
        await this.modelRuntime.removeRuntimeApiKey(providerId);
      } else if (req.apiKey !== undefined && req.apiKey.trim().length > 0) {
        const trimmedKey = req.apiKey.trim();
        this.vaultKeys.set(providerId, trimmedKey);
        await this.saveVaultToDisk();
        await this.modelRuntime.setRuntimeApiKey(providerId, trimmedKey);
      }

      const isCustomProvider = !this.builtInProviderIds.has(providerId);
      const shouldTouchModelsJson =
        req.baseUrl !== undefined || req.customModels !== undefined || req.api !== undefined;

      if (shouldTouchModelsJson) {
        const modelsConfig = this.readModelsConfig();
        const existing = modelsConfig.providers[providerId] ?? {};
        const nextEntry: CustomProviderFileEntry = { ...existing };

        if (req.providerName?.trim()) {
          nextEntry.name = req.providerName.trim();
        }
        if (req.api?.trim()) {
          nextEntry.api = req.api.trim();
        } else if (isCustomProvider && !nextEntry.api) {
          nextEntry.api = "openai-completions";
        }

        if (req.baseUrl === null || req.baseUrl === "") {
          delete nextEntry.baseUrl;
        } else if (req.baseUrl !== undefined) {
          nextEntry.baseUrl = req.baseUrl.trim();
        }

        if (req.customModels !== undefined && req.customModels.length > 0) {
          nextEntry.models = req.customModels
            .filter((m) => m.id.trim().length > 0)
            .map((m) => ({
              id: m.id.trim(),
              name: m.name?.trim() || m.id.trim(),
              ...(nextEntry.api ? { api: nextEntry.api } : {}),
              reasoning: Boolean(m.reasoning),
              input: m.supportsImageInput ? ["text", "image"] : ["text"],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: m.contextWindow ?? 128000,
              maxTokens: m.maxTokens ?? 8192,
            }));
        } else if (!isCustomProvider && req.api?.trim()) {
          const existingBuiltinModels = this.modelRuntime.getModels(providerId);
          if (existingBuiltinModels.length > 0) {
            nextEntry.models = existingBuiltinModels.map((m) => ({
              id: m.id,
              name: m.name || m.id,
              api: nextEntry.api,
              reasoning: Boolean(m.reasoning),
              ...(m.thinkingLevelMap ? { thinkingLevelMap: m.thinkingLevelMap } : {}),
              input: m.input?.includes("image") ? ["text", "image"] : ["text"],
              cost: m.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: m.contextWindow || 128000,
              maxTokens: m.maxTokens || 8192,
            }));
          }
        }

        const hasMeaningfulFields =
          Boolean(nextEntry.baseUrl) || Boolean(nextEntry.models && nextEntry.models.length > 0);
        if (hasMeaningfulFields) {
          if (isCustomProvider && !nextEntry.baseUrl) {
            throw new Error(`Custom provider "${providerId}" requires a baseUrl.`);
          }
          if (isCustomProvider && (!nextEntry.models || nextEntry.models.length === 0)) {
            throw new Error(`Custom provider "${providerId}" requires at least one model.`);
          }
          modelsConfig.providers[providerId] = nextEntry;
        } else if (!isCustomProvider) {
          delete modelsConfig.providers[providerId];
        }

        this.writeModelsConfig(modelsConfig);
        await this.rebuildModelRuntime();
      }

      return this.buildStateSnapshot();
    });
  }

  async deleteCustomProvider(req: DeleteCustomProviderRequest): Promise<SettingsState> {
    return this.enqueue(async () => {
      const providerId = req.providerId.trim();
      if (this.builtInProviderIds.has(providerId)) {
        throw new Error(`Built-in provider "${providerId}" cannot be deleted.`);
      }

      this.vaultKeys.delete(providerId);
      await this.saveVaultToDisk();

      const modelsConfig = this.readModelsConfig();
      delete modelsConfig.providers[providerId];
      this.writeModelsConfig(modelsConfig);

      if (this.settingsManager.getDefaultProvider() === providerId) {
        this.settingsManager.setDefaultModelAndProvider("", "");
        await this.settingsManager.flush();
      }

      await this.rebuildModelRuntime();
      return this.buildStateSnapshot();
    });
  }

  async updateSettings(req: UpdateSettingsRequest): Promise<SettingsState> {
    return this.enqueue(async () => {
      let prefChanged = false;
      if (req.theme !== undefined && req.theme !== this.preferences.theme) {
        this.preferences.theme = req.theme;
        prefChanged = true;
      }
      if (req.locale !== undefined && req.locale !== this.preferences.locale) {
        this.preferences.locale = req.locale;
        prefChanged = true;
      }
      if (
        req.onboardingCompleted !== undefined &&
        req.onboardingCompleted !== this.preferences.onboardingCompleted
      ) {
        this.preferences.onboardingCompleted = req.onboardingCompleted;
        prefChanged = true;
      }
      if (prefChanged) {
        this.savePreferencesToDisk();
      }

      let piChanged = false;
      if (req.defaultProvider !== undefined && req.defaultModel !== undefined) {
        this.settingsManager.setDefaultModelAndProvider(req.defaultProvider, req.defaultModel);
        piChanged = true;
      } else if (req.defaultProvider !== undefined) {
        this.settingsManager.setDefaultProvider(req.defaultProvider);
        piChanged = true;
      } else if (req.defaultModel !== undefined) {
        this.settingsManager.setDefaultModel(req.defaultModel);
        piChanged = true;
      }

      if (req.defaultThinkingLevel !== undefined) {
        this.settingsManager.setDefaultThinkingLevel(req.defaultThinkingLevel);
        piChanged = true;
      }

      if (req.compactionEnabled !== undefined) {
        this.settingsManager.setCompactionEnabled(req.compactionEnabled);
        piChanged = true;
      }

      if (piChanged) {
        await this.settingsManager.flush();
      }

      if (
        req.compactionReserveTokens !== undefined ||
        req.compactionKeepRecentTokens !== undefined
      ) {
        await this.settingsManager.flush();
        const rawSettings = readJsonFileSafe<Record<string, unknown>>(this.settingsPath) ?? {};
        const currentCompaction =
          typeof rawSettings.compaction === "object" && rawSettings.compaction !== null
            ? (rawSettings.compaction as Record<string, unknown>)
            : {};
        if (req.compactionReserveTokens !== undefined) {
          currentCompaction.reserveTokens = req.compactionReserveTokens;
        }
        if (req.compactionKeepRecentTokens !== undefined) {
          currentCompaction.keepRecentTokens = req.compactionKeepRecentTokens;
        }
        rawSettings.compaction = currentCompaction;
        writeJsonFileSecure(this.settingsPath, rawSettings);
        await this.settingsManager.reload();
      }

      return this.buildStateSnapshot();
    });
  }

  async testConnection(req: TestProviderConnectionRequest): Promise<TestProviderConnectionResult> {
    const startedAt = Date.now();
    const providerId = req.providerId.trim();

    try {
      const snapshot = await this.enqueue(async () => ({
        runtime: this.modelRuntime,
        storedKey: this.vaultKeys.get(providerId),
        modelsConfig: this.readModelsConfig(),
      }));

      const draftKey = req.apiKey?.trim() || snapshot.storedKey;
      const draftBaseUrl = req.baseUrl?.trim();
      const draftModelId = req.modelId?.trim();

      let targetRuntime = snapshot.runtime;
      const needsEphemeralRuntime =
        Boolean(req.apiKey?.trim()) ||
        Boolean(draftBaseUrl) ||
        !this.builtInProviderIds.has(providerId);

      if (needsEphemeralRuntime) {
        const tempRuntime = await ModelRuntime.create({
          authPath: this.authPath,
          modelsPath: existsSync(this.modelsPath) ? this.modelsPath : null,
          refreshOnCreate: false,
        });

        const existingModels = snapshot.runtime.getModels(providerId);
        const fileEntry = snapshot.modelsConfig.providers[providerId];
        const fallbackModel = existingModels[0];

        if (draftBaseUrl || !snapshot.runtime.getProvider(providerId)) {
          const modelIdToRegister = draftModelId || fallbackModel?.id || "gpt-4o-mini";
          const apiToUse = (req.api?.trim() ||
            fileEntry?.api ||
            fallbackModel?.api ||
            "openai-completions") as "openai-completions";
          const baseUrlToUse = draftBaseUrl || fileEntry?.baseUrl || fallbackModel?.baseUrl || "";
          if (!baseUrlToUse) {
            return {
              ok: false,
              latencyMs: Date.now() - startedAt,
              providerId,
              modelId: modelIdToRegister,
              errorMessage: `Provider "${providerId}" requires a Base URL.`,
            };
          }

          const registeredModels = existingModels.map((m) => ({
            id: m.id,
            name: m.name || m.id,
            api: apiToUse,
            baseUrl: baseUrlToUse,
            reasoning: Boolean(m.reasoning),
            input: ["text"] as Array<"text" | "image">,
            cost: m.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: m.contextWindow || 128000,
            maxTokens: m.maxTokens || 8192,
          }));
          if (!registeredModels.some((m) => m.id === modelIdToRegister)) {
            registeredModels.unshift({
              id: modelIdToRegister,
              name: modelIdToRegister,
              api: apiToUse,
              baseUrl: baseUrlToUse,
              reasoning: false,
              input: ["text"],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: 128000,
              maxTokens: 8192,
            });
          }

          tempRuntime.registerProvider(providerId, {
            name: fileEntry?.name || providerId,
            api: apiToUse,
            baseUrl: baseUrlToUse,
            models: registeredModels as Parameters<ModelRuntime["registerProvider"]>[1]["models"],
          });
        }

        if (draftKey) {
          await tempRuntime.setRuntimeApiKey(providerId, draftKey);
        } else {
          for (const [id, key] of this.vaultKeys.entries()) {
            await tempRuntime.setRuntimeApiKey(id, key);
          }
        }
        targetRuntime = tempRuntime;
      }

      const candidateModels = targetRuntime.getModels(providerId);
      const selectedModel =
        (draftModelId ? targetRuntime.getModel(providerId, draftModelId) : undefined) ??
        candidateModels[0];

      if (!selectedModel) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          providerId,
          modelId: draftModelId ?? "",
          errorMessage: `No models found for provider "${providerId}".`,
        };
      }

      const hasAuth = targetRuntime.hasConfiguredAuth(providerId) || Boolean(draftKey);
      if (!hasAuth) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          providerId,
          modelId: selectedModel.id,
          errorMessage: `No API key configured for "${providerId}".`,
        };
      }

      const response = await targetRuntime.completeSimple(
        selectedModel,
        {
          messages: [
            {
              role: "user",
              content: "Reply with OK.",
              timestamp: Date.now(),
            },
          ],
        },
        {
          maxTokens: 16,
          signal: AbortSignal.timeout(15_000),
        },
      );

      const latencyMs = Date.now() - startedAt;
      if (response.stopReason === "error") {
        return {
          ok: false,
          latencyMs,
          providerId,
          modelId: selectedModel.id,
          errorMessage: response.errorMessage || "Provider returned an error response.",
        };
      }

      const textParts = response.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text.trim())
        .filter(Boolean);

      return {
        ok: true,
        latencyMs,
        providerId,
        modelId: selectedModel.id,
        replyPreview: (textParts.join(" ") || "OK").slice(0, 80),
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        providerId,
        modelId: req.modelId ?? "",
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
