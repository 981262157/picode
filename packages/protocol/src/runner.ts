import { type Static, Type } from "typebox";
import { TerminalInfoSchema } from "./terminal.js";

export const RunModeSchema = Type.Union([Type.Literal("file"), Type.Literal("script")]);
export type RunMode = Static<typeof RunModeSchema>;

export const PackageManagerKindSchema = Type.Union([
  Type.Literal("npm"),
  Type.Literal("pnpm"),
  Type.Literal("yarn"),
  Type.Literal("bun"),
]);
export type PackageManagerKind = Static<typeof PackageManagerKindSchema>;

export const ProjectScriptItemSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  command: Type.String(),
});
export type ProjectScriptItem = Static<typeof ProjectScriptItemSchema>;

export const GetRunOptionsResponseSchema = Type.Object({
  hasWorkspace: Type.Boolean(),
  packageManager: PackageManagerKindSchema,
  scripts: Type.Array(ProjectScriptItemSchema),
});
export type GetRunOptionsResponse = Static<typeof GetRunOptionsResponseSchema>;

export const StartRunRequestSchema = Type.Object({
  mode: RunModeSchema,
  relPath: Type.Optional(Type.String({ minLength: 1 })),
  scriptName: Type.Optional(Type.String({ minLength: 1 })),
  cols: Type.Number({ minimum: 2 }),
  rows: Type.Number({ minimum: 1 }),
});
export type StartRunRequest = Static<typeof StartRunRequestSchema>;

export const StartRunResponseSchema = Type.Object({
  started: Type.Boolean(),
  label: Type.String(),
  commandLine: Type.String(),
  terminalInfo: Type.Optional(TerminalInfoSchema),
  reason: Type.Optional(Type.String()),
});
export type StartRunResponse = Static<typeof StartRunResponseSchema>;
