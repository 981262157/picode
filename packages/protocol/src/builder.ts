import { type Static, Type } from "typebox";
import { AgentImageAttachmentSchema, AgentTextAttachmentSchema } from "./agent.js";
import { RuleModeSchema } from "./rules.js";

export const BuilderTaskStatusSchema = Type.Union([
  Type.Literal("idle"),
  Type.Literal("planning"),
  Type.Literal("executing"),
  Type.Literal("verifying"),
  Type.Literal("healing"),
  Type.Literal("completed"),
  Type.Literal("failed"),
  Type.Literal("stopped"),
]);
export type BuilderTaskStatus = Static<typeof BuilderTaskStatusSchema>;

export const BuilderPlanStepStatusSchema = Type.Union([
  Type.Literal("pending"),
  Type.Literal("in_progress"),
  Type.Literal("done"),
  Type.Literal("failed"),
]);
export type BuilderPlanStepStatus = Static<typeof BuilderPlanStepStatusSchema>;

export const BuilderPlanStepSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  title: Type.String({ minLength: 1 }),
  status: BuilderPlanStepStatusSchema,
});
export type BuilderPlanStep = Static<typeof BuilderPlanStepSchema>;

export const BuilderStateSnapshotSchema = Type.Object({
  taskId: Type.Union([Type.String(), Type.Null()]),
  active: Type.Boolean(),
  goal: Type.String(),
  status: BuilderTaskStatusSchema,
  iteration: Type.Integer({ minimum: 0 }),
  maxIterations: Type.Integer({ minimum: 1 }),
  modifiedFiles: Type.Array(Type.String()),
  remainingErrorCount: Type.Integer({ minimum: 0 }),
  planSteps: Type.Array(BuilderPlanStepSchema),
  summary: Type.Optional(Type.String()),
});
export type BuilderStateSnapshot = Static<typeof BuilderStateSnapshotSchema>;

export const StartBuilderTaskRequestSchema = Type.Object({
  prompt: Type.String({ minLength: 1 }),
  maxIterations: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })),
  images: Type.Optional(Type.Array(AgentImageAttachmentSchema)),
  attachments: Type.Optional(Type.Array(AgentTextAttachmentSchema)),
});
export type StartBuilderTaskRequest = Static<typeof StartBuilderTaskRequestSchema>;

export const MentionRuleItemSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  description: Type.String(),
  mode: RuleModeSchema,
});
export type MentionRuleItem = Static<typeof MentionRuleItemSchema>;

export const ListContextMentionsResponseSchema = Type.Object({
  files: Type.Array(Type.String()),
  rules: Type.Array(MentionRuleItemSchema),
  problemCount: Type.Integer({ minimum: 0 }),
});
export type ListContextMentionsResponse = Static<typeof ListContextMentionsResponseSchema>;
