import { randomUUID } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";
import {
  type ExtensionAPI,
  type InlineExtension,
  isEditToolResult,
  isToolCallEventType,
  isWriteToolResult,
  type ToolCallEvent,
  type ToolCallEventResult,
  type ToolResultEventResult,
} from "@earendil-works/pi-coding-agent";
import {
  type AgentPermissionMode,
  normalizePathSlashes,
  type SafetyRiskLevel,
} from "@picode/protocol";

export interface SafetyApprovalRequest {
  approvalId: string;
  toolCallId: string;
  toolName: string;
  reason: string;
  command?: string;
  targetPath?: string;
}

export interface FileMutationHookEvent {
  toolCallId: string;
  toolName: "write" | "edit";
  relPath: string;
}

export interface FileMutationResultHookEvent extends FileMutationHookEvent {
  isError: boolean;
}

export interface SafetyGuardOptions {
  /** Workspace root directory; file mutations outside this directory are blocked. */
  workspaceRoot: string;
  /** Dynamic permission policy getter (`ask` | `auto` | `readOnly`). Defaults to `ask`. */
  getPermissionMode?: () => AgentPermissionMode;
  /** Interactive confirmation hook for Level 1 commands. Returns true to allow, false to deny. */
  onApprovalRequired?: (request: SafetyApprovalRequest) => Promise<boolean>;
  /** Notification callback emitted whenever a tool call is blocked or denied. */
  onBlocked?: (event: { toolCallId: string; toolName: string; reason: string }) => void;
  /** Snapshot callback invoked before a validated write/edit mutates a workspace file. */
  onBeforeFileMutation?: (event: FileMutationHookEvent) => void | Promise<void>;
  /** Callback invoked after a write/edit tool finishes executing. */
  onAfterFileMutation?: (event: FileMutationResultHookEvent) => void | Promise<void>;
  /** Optional diagnostics lookup attached directly to write/edit tool results for AI self-healing. */
  getAfterMutationDiagnostics?: (
    relPath: string,
  ) => Promise<string | undefined> | string | undefined;
}

const PROTECTED_SEGMENTS = new Set([".git", ".env"]);

const LEVEL2_HARD_BLOCK_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\bformat\s+[a-z]:/i,
    reason: "Blocked destructive disk format command",
  },
  {
    pattern: /\b(mkfs|fdisk|diskpart)\b/i,
    reason: "Blocked destructive disk partitioning command",
  },
  {
    pattern: /\bdd\s+if=/i,
    reason: "Blocked raw disk write command",
  },
  {
    pattern: /\b(shutdown|reboot|restart-computer|stop-computer)\b/i,
    reason: "Blocked system power control command",
  },
  {
    pattern: /:\(\)\s*\{/,
    reason: "Blocked fork-bomb shell pattern",
  },
  {
    pattern:
      /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/(?:\s|$|\*)|~(?:\/|\s|$)|[a-z]:[\\/]?(?:\s|$)|\*)/i,
    reason: "Blocked catastrophic recursive delete outside workspace scope",
  },
  {
    pattern: /\bremove-item\b[^\n]*-recurse\b[^\n]*(?:[a-z]:\\(?:\s|$|\*)|\/(?:\s|$|\*)|~)/i,
    reason: "Blocked catastrophic recursive Remove-Item on root or home directory",
  },
  {
    pattern: /\b(curl|wget|iwr|invoke-webrequest)\b[^\n]*\|\s*(?:sh|bash|pwsh|powershell|iex)\b/i,
    reason: "Blocked piped remote script execution",
  },
  {
    pattern: /\b(iex|invoke-expression)\b/i,
    reason: "Blocked dynamic expression execution (Invoke-Expression)",
  },
  {
    pattern:
      /\b(env|printenv|get-childitem\s+env:|\$env:)\b[^\n]*(?:\||>|curl|wget|invoke-webrequest|invoke-restmethod)/i,
    reason: "Blocked suspected environment secret exfiltration",
  },
  {
    pattern: /\bgit\s+(?:push\s+[^\n]*--force|push\s+-f\b|reset\s+--hard\b)/i,
    reason: "Blocked destructive git history rewrite command",
  },
];

