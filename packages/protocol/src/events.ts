import { type Static, Type } from "typebox";
import { PendingApprovalSchema } from "./changeset.js";

export const AgentStreamEventSchema = Type.Union([
  Type.Object({
    type: Type.Literal("run_start"),
    sessionId: Type.String(),
  }),
  Type.Object({
    type: Type.Literal("run_end"),
    sessionId: Type.String(),
    aborted: Type.Boolean(),
  }),
  Type.Object({
    type: Type.Literal("text_delta"),
    sessionId: Type.String(),
    delta: Type.String(),
  }),
  Type.Object({
    type: Type.Literal("thinking_delta"),
    sessionId: Type.String(),
    delta: Type.String(),
  }),
  Type.Object({
    type: Type.Literal("tool_start"),
    sessionId: Type.String(),
    toolCallId: Type.String(),
    toolName: Type.String(),
    argsPreview: Type.Optional(Type.String()),
  }),
  Type.Object({
    type: Type.Literal("tool_blocked"),
    sessionId: Type.String(),
    toolCallId: Type.String(),
    toolName: Type.String(),
    reason: Type.String(),
  }),
  Type.Object({
    type: Type.Literal("tool_end"),
    sessionId: Type.String(),
    toolCallId: Type.String(),
    toolName: Type.String(),
    isError: Type.Boolean(),
    outputPreview: Type.Optional(Type.String()),
    durationMs: Type.Optional(Type.Number()),
  }),
  Type.Object({
    type: Type.Literal("queue_update"),
    sessionId: Type.String(),
    steering: Type.Array(Type.String()),
    followUp: Type.Array(Type.String()),
  }),
  Type.Object({
    type: Type.Literal("approval_requested"),
    sessionId: Type.String(),
    approval: PendingApprovalSchema,
  }),
  Type.Object({
    type: Type.Literal("approval_resolved"),
    sessionId: Type.String(),
    approvalId: Type.String(),
    toolCallId: Type.String(),
    approved: Type.Boolean(),
  }),
  Type.Object({
    type: Type.Literal("error"),
    sessionId: Type.String(),
    message: Type.String(),
  }),
]);

export type AgentStreamEvent = Static<typeof AgentStreamEventSchema>;
