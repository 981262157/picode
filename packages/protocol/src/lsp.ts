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