const SHELL_CHAIN_OR_REDIRECT_PATTERN = /[;|&><`\r\n]|\$\(/;

const LEVEL0_SAFE_PATTERNS: readonly RegExp[] = [
  /^git\s+(?:status|diff|log|show|rev-parse)\b/i,
  /^git\s+branch(?:\s+(?!-[dDmM]\b)(?:--list|-a|-r|-v|--show-current)?)?$/i,
  /^(?:ls|dir|pwd|get-location|get-childitem|cat|type|head|tail|wc|which|where|echo)\b/i,
  /^(?:rg|grep|findstr|fd)\b/i,
  /^(?:node|npm|npx|pnpm|vitest|tsc|eslint|biome)\s+(?:-v|--version|test|check|lint)\b/i,
  /^npm\s+run\s+(?:test|lint|typecheck)\b/i,
  /^tsc\b[^\n]*--noEmit\b/i,
];

function normalizeFsPath(targetPath: string): string {
  const normalized = normalizePathSlashes(resolve(targetPath));
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/**
 * Verify that `targetPath` resolves inside `workspaceRoot` and does not touch `.git` or `.env*`.
 */
export function isAllowedWorkspacePath(
  workspaceRoot: string,
  targetPath: string,
): {
  allowed: boolean;
  relPath?: string;
  reason?: string;
} {
  const resolvedRoot = resolve(workspaceRoot);
  const resolvedTarget = resolve(resolvedRoot, targetPath);
  const relNormalized = normalizePathSlashes(relative(resolvedRoot, resolvedTarget));
  const relCased = normalizePathSlashes(
    relative(normalizeFsPath(resolvedRoot), normalizeFsPath(resolvedTarget)),
  );

  if (relCased === "" || relCased === ".." || relCased.startsWith("../") || isAbsolute(relCased)) {
    return {
      allowed: false,
      reason: `Blocked write outside workspace root: ${targetPath}`,
    };
  }

  const segments = relCased.split("/").filter(Boolean);
  if (segments.some((seg) => PROTECTED_SEGMENTS.has(seg) || seg.startsWith(".env."))) {
    return {
      allowed: false,
      reason: `Blocked modification to protected path: ${targetPath}`,
    };
  }

  return { allowed: true, relPath: relNormalized };
}

/**
 * Classify a shell command into Level 0 (`safe`), Level 1 (`confirm`), or Level 2 (`block`).
 */
export function classifyShellCommand(command: string): {
  riskLevel: SafetyRiskLevel;
  reason: string;
} {
  const trimmed = command.trim();
  if (!trimmed) {
    return { riskLevel: "block", reason: "Blocked empty shell command" };
  }

  for (const rule of LEVEL2_HARD_BLOCK_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { riskLevel: "block", reason: `${rule.reason}: ${trimmed}` };
    }
  }

  if (SHELL_CHAIN_OR_REDIRECT_PATTERN.test(trimmed)) {
    return {
      riskLevel: "confirm",
      reason: `Shell command uses chaining, piping, or redirection: ${trimmed}`,
    };
  }

  if (LEVEL0_SAFE_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return { riskLevel: "safe", reason: "Read-only or safe verification command" };
  }

  return {
    riskLevel: "confirm",
    reason: `Shell command requires user confirmation: ${trimmed}`,
  };
}

function getShellCommand(event: ToolCallEvent): string | undefined {
  if (isToolCallEventType("bash", event) || isToolCallEventType("powershell", event)) {
    return event.input.command;
  }
  return undefined;
}

function getMutationPath(event: ToolCallEvent): string | undefined {
  if (isToolCallEventType("write", event) || isToolCallEventType("edit", event)) {
    return event.input.path;
  }
  return undefined;
}

/**
 * Create an inline Pi extension enforcing 3-tier shell command approval, workspace path boundaries,
 * and pre/post file mutation hooks for ChangeSet diff review & checkpoint snapshots.
 */
export function createSafetyGuardExtension(options: SafetyGuardOptions): InlineExtension {
  const pendingMutationPaths = new Map<string, string>();

  return {
    name: "picode-safety-guard",
    factory: (pi: ExtensionAPI) => {
      pi.on("tool_call", async (event): Promise<ToolCallEventResult | undefined> => {
        const permissionMode = options.getPermissionMode?.() ?? "ask";
        const readOnlyLocked = permissionMode === "readOnly";

        const mutationPath = getMutationPath(event);
        if (mutationPath !== undefined) {
          if (readOnlyLocked) {
            const reason = `Blocked ${event.toolName} under Read-Only permission policy`;
            options.onBlocked?.({
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              reason,
            });
            return { block: true, reason };
          }

          const check = isAllowedWorkspacePath(options.workspaceRoot, mutationPath);
          if (!check.allowed || !check.relPath) {
            const reason = check.reason ?? `Blocked path: ${mutationPath}`;
            options.onBlocked?.({
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              reason,
            });
            return { block: true, reason };
          }

          pendingMutationPaths.set(event.toolCallId, check.relPath);
          await options.onBeforeFileMutation?.({
            toolCallId: event.toolCallId,
            toolName: event.toolName as "write" | "edit",
            relPath: check.relPath,
          });
          return undefined;
        }

        const command = getShellCommand(event);
        if (command !== undefined) {
          const classification = classifyShellCommand(command);
          if (classification.riskLevel === "block") {
            options.onBlocked?.({
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              reason: classification.reason,
            });
            return { block: true, reason: classification.reason };
          }

          if (readOnlyLocked) {
            const reason = `Blocked shell command under Read-Only permission policy: ${command}`;
            options.onBlocked?.({
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              reason,
            });
            return { block: true, reason };
          }

          if (classification.riskLevel === "safe") {
            return undefined;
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
              command,
            });
            if (approved) {
              return undefined;
            }
          }

          const denyReason = options.onApprovalRequired
            ? `Denied by user: ${command}`
            : classification.reason;
          options.onBlocked?.({
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            reason: denyReason,
          });
          return {
            block: true,
            reason: denyReason,
          };
        }

        return undefined;
      });

      pi.on("tool_result", async (event): Promise<ToolResultEventResult | undefined> => {
        if (!isWriteToolResult(event) && !isEditToolResult(event)) {
          return undefined;
        }

        const trackedRelPath = pendingMutationPaths.get(event.toolCallId);
        pendingMutationPaths.delete(event.toolCallId);

        let relPath = trackedRelPath;
        if (!relPath) {
          const rawPath = (event.input as { path?: unknown }).path;
          if (typeof rawPath === "string") {
            const check = isAllowedWorkspacePath(options.workspaceRoot, rawPath);
            if (check.allowed && check.relPath) {
              relPath = check.relPath;
            }
          }
        }

        if (relPath) {
          await options.onAfterFileMutation?.({
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            relPath,
            isError: event.isError,
          });

          if (!event.isError && options.getAfterMutationDiagnostics) {
            const diagText = await options.getAfterMutationDiagnostics(relPath);
            if (diagText?.trim()) {
              return {
                content: [
                  ...event.content,
                  {
                    type: "text",
                    text: `\n\n[LSP Diagnostics after ${event.toolName} on ${relPath}]\n${diagText.trim()}`,
                  },
                ],
              };
            }
          }
        }

        return undefined;
      });
    },
  };
}
