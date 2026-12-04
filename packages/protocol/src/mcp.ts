import { type Static, Type } from "typebox";

export const McpTransportSchema = Type.Union([Type.Literal("stdio"), Type.Literal("http")]);
export type McpTransport = Static<typeof McpTransportSchema>;

export const McpServerScopeSchema = Type.Union([Type.Literal("global"), Type.Literal("project")]);
export type McpServerScope = Static<typeof McpServerScopeSchema>;

export const McpExposureModeSchema = Type.Union([
  Type.Literal("direct"),
  Type.Literal("codemode"),
  Type.Literal("deferred"),
  Type.Literal("hidden"),
]);
export type McpExposureMode = Static<typeof McpExposureModeSchema>;

export const McpServerSummarySchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  scope: McpServerScopeSchema,
  transport: McpTransportSchema,
  enabled: Type.Boolean(),
  exposure: McpExposureModeSchema,
  command: Type.Optional(Type.String()),
  args: Type.Optional(Type.Array(Type.String())),
  url: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  tools: Type.Array(Type.String()),
  status: Type.Union([
    Type.Literal("connected"),
    Type.Literal("configured"),
    Type.Literal("disabled"),
  ]),
});
export type McpServerSummary = Static<typeof McpServerSummarySchema>;

export const SaveMcpServerRequestSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  scope: McpServerScopeSchema,
  transport: McpTransportSchema,
  enabled: Type.Boolean(),
  exposure: Type.Optional(McpExposureModeSchema),
  command: Type.Optional(Type.String()),
  args: Type.Optional(Type.Array(Type.String())),
  env: Type.Optional(Type.Record(Type.String(), Type.String())),
  url: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
});
export type SaveMcpServerRequest = Static<typeof SaveMcpServerRequestSchema>;

export const ToggleMcpServerRequestSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  scope: McpServerScopeSchema,
  enabled: Type.Boolean(),
});
export type ToggleMcpServerRequest = Static<typeof ToggleMcpServerRequestSchema>;

export const DeleteMcpServerRequestSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  scope: McpServerScopeSchema,
});
export type DeleteMcpServerRequest = Static<typeof DeleteMcpServerRequestSchema>;

export const McpStateSnapshotSchema = Type.Object({
  servers: Type.Array(McpServerSummarySchema),
  exposedTools: Type.Array(Type.String()),
  errors: Type.Array(Type.String()),
  globalConfigPath: Type.String(),
  projectConfigPath: Type.Union([Type.String(), Type.Null()]),
});
export type McpStateSnapshot = Static<typeof McpStateSnapshotSchema>;
