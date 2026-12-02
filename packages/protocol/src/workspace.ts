import { type Static, Type } from "typebox";

export const WorkspaceInfoSchema = Type.Object({
  rootPath: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 1 }),
});
export type WorkspaceInfo = Static<typeof WorkspaceInfoSchema>;

export const OpenWorkspaceDialogResultSchema = Type.Object({
  canceled: Type.Boolean(),
  workspace: Type.Union([WorkspaceInfoSchema, Type.Null()]),
});
export type OpenWorkspaceDialogResult = Static<typeof OpenWorkspaceDialogResultSchema>;

export const SetWorkspaceRootRequestSchema = Type.Object({
  rootPath: Type.String({ minLength: 1 }),
});
export type SetWorkspaceRootRequest = Static<typeof SetWorkspaceRootRequestSchema>;

export const FsEntryKindSchema = Type.Union([Type.Literal("file"), Type.Literal("directory")]);
export type FsEntryKind = Static<typeof FsEntryKindSchema>;

export const FsEntrySchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  relPath: Type.String({ minLength: 1 }),
  kind: FsEntryKindSchema,
  ignored: Type.Boolean(),
});
export type FsEntry = Static<typeof FsEntrySchema>;

export const ListDirRequestSchema = Type.Object({
  relPath: Type.String(),
});
export type ListDirRequest = Static<typeof ListDirRequestSchema>;

export const ListDirResponseSchema = Type.Object({
  relPath: Type.String(),
  entries: Type.Array(FsEntrySchema),
});
export type ListDirResponse = Static<typeof ListDirResponseSchema>;

export const ReadFileRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
});
export type ReadFileRequest = Static<typeof ReadFileRequestSchema>;

export const ReadFileResponseSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  content: Type.String(),
  size: Type.Number(),
  isBinary: Type.Boolean(),
  tooLarge: Type.Boolean(),
});
export type ReadFileResponse = Static<typeof ReadFileResponseSchema>;

export const WriteFileRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  content: Type.String(),
});
export type WriteFileRequest = Static<typeof WriteFileRequestSchema>;

export const WriteFileResponseSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  size: Type.Number(),
});
export type WriteFileResponse = Static<typeof WriteFileResponseSchema>;

export const CreateEntryRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  kind: FsEntryKindSchema,
  content: Type.Optional(Type.String()),
});
export type CreateEntryRequest = Static<typeof CreateEntryRequestSchema>;

export const RenameEntryRequestSchema = Type.Object({
  fromRelPath: Type.String({ minLength: 1 }),
  toRelPath: Type.String({ minLength: 1 }),
});
export type RenameEntryRequest = Static<typeof RenameEntryRequestSchema>;

export const DeleteEntryRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
});
export type DeleteEntryRequest = Static<typeof DeleteEntryRequestSchema>;

export const FsWatchEventKindSchema = Type.Union([
  Type.Literal("add"),
  Type.Literal("change"),
  Type.Literal("unlink"),
  Type.Literal("addDir"),
  Type.Literal("unlinkDir"),
]);
export type FsWatchEventKind = Static<typeof FsWatchEventKindSchema>;

export const FsWatchEventSchema = Type.Object({
  workspaceRoot: Type.String({ minLength: 1 }),
  kind: FsWatchEventKindSchema,
  relPath: Type.String(),
  parentRelPath: Type.String(),
});
export type FsWatchEvent = Static<typeof FsWatchEventSchema>;
