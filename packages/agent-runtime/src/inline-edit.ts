import { loadProjectRules, selectRulesForContext } from "@picode/context-engine";
import type { InlineEditRequest, InlineEditResponse } from "@picode/protocol";
import type { SettingsCenterService } from "./settings-service.js";
import type { TelemetryStore } from "./telemetry.js";

/**
 * Strip optional outer markdown code fences while preserving code indentation inside the replacement.
 */
export function stripCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/^```[A-Za-z0-9_-]*\r?\n([\s\S]*?)\r?\n?```$/);
  if (fencedMatch?.[1] !== undefined) {
    return fencedMatch[1];
  }
  return rawText.replace(/^\r?\n+|\r?\n+$/g, "");
}

function extractTextContent(content: Array<{ type: string; text?: string }> | string): string {
  if (typeof content === "string") return content;
  return content
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("");
}

/**
 * Perform a lightweight single-turn inline edit (Ctrl+K) via Pi `ModelRuntime.completeSimple()`
 * without mutating the main Chat session transcript.
 */
export async function runPiInlineEdit(options: {
  settingsService: SettingsCenterService;
  workspaceRoot: string;
  agentDir: string;
  preferredProvider?: string;
  preferredModelId?: string;
  telemetryStore?: TelemetryStore;
  req: InlineEditRequest;
}): Promise<InlineEditResponse> {
  const modelRuntime = options.settingsService.getModelRuntime();
  const settingsManager = options.settingsService.getSettingsManager();

  const candidateIds: Array<{ provider: string; id: string }> = [];
  if (options.preferredProvider && options.preferredModelId) {
    candidateIds.push({ provider: options.preferredProvider, id: options.preferredModelId });
  }
  const defaultProvider = settingsManager.getDefaultProvider();
  const defaultModel = settingsManager.getDefaultModel();
  if (defaultProvider && defaultModel) {
    candidateIds.push({ provider: defaultProvider, id: defaultModel });
  }

  let selectedModel = candidateIds
    .map((c) => modelRuntime.getModel(c.provider, c.id))
    .find((m) => Boolean(m && modelRuntime.hasConfiguredAuth(m.provider)));

  if (!selectedModel) {
    for (const providerId of options.settingsService.getVaultProviderIds()) {
      if (modelRuntime.hasConfiguredAuth(providerId)) {
        const first = modelRuntime.getModels(providerId)[0];
        if (first) {
          selectedModel = first;
          break;
        }
      }
    }
  }

  if (!selectedModel) {
    for (const provider of modelRuntime.getProviders()) {
      if (modelRuntime.hasConfiguredAuth(provider.id)) {
        const first = modelRuntime.getModels(provider.id)[0];
        if (first) {
          selectedModel = first;
          break;
        }
      }
    }
  }

  if (!selectedModel) {
    throw new Error("No configured AI model with API key is available for Inline Edit.");
  }

  const rules = loadProjectRules({
    workspaceRoot: options.workspaceRoot,
    agentDir: options.agentDir,
  });
  const { activeRules } = selectRulesForContext(rules, {
    targetPaths: [options.req.relPath],
    queryText: options.req.instruction,
  });

  const rulesText =
    activeRules.length > 0
      ? `\n\nActive rules:\n${activeRules.map((r) => `[${r.name}]\n${r.body}`).join("\n\n")}`
      : "";
  const diagnosticsText =
    options.req.fileDiagnostics && options.req.fileDiagnostics.length > 0
      ? `\n\nCurrent diagnostics in ${options.req.relPath}:\n${options.req.fileDiagnostics.join("\n")}`
      : "";

  const systemPrompt = [
    "You are an exact code editor performing an in-place replacement (Ctrl+K Inline Edit).",
    "Return ONLY the replacement code for the target selection without commentary or explanation.",
    rulesText,
  ]
    .filter(Boolean)
    .join("\n");

  const userPrompt = [
    `File: ${options.req.relPath} (lines ${options.req.startLine}-${options.req.endLine})`,
    `Instruction: ${options.req.instruction}`,
    diagnosticsText,
    options.req.prefixContext
      ? `<prefix_context>\n${options.req.prefixContext}\n</prefix_context>`
      : "",
    `<target_selection>\n${options.req.selectionText}\n</target_selection>`,
    options.req.suffixContext
      ? `<suffix_context>\n${options.req.suffixContext}\n</suffix_context>`
      : "",
    "Output the replacement code:",
  ]
    .filter(Boolean)
    .join("\n\n");

  const traceRunId = options.telemetryStore?.startRun({
    sessionId: "inline-edit",
    mode: "inline_edit",
    provider: selectedModel.provider,
    modelId: selectedModel.id,
    promptText: `${options.req.relPath}: ${options.req.instruction}`,
  });

  try {
    const assistantMsg = await modelRuntime.completeSimple(
      selectedModel,
      {
        systemPrompt,
        messages: [
          {
            role: "user",
            content: userPrompt,
            timestamp: Date.now(),
          },
        ],
      },
      {
        maxTokens: Math.min(4096, selectedModel.maxTokens || 4096),
        signal: AbortSignal.timeout(25_000),
      },
    );

    if (traceRunId && options.telemetryStore && assistantMsg.usage) {
      options.telemetryStore.addUsage(traceRunId, {
        inputTokens: assistantMsg.usage.input,
        outputTokens: assistantMsg.usage.output,
        cacheReadTokens: assistantMsg.usage.cacheRead,
        cacheWriteTokens: assistantMsg.usage.cacheWrite,
        totalTokens: assistantMsg.usage.totalTokens,
        costUsd: assistantMsg.usage.cost?.total,
      });
    }

    if (assistantMsg.stopReason === "error") {
      throw new Error(assistantMsg.errorMessage || "Inline edit generation failed.");
    }

    if (traceRunId) {
      options.telemetryStore?.finishRun(traceRunId, { status: "success" });
    }

    const rawText = extractTextContent(
      assistantMsg.content as Array<{ type: string; text?: string }>,
    );
    return {
      replacementText: stripCodeFences(rawText),
      modelId: selectedModel.id,
    };
  } catch (err) {
    if (traceRunId) {
      options.telemetryStore?.finishRun(traceRunId, {
        status: "error",
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
    throw err;
  }
}
