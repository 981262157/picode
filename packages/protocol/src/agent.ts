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
  supportedThinkingLevels: Type.Array(ThinkingLevelSchema),
});
export type AgentActiveModel = Static<typeof AgentActiveModelSchema>;

export const AgentPermissionModeSchema = Type.Union([
  Type.Literal("ask"),
  Type.Literal("auto"),
  Type.Literal("readOnly"),
]);
export type AgentPermissionMode = Static<typeof AgentPermissionModeSchema>;

export const AgentContextUsageSchema = Type.Object({
  tokens: Type.Union([Type.Number(), Type.Null()]),
  contextWindow: Type.Number(),
  percent: Type.Union([Type.Number(), Type.Null()]),
});
export type AgentContextUsage = Static<typeof AgentContextUsageSchema>;

export const UpdateAgentConfigRequestSchema = Type.Object({
  provider: Type.Optional(Type.String({ minLength: 1 })),
  modelId: Type.Optional(Type.String({ minLength: 1 })),
  thinkingLevel: Type.Optional(ThinkingLevelSchema),
  permissionMode: Type.Optional(AgentPermissionModeSchema),
});
export type UpdateAgentConfigRequest = Static<typeof UpdateAgentConfigRequestSchema>;

export const AgentStateSnapshotSchema = Type.Object({
  sessionId: Type.String({ minLength: 1 }),
  cwd: Type.Union([Type.String(), Type.Null()]),
  isStreaming: Type.Boolean(),
  activeModel: Type.Union([AgentActiveModelSchema, Type.Null()]),
  thinkingLevel: ThinkingLevelSchema,
  permissionMode: AgentPermissionModeSchema,
  activeTools: Type.Array(Type.String()),
  pendingSteering: Type.Array(Type.String()),
  pendingFollowUp: Type.Array(Type.String()),
  contextUsage: Type.Optional(Type.Union([AgentContextUsageSchema, Type.Null()])),
});
export type AgentStateSnapshot = Static<typeof AgentStateSnapshotSchema>;

export const InlineEditRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  instruction: Type.String({ minLength: 1 }),
  selectionText: Type.String(),
  prefixContext: Type.String(),
  suffixContext: Type.String(),
  startLine: Type.Integer({ minimum: 1 }),
  endLine: Type.Integer({ minimum: 1 }),
  fileDiagnostics: Type.Optional(Type.Array(Type.String())),
});
export type InlineEditRequest = Static<typeof InlineEditRequestSchema>;

export const InlineEditResponseSchema = Type.Object({
  replacementText: Type.String(),
  modelId: Type.String(),
});
export type InlineEditResponse = Static<typeof InlineEditResponseSchema>;
