import { type Static, Type } from "typebox";

export const DiagnosticSeveritySchema = Type.Union([
  Type.Literal("error"),
  Type.Literal("warning"),
  Type.Literal("info"),
  Type.Literal("hint"),
]);
export type DiagnosticSeverity = Static<typeof DiagnosticSeveritySchema>;

export const DiagnosticSourceSchema = Type.Union([
  Type.Literal("tsc"),
  Type.Literal("eslint"),
  Type.Literal("biome"),
  Type.Literal("lsp"),
  Type.Literal("custom"),
]);
export type DiagnosticSource = Static<typeof DiagnosticSourceSchema>;

export const DiagnosticItemSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  file: Type.String({ minLength: 1 }),
  uri: Type.Optional(Type.String()),
  line: Type.Integer({ minimum: 1 }),
  column: Type.Integer({ minimum: 1 }),
  endLine: Type.Optional(Type.Integer({ minimum: 1 })),
  endColumn: Type.Optional(Type.Integer({ minimum: 1 })),
  severity: DiagnosticSeveritySchema,
  source: DiagnosticSourceSchema,
  code: Type.Optional(Type.Union([Type.String(), Type.Number()])),
  message: Type.String({ minLength: 1 }),
});
export type DiagnosticItem = Static<typeof DiagnosticItemSchema>;

export const DiagnosticsSummarySchema = Type.Object({
  errors: Type.Integer({ minimum: 0 }),
  warnings: Type.Integer({ minimum: 0 }),
  infos: Type.Integer({ minimum: 0 }),
  total: Type.Integer({ minimum: 0 }),
});
export type DiagnosticsSummary = Static<typeof DiagnosticsSummarySchema>;

export const DiagnosticsSnapshotSchema = Type.Object({
  workspaceRoot: Type.Union([Type.String(), Type.Null()]),
  checkedAt: Type.Number({ minimum: 0 }),
  running: Type.Boolean(),
  sources: Type.Array(DiagnosticSourceSchema),
  summary: DiagnosticsSummarySchema,
  items: Type.Array(DiagnosticItemSchema),
  checkerErrors: Type.Array(Type.String()),
});
export type DiagnosticsSnapshot = Static<typeof DiagnosticsSnapshotSchema>;

export const RunProjectCheckRequestSchema = Type.Object({
  sources: Type.Optional(Type.Array(DiagnosticSourceSchema)),
});
export type RunProjectCheckRequest = Static<typeof RunProjectCheckRequestSchema>;

export const LspRangeSchema = Type.Object({
  startLine: Type.Integer({ minimum: 1 }),
  startColumn: Type.Integer({ minimum: 1 }),
  endLine: Type.Integer({ minimum: 1 }),
  endColumn: Type.Integer({ minimum: 1 }),
});
export type LspRange = Static<typeof LspRangeSchema>;

export const LspDidOpenRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  languageId: Type.String({ minLength: 1 }),
  version: Type.Integer({ minimum: 1 }),
  text: Type.String(),
});
export type LspDidOpenRequest = Static<typeof LspDidOpenRequestSchema>;

export const LspDidChangeRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  version: Type.Integer({ minimum: 1 }),
  text: Type.String(),
});
export type LspDidChangeRequest = Static<typeof LspDidChangeRequestSchema>;

export const LspDidSaveRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  text: Type.Optional(Type.String()),
});
export type LspDidSaveRequest = Static<typeof LspDidSaveRequestSchema>;

export const LspDidCloseRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
});
export type LspDidCloseRequest = Static<typeof LspDidCloseRequestSchema>;

export const LspDocumentPositionRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  line: Type.Integer({ minimum: 1 }),
  column: Type.Integer({ minimum: 1 }),
});
export type LspDocumentPositionRequest = Static<typeof LspDocumentPositionRequestSchema>;

export const LspLocationSchema = Type.Object({
  file: Type.String({ minLength: 1 }),
  uri: Type.String({ minLength: 1 }),
  isWorkspaceFile: Type.Boolean(),
  range: LspRangeSchema,
});
export type LspLocation = Static<typeof LspLocationSchema>;

export const LspDefinitionResultSchema = Type.Object({
  locations: Type.Array(LspLocationSchema),
});
export type LspDefinitionResult = Static<typeof LspDefinitionResultSchema>;

export const LspHoverBlockSchema = Type.Object({
  value: Type.String(),
  language: Type.Optional(Type.String()),
});
export type LspHoverBlock = Static<typeof LspHoverBlockSchema>;

export const LspHoverResultSchema = Type.Object({
  contents: Type.Array(LspHoverBlockSchema),
  range: Type.Optional(LspRangeSchema),
});
export type LspHoverResult = Static<typeof LspHoverResultSchema>;

export const LspCompletionRequestSchema = Type.Object({
  relPath: Type.String({ minLength: 1 }),
  line: Type.Integer({ minimum: 1 }),
  column: Type.Integer({ minimum: 1 }),
  triggerCharacter: Type.Optional(Type.String()),
  triggerKind: Type.Optional(Type.Integer({ minimum: 1, maximum: 3 })),
});
export type LspCompletionRequest = Static<typeof LspCompletionRequestSchema>;

export const LspCompletionItemSchema = Type.Object({
  label: Type.String({ minLength: 1 }),
  kind: Type.Integer({ minimum: 1 }),
  detail: Type.Optional(Type.String()),
  documentation: Type.Optional(Type.String()),
  sortText: Type.Optional(Type.String()),
  filterText: Type.Optional(Type.String()),
  insertText: Type.String(),
  insertTextFormat: Type.Union([Type.Literal("plain"), Type.Literal("snippet")]),
  textEditRange: Type.Optional(LspRangeSchema),
});
export type LspCompletionItem = Static<typeof LspCompletionItemSchema>;

export const LspCompletionResultSchema = Type.Object({
  isIncomplete: Type.Boolean(),
  items: Type.Array(LspCompletionItemSchema),
});
export type LspCompletionResult = Static<typeof LspCompletionResultSchema>;
