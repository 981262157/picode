import { join } from "node:path";
import {
  createAgentSession,
  createMcpExtension,
  DefaultResourceLoader,
  type InlineExtension,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createToolGuardExtension, type ToolGuardOptions } from "./inline-extensions/tool-guard.js";

export interface PiSmokeOptions {
  cwd: string;
  agentDir: string;
  enableMcp?: boolean;
  runtimeApiKey?: { providerId: string; apiKey: string };
  onApprovalRequired?: ToolGuardOptions["onApprovalRequired"];
}

/** Create a TypeBox-validated inline tool extension to verify Schema compatibility. */
function createPingExtension(): InlineExtension {
  return {
    name: "picode-smoke-ping",
    factory: (pi) => {
      pi.registerTool({
        name: "picode_ping",
        label: "Pi-Code Ping",
        description: "Minimal smoke tool verifying TypeBox schema registration.",
        parameters: Type.Object({
          echo: Type.String({ description: "Text to echo back" }),
        }),
        execute: async (_toolCallId, params) => ({
          content: [{ type: "text", text: `pong:${params.echo}` }],
          details: { echo: params.echo },
        }),
      });
    },
  };
}

/**
 * Create an isolated in-memory AgentSession backed by ModelRuntime, SettingsManager,
 * and inline `tool_call` / TypeBox extensions for Slice 0.2 verification.
 */
export async function createPiSmokeSession(options: PiSmokeOptions) {
  const modelRuntime = await ModelRuntime.create({
    authPath: join(options.agentDir, "auth.json"),
    modelsPath: join(options.agentDir, "models.json"),
    refreshOnCreate: false,
  });

  if (options.runtimeApiKey) {
    await modelRuntime.setRuntimeApiKey(
      options.runtimeApiKey.providerId,
      options.runtimeApiKey.apiKey,
    );
  }

  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: true },
    retry: { enabled: false },
  });

  const extensionFactories: InlineExtension[] = [
    createToolGuardExtension({
      workspaceRoot: options.cwd,
      onApprovalRequired: options.onApprovalRequired,
    }),
    createPingExtension(),
  ];

  if (options.enableMcp) {
    extensionFactories.push(createMcpExtension());
  }

  const resourceLoader = new DefaultResourceLoader({
    cwd: options.cwd,
    agentDir: options.agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    extensionFactories,
  });
  await resourceLoader.reload();

  const { session, extensionsResult } = await createAgentSession({
    cwd: options.cwd,
    agentDir: options.agentDir,
    modelRuntime,
    settingsManager,
    resourceLoader,
    sessionManager: SessionManager.inMemory(options.cwd),
  });

  await session.bindExtensions({});

  return {
    session,
    modelRuntime,
    settingsManager,
    extensionsResult,
  };
}
