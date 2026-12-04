import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { maskApiKey, type SecretEncryptor, SettingsCenterService } from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createXorTestEncryptor(): SecretEncryptor {
  return {
    isAvailable: () => true,
    encrypt: (plaintext) =>
      Buffer.from(Buffer.from(plaintext, "utf8").map((byte) => byte ^ 0x5a)).toString("base64"),
    decrypt: (payload) =>
      Buffer.from(Buffer.from(payload, "base64").map((byte) => byte ^ 0x5a)).toString("utf8"),
  };
}

async function startMockOpenAiServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Expected numeric server port");
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Slice 1.4 SettingsCenterService", () => {
  it("masks API keys consistently without exposing secret middle characters", () => {
    expect(maskApiKey(null)).toBeNull();
    expect(maskApiKey("   ")).toBeNull();
    expect(maskApiKey("short")).toBe("***");
    expect(maskApiKey("sk-secret-key-value-1234")).toBe("sk-***1234");
    expect(maskApiKey("gsk_abcdefghijklmn9876")).toBe("gsk***9876");
  });

  it("encrypts saved API keys on disk, returns only masked keys, and restores across restarts", async () => {
    const agentDir = makeTempDir("picode-settings-agent-");
    const encryptor = createXorTestEncryptor();
    const rawKey = "sk-live-secret-token-9876";

    const svc1 = await SettingsCenterService.create({ agentDir, encryptor });
    const initialState = await svc1.getState();
    expect(initialState.safeStorageAvailable).toBe(true);
    expect(initialState.needsOnboarding).toBe(true);

    const updatedState = await svc1.saveProviderConfig({
      providerId: "openai",
      apiKey: rawKey,
    });
    const openai1 = updatedState.providers.find((p) => p.id === "openai");
    expect(openai1?.hasKey).toBe(true);
    expect(openai1?.maskedKey).toBe("sk-***9876");
    expect(updatedState.needsOnboarding).toBe(false);

    // Ensure disk file never stores plaintext API key
    const vaultRaw = readFileSync(join(agentDir, "credentials.enc.json"), "utf8");
    expect(vaultRaw).not.toContain(rawKey);
    expect(vaultRaw).toContain('"mode": "safeStorage"');

    // Simulate app restart with a fresh SettingsCenterService instance
    const svc2 = await SettingsCenterService.create({ agentDir, encryptor });
    const restoredState = await svc2.getState();
    const openai2 = restoredState.providers.find((p) => p.id === "openai");
    expect(openai2?.hasKey).toBe(true);
    expect(openai2?.maskedKey).toBe("sk-***9876");
    expect(svc2.getModelRuntime().hasConfiguredAuth("openai")).toBe(true);

    // Clear API key
    const clearedState = await svc2.saveProviderConfig({
      providerId: "openai",
      clearApiKey: true,
    });
    expect(clearedState.providers.find((p) => p.id === "openai")?.hasKey).toBe(false);
    expect(clearedState.providers.find((p) => p.id === "openai")?.maskedKey).toBeNull();
  });

  it("persists UI preferences, Pi default model settings, and custom providers cleanly", async () => {
    const agentDir = makeTempDir("picode-settings-prefs-");
    const encryptor = createXorTestEncryptor();

    const svc1 = await SettingsCenterService.create({ agentDir, encryptor });
    await svc1.saveProviderConfig({
      providerId: "ollama-local",
      providerName: "Ollama Local",
      baseUrl: "http://127.0.0.1:11434/v1",
      api: "openai-completions",
      apiKey: "sk-ollama-abcd",
      customModels: [{ id: "qwen2.5-coder:7b", name: "Qwen 2.5 Coder 7B", reasoning: false }],
    });

    await svc1.updateSettings({
      theme: "light",
      locale: "zh-CN",
      onboardingCompleted: true,
      defaultProvider: "ollama-local",
      defaultModel: "qwen2.5-coder:7b",
      defaultThinkingLevel: "high",
      compactionEnabled: false,
      compactionReserveTokens: 8192,
      compactionKeepRecentTokens: 12000,
    });

    const svc2 = await SettingsCenterService.create({ agentDir, encryptor });
    const restored = await svc2.getState();
    expect(restored.theme).toBe("light");
    expect(restored.locale).toBe("zh-CN");
    expect(restored.onboardingCompleted).toBe(true);
    expect(restored.defaultProvider).toBe("ollama-local");
    expect(restored.defaultModel).toBe("qwen2.5-coder:7b");
    expect(restored.defaultThinkingLevel).toBe("high");
    expect(restored.compactionEnabled).toBe(false);
    expect(restored.compactionReserveTokens).toBe(8192);
    expect(restored.compactionKeepRecentTokens).toBe(12000);

    const customProvider = restored.providers.find((p) => p.id === "ollama-local");
    expect(customProvider?.isCustom).toBe(true);
    expect(customProvider?.maskedKey).toBe("sk-***abcd");
    expect(customProvider?.models[0]?.id).toBe("qwen2.5-coder:7b");

    const afterDelete = await svc2.deleteCustomProvider({ providerId: "ollama-local" });
    expect(afterDelete.providers.some((p) => p.id === "ollama-local")).toBe(false);
  });

  it("tests provider connectivity via ModelRuntime and reports both success and HTTP errors", async () => {
    const agentDir = makeTempDir("picode-settings-conn-");
    const encryptor = createXorTestEncryptor();
    const svc = await SettingsCenterService.create({ agentDir, encryptor });

    let receivedAuth = "";
    const server = await startMockOpenAiServer((req, res) => {
      receivedAuth = String(req.headers.authorization ?? "");
      if (receivedAuth === "Bearer sk-valid-5678") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(
          `data: ${JSON.stringify({
            id: "chatcmpl-test",
            object: "chat.completion.chunk",
            choices: [
              { index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" },
            ],
          })}\n\n`,
        );
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
    });

    try {
      const okRes = await svc.testConnection({
        providerId: "openai",
        modelId: "gpt-4.1-mini",
        apiKey: "sk-valid-5678",
        baseUrl: server.baseUrl,
        api: "openai-completions",
      });
      expect(okRes.ok).toBe(true);
      expect(okRes.replyPreview).toBe("OK");
      expect(receivedAuth).toBe("Bearer sk-valid-5678");

      const failRes = await svc.testConnection({
        providerId: "openai",
        modelId: "gpt-4.1-mini",
        apiKey: "sk-wrong-0000",
        baseUrl: server.baseUrl,
        api: "openai-completions",
      });
      expect(failRes.ok).toBe(false);
      expect(failRes.errorMessage).toBeTruthy();
    } finally {
      await server.close();
    }
  });

  it("exposes per-model supportedThinkingLevels and preserves max thinking level", async () => {
    const agentDir = makeTempDir("picode-settings-thinking-");
    const encryptor = createXorTestEncryptor();
    const svc1 = await SettingsCenterService.create({ agentDir, encryptor });

    await svc1.saveProviderConfig({
      providerId: "custom-think",
      providerName: "Custom Think",
      baseUrl: "http://127.0.0.1:11434/v1",
      api: "openai-completions",
      apiKey: "sk-custom-think",
      customModels: [
        { id: "reasoner-a", name: "Reasoner A", reasoning: true },
        { id: "chat-b", name: "Chat B", reasoning: false },
      ],
    });
    await svc1.updateSettings({ defaultThinkingLevel: "max" });

    const svc2 = await SettingsCenterService.create({ agentDir, encryptor });
    const state = await svc2.getState();

    expect(state.defaultThinkingLevel).toBe("max");

    const deepseek = state.providers.find((p) => p.id === "deepseek");
    const deepseekPro = deepseek?.models.find((m) => m.id === "deepseek-v4-pro");
    expect(deepseekPro?.supportedThinkingLevels).toEqual(["off", "high", "max"]);

    const openai = state.providers.find((p) => p.id === "openai");
    const gpt41Mini = openai?.models.find((m) => m.id === "gpt-4.1-mini");
    expect(gpt41Mini?.supportedThinkingLevels).toEqual(["off"]);

    // Overriding protocol API on built-in provider must preserve thinkingLevelMap
    const updatedBuiltin = await svc2.saveProviderConfig({
      providerId: "openai",
      baseUrl: "http://127.0.0.1:9999/v1",
      api: "openai-completions",
    });
    const openaiUpdated = updatedBuiltin.providers.find((p) => p.id === "openai");
    expect(
      openaiUpdated?.models.find((m) => m.id === "gpt-6.2-sol")?.supportedThinkingLevels,
    ).toEqual(["low", "medium", "high", "xhigh", "max"]);

    const custom = state.providers.find((p) => p.id === "custom-think");
    expect(custom?.models.find((m) => m.id === "reasoner-a")?.supportedThinkingLevels).toEqual([
      "off",
      "minimal",
      "low",
      "medium",
      "high",
    ]);
    expect(custom?.models.find((m) => m.id === "chat-b")?.supportedThinkingLevels).toEqual(["off"]);
  });
});
