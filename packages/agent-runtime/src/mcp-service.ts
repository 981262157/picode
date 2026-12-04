import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type {
  LoadedMcpConfig,
  McpServerConfig,
  McpServerEntry,
} from "@earendil-works/pi-coding-agent";
import type {
  DeleteMcpServerRequest,
  McpExposureMode,
  McpServerScope,
  McpServerSummary,
  McpStateSnapshot,
  SaveMcpServerRequest,
  ToggleMcpServerRequest,
} from "@picode/protocol";

interface RawMcpJsonFile {
  autoEnableCodemode?: boolean;
  mcpServers?: Record<string, Record<string, unknown>>;
}

function readMcpJsonFile(filePath: string): { data: RawMcpJsonFile; error?: string } {
  if (!existsSync(filePath)) {
    return { data: {} };
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return { data: {}, error: `Invalid JSON object in ${filePath}` };
    }
    return { data: parsed as RawMcpJsonFile };
  } catch (err) {
    return {
      data: {},
      error: `Failed to parse ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function writeMcpJsonFile(filePath: string, data: RawMcpJsonFile): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function normalizeExposure(raw: unknown): McpExposureMode {
  if (raw === "direct" || raw === "codemode" || raw === "deferred" || raw === "hidden") {
    return raw;
  }
  return "direct";
}

function toMcpServerConfig(raw: Record<string, unknown>): McpServerConfig | null {
  const enabled = raw.enabled !== false;
  const exposure = normalizeExposure(raw.exposure);
  const description = typeof raw.description === "string" ? raw.description : undefined;

  if (typeof raw.command === "string" && raw.command.trim()) {
    return {
      command: raw.command.trim(),
      ...(Array.isArray(raw.args) ? { args: raw.args.map(String) } : {}),
      ...(raw.env && typeof raw.env === "object" ? { env: raw.env as Record<string, string> } : {}),
      enabled,
      exposure,
      ...(description ? { description } : {}),
    };
  }

  if (typeof raw.url === "string" && raw.url.trim()) {
    return {
      url: raw.url.trim(),
      enabled,
      exposure,
      ...(description ? { description } : {}),
    };
  }

  return null;
}

/**
 * Manages global (`<agentDir>/mcp.json`) and project (`<workspaceRoot>/.pi/mcp.json`)
 * MCP server definitions for both Settings UI CRUD and Pi SDK `createMcpExtension()`.
 */
export class McpConfigService {
  private readonly agentDir: string;

  constructor(options: { agentDir: string }) {
    this.agentDir = options.agentDir;
  }

  private getGlobalConfigPath(): string {
    return join(this.agentDir, "mcp.json");
  }

  private getProjectConfigPath(workspaceRoot: string | null): string | null {
    if (!workspaceRoot) return null;
    return join(workspaceRoot, ".pi", "mcp.json");
  }

  private getTargetConfigPath(scope: McpServerScope, workspaceRoot: string | null): string {
    if (scope === "project") {
      if (!workspaceRoot) {
        throw new Error("Project scope MCP config requires an active workspace.");
      }
      return join(workspaceRoot, ".pi", "mcp.json");
    }
    return this.getGlobalConfigPath();
  }

  /**
   * Build `LoadedMcpConfig` compatible with Pi SDK's `createMcpExtension({ loadConfig })`.
   */
  toLoadedMcpConfig(workspaceRoot: string | null): LoadedMcpConfig {
    const errors: string[] = [];
    const byName = new Map<string, McpServerEntry>();

    const globalPath = this.getGlobalConfigPath();
    const globalRead = readMcpJsonFile(globalPath);
    if (globalRead.error) errors.push(globalRead.error);

    for (const [name, raw] of Object.entries(globalRead.data.mcpServers ?? {})) {
      if (!raw || typeof raw !== "object") continue;
      const cfg = toMcpServerConfig(raw);
      if (cfg) {
        byName.set(name, { name, config: cfg, source: globalPath, scope: "global" });
      }
    }

    const projectPath = this.getProjectConfigPath(workspaceRoot);
    if (projectPath) {
      const projRead = readMcpJsonFile(projectPath);
      if (projRead.error) errors.push(projRead.error);
      for (const [name, raw] of Object.entries(projRead.data.mcpServers ?? {})) {
        if (!raw || typeof raw !== "object") continue;
        const cfg = toMcpServerConfig(raw);
        if (cfg) {
          byName.set(name, { name, config: cfg, source: projectPath, scope: "project" });
        }
      }
    }

    return {
      servers: [...byName.values()],
      autoEnableCodemode: globalRead.data.autoEnableCodemode ?? true,
      errors,
      ...(projectPath ? { projectConfig: projectPath } : {}),
    };
  }

  getSnapshot(
    workspaceRoot: string | null,
    activeToolNames: readonly string[] = [],
  ): McpStateSnapshot {
    const globalPath = this.getGlobalConfigPath();
    const projectPath = this.getProjectConfigPath(workspaceRoot);
    const loaded = this.toLoadedMcpConfig(workspaceRoot);
    const exposedTools = activeToolNames.filter(
      (name) => name.startsWith("mcp__") || name === "codemode" || name === "tool_search",
    );

    const servers: McpServerSummary[] = loaded.servers.map((entry) => {
      const cfg = entry.config;
      const isHttp = "url" in cfg && typeof cfg.url === "string";
      const enabled = cfg.enabled !== false;
      const prefix = `mcp__${entry.name}__`;
      const serverTools = exposedTools.filter((t) => t.startsWith(prefix));
      const status = !enabled ? "disabled" : serverTools.length > 0 ? "connected" : "configured";

      return {
        name: entry.name,
        scope: entry.scope === "project" ? "project" : "global",
        transport: isHttp ? "http" : "stdio",
        enabled,
        exposure: normalizeExposure(cfg.exposure),
        ...(!isHttp && "command" in cfg ? { command: cfg.command } : {}),
        ...(!isHttp && "args" in cfg && Array.isArray(cfg.args) ? { args: cfg.args } : {}),
        ...(isHttp && "url" in cfg ? { url: cfg.url } : {}),
        ...(cfg.description ? { description: cfg.description } : {}),
        tools: serverTools,
        status,
      };
    });

    return {
      servers,
      exposedTools,
      errors: loaded.errors,
      globalConfigPath: globalPath,
      projectConfigPath: projectPath,
    };
  }

  saveServer(
    workspaceRoot: string | null,
    req: SaveMcpServerRequest,
    activeToolNames: readonly string[] = [],
  ): McpStateSnapshot {
    const name = req.name.trim();
    if (!name) {
      throw new Error("MCP server name must not be empty.");
    }
    if (req.transport === "stdio" && !req.command?.trim()) {
      throw new Error("Stdio MCP server requires a command.");
    }
    if (req.transport === "http" && !req.url?.trim()) {
      throw new Error("HTTP MCP server requires a URL.");
    }

    const targetPath = this.getTargetConfigPath(req.scope, workspaceRoot);
    const existing = readMcpJsonFile(targetPath).data;
    const mcpServers = { ...(existing.mcpServers ?? {}) };

    const entry: Record<string, unknown> = {
      enabled: req.enabled,
      exposure: req.exposure ?? "direct",
      ...(req.description?.trim() ? { description: req.description.trim() } : {}),
    };

    if (req.transport === "stdio") {
      entry.command = req.command?.trim();
      if (req.args && req.args.length > 0) {
        entry.args = req.args;
      }
      if (req.env && Object.keys(req.env).length > 0) {
        entry.env = req.env;
      }
    } else {
      entry.url = req.url?.trim();
    }

    mcpServers[name] = entry;
    writeMcpJsonFile(targetPath, { ...existing, mcpServers });
    return this.getSnapshot(workspaceRoot, activeToolNames);
  }

  toggleServer(
    workspaceRoot: string | null,
    req: ToggleMcpServerRequest,
    activeToolNames: readonly string[] = [],
  ): McpStateSnapshot {
    const targetPath = this.getTargetConfigPath(req.scope, workspaceRoot);
    const existing = readMcpJsonFile(targetPath).data;
    const mcpServers = { ...(existing.mcpServers ?? {}) };
    const current = mcpServers[req.name];
    if (!current || typeof current !== "object") {
      throw new Error(`MCP server "${req.name}" not found in ${req.scope} config.`);
    }
    mcpServers[req.name] = { ...current, enabled: req.enabled };
    writeMcpJsonFile(targetPath, { ...existing, mcpServers });
    return this.getSnapshot(workspaceRoot, activeToolNames);
  }

  deleteServer(
    workspaceRoot: string | null,
    req: DeleteMcpServerRequest,
    activeToolNames: readonly string[] = [],
  ): McpStateSnapshot {
    const targetPath = this.getTargetConfigPath(req.scope, workspaceRoot);
    const existing = readMcpJsonFile(targetPath).data;
    const mcpServers = { ...(existing.mcpServers ?? {}) };
    delete mcpServers[req.name];
    writeMcpJsonFile(targetPath, { ...existing, mcpServers });
    return this.getSnapshot(workspaceRoot, activeToolNames);
  }
}
