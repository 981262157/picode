import { type Static, Type } from "typebox";

export const SafetyRiskLevelSchema = Type.Union([
  Type.Literal("safe"),
  Type.Literal("confirm"),
  Type.Literal("block"),
]);
export type SafetyRiskLevel = Static<typeof SafetyRiskLevelSchema>;

export const PendingApprovalSchema = Type.Object({
  approvalId: Type.String({ minLength: 1 }),
  sessionId: Type.String({ minLength: 1 }),
  toolCallId: Type.String({ minLength: 1 }),
  toolName: Type.String({ minLength: 1 }),
  riskLevel: Type.Literal("confirm"),
  reason: Type.String({ minLength: 1 }),
  command: Type.Optional(Type.String()),
  targetPath: Type.Optional(Type.String()),
  createdAt: Type.Number({ minimum: 0 }),
});
export type PendingApproval = Static<typeof PendingApprovalSchema>;

export const ResolveApprovalRequestSchema = Type.Object({
  approvalId: Type.String({ minLength: 1 }),
  approved: Type.Boolean(),
  note: Type.Optional(Type.String()),
});
export type ResolveApprovalRequest = Static<typeof ResolveApprovalRequestSchema>;

export const ChangeKindSchema = Type.Union([
  Type.Literal("created"),
  Type.Literal("modified"),
  Type.Literal("deleted"),
]);
export type ChangeKind = Static<typeof ChangeKindSchema>;

export const ChangeStatusSchema = Type.Union([
  Type.Literal("pending"),
  Type.Literal("accepted"),
  Type.Literal("rejected"),
]);
export type ChangeStatus = Static<typeof ChangeStatusSchema>;

export const FileChangeEntrySchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  changeKind: ChangeKindSchema,
  status: ChangeStatusSchema,
  beforeContent: Type.Union([Type.String(), Type.Null()]),
  afterContent: Type.Union([Type.String(), Type.Null()]),
  updatedAt: Type.Number({ minimum: 0 }),
});
export type FileChangeEntry = Static<typeof FileChangeEntrySchema>;

export const ChangeSetSnapshotSchema = Type.Object({
  checkpointId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
  workspaceRoot: Type.Union([Type.String(), Type.Null()]),
  label: Type.String(),
  createdAt: Type.Number({ minimum: 0 }),
  files: Type.Array(FileChangeEntrySchema),
  pendingCount: Type.Integer({ minimum: 0 }),
});
export type ChangeSetSnapshot = Static<typeof ChangeSetSnapshotSchema>;

export const ChangeSetFileActionRequestSchema = Type.Object({
  checkpointId: Type.Optional(Type.String({ minLength: 1 })),
  relPath: Type.String({ minLength: 1 }),
});
export type ChangeSetFileActionRequest = Static<typeof ChangeSetFileActionRequestSchema>;

export const RollbackCheckpointRequestSchema = Type.Object({
  checkpointId: Type.Optional(Type.String({ minLength: 1 })),
});
export type RollbackCheckpointRequest = Static<typeof RollbackCheckpointRequestSchema>;

export const ChangeSetMutationResultSchema = Type.Object({
  snapshot: ChangeSetSnapshotSchema,
  restoredPaths: Type.Array(Type.String()),
  deletedPaths: Type.Array(Type.String()),
});
export type ChangeSetMutationResult = Static<typeof ChangeSetMutationResultSchema>;
