import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import {
  createSafetyGuardExtension,
  isAllowedWorkspacePath,
  type SafetyApprovalRequest,
} from "./safety-guard.js";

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

export { isAllowedWorkspacePath };

/**
 * Backward-compatible wrapper delegating to `createSafetyGuardExtension`.
 */
export function createToolGuardExtension(options: ToolGuardOptions): InlineExtension {
  const onApprovalRequired = options.onApprovalRequired;
  return createSafetyGuardExtension({
    workspaceRoot: options.workspaceRoot,
    onApprovalRequired: onApprovalRequired
      ? (req: SafetyApprovalRequest) =>
          onApprovalRequired({
            toolCallId: req.toolCallId,
            toolName: req.toolName,
            reason: req.reason,
          })
      : undefined,
    onBlocked: options.onBlocked,
  });
}
