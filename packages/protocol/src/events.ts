import { type Static, Type } from "typebox";

export const AgentStreamEventSchema = Type.Union([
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
  }),
  Type.Object({
    type: Type.Literal("error"),
    sessionId: Type.String(),
    message: Type.String(),
  }),
]);

export type AgentStreamEvent = Static<typeof AgentStreamEventSchema>;
