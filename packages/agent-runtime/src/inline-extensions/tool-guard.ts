import { isAbsolute, relative, resolve } from "node:path";
import {
  type ExtensionAPI,
  type InlineExtension,
  isToolCallEventType,
  type ToolCallEvent,
  type ToolCallEventResult,
} from "@earendil-works/pi-coding-agent";

export interface ToolGuardOptions {
  /** Workspace root directory; file mutations outside this directory are blocked. */
  workspaceRoot: string;
  /** Optional custom decision hook for interactive UI approval flows. */
  onApprovalRequired?: (request: {
    toolCallId: string;
    toolName: string;
    reason: string;
  }) => Promise<boolean>;
  /** Optional notification callback emitted whenever a tool call is blocked. */
  onBlocked?: (event: { toolCallId: string; toolName: string; reason: string }) => void;
}

const DESTRUCTIVE_SHELL_PATTERNS: readonly RegExp[] = [
  /\brm\s+-[a-z]*r[a-z]*f/i,
  /\bremove-item\b[^\n]*-recurse\b[^\n]*-force\b/i,
  /\bdel\s+\/s\s+\/q\b/i,
  /\bformat\s+[a-z]:/i,
];

const PROTECTED_SEGMENTS = new Set([".git", ".env"]);

/** Normalize Windows/POSIX paths so boundary checks never fail on casing or slashes. */
function normalizeFsPath(targetPath: string): string {
  const normalized = resolve(targetPath).replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** Return true if targetPath resolves inside workspaceRoot and avoids protected entries. */
export function isAllowedWorkspacePath(
  workspaceRoot: string,
  targetPath: string,
): {
  allowed: boolean;
  reason?: string;
} {
  const resolvedRoot = resolve(workspaceRoot);
  const resolvedTarget = resolve(resolvedRoot, targetPath);
  const rel = relative(normalizeFsPath(resolvedRoot), normalizeFsPath(resolvedTarget)).replace(
    /\\/g,
    "/",
  );

  if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) {
    return {
      allowed: false,
      reason: `Blocked write outside workspace root: ${targetPath}`,
    };
  }

  const segments = rel.split("/").filter(Boolean);
  if (segments.some((seg) => PROTECTED_SEGMENTS.has(seg) || seg.startsWith(".env."))) {
    return {
      allowed: false,
      reason: `Blocked modification to protected path: ${targetPath}`,
    };
  }

  return { allowed: true };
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
 * Create an inline Pi extension that intercepts `tool_call` events to enforce
 * workspace path boundaries and block destructive shell commands.
 */
export function createToolGuardExtension(options: ToolGuardOptions): InlineExtension {
  return {
    name: "picode-tool-guard",
    factory: (pi: ExtensionAPI) => {
      pi.on("tool_call", async (event): Promise<ToolCallEventResult | undefined> => {
        const mutationPath = getMutationPath(event);
        if (mutationPath !== undefined) {
          const check = isAllowedWorkspacePath(options.workspaceRoot, mutationPath);
          if (!check.allowed) {
            const reason = check.reason ?? `Blocked path: ${mutationPath}`;
            options.onBlocked?.({
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              reason,
            });
            return { block: true, reason };
          }
        }

        const command = getShellCommand(event);
        if (command !== undefined) {
          const matched = DESTRUCTIVE_SHELL_PATTERNS.find((pattern) => pattern.test(command));
          if (matched) {
            if (options.onApprovalRequired) {
              const approved = await options.onApprovalRequired({
                toolCallId: event.toolCallId,
                toolName: event.toolName,
                reason: `Destructive shell pattern detected: ${command}`,
              });
              if (approved) return undefined;
            }
            const reason = `Blocked destructive shell command: ${command}`;
            options.onBlocked?.({
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              reason,
            });
            return {
              block: true,
              reason,
            };
          }
        }

        return undefined;
      });
    },
  };
}
