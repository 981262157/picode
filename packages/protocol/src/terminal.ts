import { type Static, Type } from "typebox";

export const CreateTerminalRequestSchema = Type.Object({
  cols: Type.Number({ minimum: 2 }),
  rows: Type.Number({ minimum: 1 }),
  cwd: Type.Optional(Type.String({ minLength: 1 })),
});
export type CreateTerminalRequest = Static<typeof CreateTerminalRequestSchema>;

export const TerminalInfoSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  shell: Type.String({ minLength: 1 }),
  cwd: Type.String({ minLength: 1 }),
});
export type TerminalInfo = Static<typeof TerminalInfoSchema>;

export const WriteTerminalRequestSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  data: Type.String(),
});
export type WriteTerminalRequest = Static<typeof WriteTerminalRequestSchema>;

export const ResizeTerminalRequestSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  cols: Type.Number({ minimum: 2 }),
  rows: Type.Number({ minimum: 1 }),
});
export type ResizeTerminalRequest = Static<typeof ResizeTerminalRequestSchema>;

export const KillTerminalRequestSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
});
export type KillTerminalRequest = Static<typeof KillTerminalRequestSchema>;

export const TerminalDataEventSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  data: Type.String(),
});
export type TerminalDataEvent = Static<typeof TerminalDataEventSchema>;

export const TerminalExitEventSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  exitCode: Type.Number(),
  signal: Type.Optional(Type.Number()),
});
export type TerminalExitEvent = Static<typeof TerminalExitEventSchema>;
