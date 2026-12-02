import { type Static, Type } from "typebox";
import { ThinkingLevelSchema } from "./settings.js";

export const AgentPromptModeSchema = Type.Union([
  Type.Literal("prompt"),
  Type.Literal("steer"),
  Type.Literal("followUp"),
]);
export type AgentPromptMode = Static<typeof AgentPromptModeSchema>;

export const AllowedImageMimeTypeSchema = Type.Union([
  Type.Literal("image/png"),
  Type.Literal("image/jpeg"),
  Type.Literal("image/webp"),
  Type.Literal("image/gif"),
]);
export type AllowedImageMimeType = Static<typeof AllowedImageMimeTypeSchema>;

export const AgentImageAttachmentSchema = Type.Object({
  name: Type.Optional(Type.String({ maxLength: 260 })),
  mimeType: AllowedImageMimeTypeSchema,
  data: Type.String({ minLength: 1, maxLength: 8_000_000 }),
});
export type AgentImageAttachment = Static<typeof AgentImageAttachmentSchema>;

export const AgentTextAttachmentSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 260 }),
  content: Type.String({ maxLength: 262_144 }),
  mimeType: Type.Optional(Type.String({ maxLength: 120 })),
});
export type AgentTextAttachment = Static<typeof AgentTextAttachmentSchema>;

export const AgentPromptRequestSchema = Type.Object({
  text: Type.String({ minLength: 1 }),
  mode: Type.Optional(AgentPromptModeSchema),
  images: Type.Optional(Type.Array(AgentImageAttachmentSchema, { maxItems: 5 })),
  attachments: Type.Optional(Type.Array(AgentTextAttachmentSchema, { maxItems: 5 })),
});
export type AgentPromptRequest = Static<typeof AgentPromptRequestSchema>;

export const AgentPromptDispositionSchema = Type.Union([
  Type.Literal("started"),
  Type.Literal("queued"),
  Type.Literal("handled"),
]);
export type AgentPromptDisposition = Static<typeof AgentPromptDispositionSchema>;

export const AgentPromptResponseSchema = Type.Object({
  sessionId: Type.String({ minLength: 1 }),
  disposition: AgentPromptDispositionSchema,
});
export type AgentPromptResponse = Static<typeof AgentPromptResponseSchema>;

export const AgentActiveModelSchema = Type.Object({
  provider: Type.String(),
  id: Type.String(),
  name: Type.String(),
  supportsImageInput: Type.Boolean(),
});
export type AgentActiveModel = Static<typeof AgentActiveModelSchema>;

export const AgentStateSnapshotSchema = Type.Object({
  sessionId: Type.String({ minLength: 1 }),
  cwd: Type.Union([Type.String(), Type.Null()]),
  isStreaming: Type.Boolean(),
  activeModel: Type.Union([AgentActiveModelSchema, Type.Null()]),
  thinkingLevel: ThinkingLevelSchema,
  activeTools: Type.Array(Type.String()),
  pendingSteering: Type.Array(Type.String()),
  pendingFollowUp: Type.Array(Type.String()),
});
export type AgentStateSnapshot = Static<typeof AgentStateSnapshotSchema>;
