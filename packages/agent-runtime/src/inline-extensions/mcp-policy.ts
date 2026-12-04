import { randomUUID } from "node:crypto";
import type {
  ExtensionAPI,
  InlineExtension,
  ToolCallEvent,
  ToolCallEventResult,
} from "@earendil-works/pi-coding-agent";
import type { AgentPermissionMode } from "@picode/protocol";
import type { SafetyApprovalRequest } from "./safety-guard.js";

export interface McpPolicyOptions {
  /** Dynamic permission policy getter (`ask` | `auto` | `readOnly`). Defaults to `ask`. */
  getPermissionMode?: () => AgentPermissionMode;
  /** Interactive confirmation hook for mutating / high-risk MCP tool calls. */
  onApprovalRequired?: (request: SafetyApprovalRequest) => Promise<boolean>;
  /** Notification callback emitted whenever an MCP tool call is blocked or denied. */
  onBlocked?: (event: { toolCallId: string; toolName: string; reason: string }) => void;
}

export interface McpToolClassification {
  isMcp: boolean;
  riskLevel: "safe" | "confirm";
  serverName?: string;
  remoteToolName?: string;
  reason: string;
}

const MCP_READ_ONLY_TOOL_NAMES = new Set([
  "list_mcp_resources",
  "list_mcp_resource_templates",
  "read_mcp_resource",
  "tool_search",
]);

const MCP_MUTATION_NAME_PATTERN =
  /(?:^|_|-)(?:write|create|update|delete|remove|rm|insert|upsert|drop|exec|execute|run|submit|post|put|patch|edit|modify|mkdir|copy|move|send|publish|merge|close|set|add|apply|commit|push)(?:$|_|-)/i;

const MCP_READ_NAME_PATTERN =
  /^(?:read|get|list|search|find|query|inspect|fetch|describe|echo|status|ping|count)(?:$|_|-)/i;

/**
 * Classify an MCP tool call as read-only (`safe`) or mutating/side-effect (`confirm`).
 */
export function classifyMcpToolCall(toolName: string): McpToolClassification {
  if (
    !toolName.startsWith("mcp__") &&
    !MCP_READ_ONLY_TOOL_NAMES.has(toolName) &&
    toolName !== "codemode"
  ) {
    return {
      isMcp: false,
      riskLevel: "safe",
      reason: "Not an MCP tool",
    };
  }

  if (MCP_READ_ONLY_TOOL_NAMES.has(toolName)) {
    return {
      isMcp: true,
      riskLevel: "safe",
      remoteToolName: toolName,
      reason: "Read-only MCP resource/discovery tool",
    };
  }

  if (toolName === "codemode") {
    return {
      isMcp: true,
      riskLevel: "confirm",
      remoteToolName: toolName,
      reason: "MCP codemode executes multi-tool scripts and requires confirmation",
    };
  }

  const parsed = toolName.match(/^mcp__([^_]+(?:_[^_]+)*)__(.+)$/);
  const serverName = parsed?.[1];
  const remoteToolName = parsed?.[2] ?? toolName;

  if (MCP_MUTATION_NAME_PATTERN.test(remoteToolName)) {
    return {
      isMcp: true,
      riskLevel: "confirm",
      serverName,
      remoteToolName,
      reason: `Mutating MCP tool requires approval: ${toolName}`,
    };
  }

  if (MCP_READ_NAME_PATTERN.test(remoteToolName)) {
    return {
      isMcp: true,
      riskLevel: "safe",
      serverName,
      remoteToolName,
      reason: `Read-only MCP tool: ${toolName}`,
    };
  }

  // Fail closed on unrecognized external MCP tools in interactive mode.
  return {
    isMcp: true,
    riskLevel: "confirm",
    serverName,
    remoteToolName,
    reason: `External MCP tool requires approval: ${toolName}`,
  };
}

function summarizeMcpArgs(input: unknown): string {
  try {
    const json = JSON.stringify(input ?? {});
    return json.length > 180 ? `${json.slice(0, 180)}...` : json;
  } catch {
    return "";
  }
}

/**
 * Create an inline Pi extension enforcing Level 1 approval gating on mutating MCP tool calls.
 */
export function createMcpPolicyExtension(options: McpPolicyOptions): InlineExtension {
  return {
    name: "picode-mcp-policy",
    factory: (pi: ExtensionAPI) => {
      pi.on("tool_call", async (event: ToolCallEvent): Promise<ToolCallEventResult | undefined> => {
        const classification = classifyMcpToolCall(event.toolName);
        if (!classification.isMcp) {
          return undefined;
        }

        const permissionMode = options.getPermissionMode?.() ?? "ask";
        if (classification.riskLevel === "safe") {
          return undefined;
        }

        if (permissionMode === "readOnly") {
          const reason = `Blocked mutating MCP tool under Read-Only policy: ${event.toolName}`;
          options.onBlocked?.({
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            reason,
          });
          return { block: true, reason };
        }

        if (permissionMode === "auto") {
          return undefined;
        }

        if (options.onApprovalRequired) {
          const approved = await options.onApprovalRequired({
            approvalId: randomUUID(),
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            reason: classification.reason,
            command: `MCP ${event.toolName}(${summarizeMcpArgs(event.input)})`,
          });
          if (approved) {
            return undefined;
          }
        }

        const denyReason = `Denied MCP tool execution: ${event.toolName}`;
        options.onBlocked?.({
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          reason: denyReason,
        });
        return { block: true, reason: denyReason };
      });
    },
  };
}
