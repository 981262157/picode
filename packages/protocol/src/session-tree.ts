import { type Static, Type } from "typebox";

export const SessionTreeNodeItemSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  parentId: Type.Union([Type.String(), Type.Null()]),
  depth: Type.Integer({ minimum: 0 }),
  entryType: Type.String(),
  role: Type.Optional(Type.Union([Type.Literal("user"), Type.Literal("assistant")])),
  preview: Type.String(),
  timestamp: Type.String(),
  label: Type.Optional(Type.String()),
  childCount: Type.Integer({ minimum: 0 }),
  isOnActiveBranch: Type.Boolean(),
  isLeaf: Type.Boolean(),
});
export type SessionTreeNodeItem = Static<typeof SessionTreeNodeItemSchema>;

export const SessionBranchMessageSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  role: Type.Union([Type.Literal("user"), Type.Literal("assistant")]),
  text: Type.String(),
  timestamp: Type.Number(),
});
export type SessionBranchMessage = Static<typeof SessionBranchMessageSchema>;

export const SessionTreeSnapshotSchema = Type.Object({
  sessionId: Type.String(),
  sessionFile: Type.Union([Type.String(), Type.Null()]),
  leafId: Type.Union([Type.String(), Type.Null()]),
  branchCount: Type.Integer({ minimum: 0 }),
  nodes: Type.Array(SessionTreeNodeItemSchema),
  activeMessages: Type.Array(SessionBranchMessageSchema),
  editorText: Type.Optional(Type.String()),
});
export type SessionTreeSnapshot = Static<typeof SessionTreeSnapshotSchema>;

export const NavigateSessionTreeRequestSchema = Type.Object({
  targetId: Type.String({ minLength: 1 }),
});
export type NavigateSessionTreeRequest = Static<typeof NavigateSessionTreeRequestSchema>;

export const ForkSessionRequestSchema = Type.Object({
  entryId: Type.String({ minLength: 1 }),
  position: Type.Optional(Type.Union([Type.Literal("before"), Type.Literal("at")])),
});
export type ForkSessionRequest = Static<typeof ForkSessionRequestSchema>;
