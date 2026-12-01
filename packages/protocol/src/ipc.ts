import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";

export const IPC_CHANNELS = {
  SYSTEM_PING: "picode:system:ping",
  SYSTEM_RUNTIME_INFO: "picode:system:runtimeInfo",
} as const;

export const PingRequestSchema = Type.Object({
  message: Type.String({ minLength: 1 }),
  sentAt: Type.Number(),
});
export type PingRequest = Static<typeof PingRequestSchema>;

export const PingResponseSchema = Type.Object({
  reply: Type.String(),
  receivedAt: Type.Number(),
  appVersion: Type.String(),
});
export type PingResponse = Static<typeof PingResponseSchema>;

export const RuntimeInfoSchema = Type.Object({
  appVersion: Type.String(),
  platform: Type.String(),
  arch: Type.String(),
  nodeVersion: Type.String(),
  electronVersion: Type.String(),
  chromeVersion: Type.String(),
  nodePtyReady: Type.Boolean(),
  sqliteReady: Type.Boolean(),
});
export type RuntimeInfo = Static<typeof RuntimeInfoSchema>;

export const IpcErrorSchema = Type.Object({
  code: Type.String(),
  message: Type.String(),
  details: Type.Optional(Type.Unknown()),
});
export type IpcError = Static<typeof IpcErrorSchema>;

export interface PicodeBridge {
  ping: (req: PingRequest) => Promise<PingResponse>;
  getRuntimeInfo: () => Promise<RuntimeInfo>;
}

/** Validate an unknown payload against a TypeBox schema and return typed errors on failure. */
export function validateSchema<T extends TSchema>(
  schema: T,
  payload: unknown,
): { ok: true; data: Static<T> } | { ok: false; errors: Array<{ path: string; message: string }> } {
  if (Value.Check(schema, payload)) {
    return { ok: true, data: payload as Static<T> };
  }
  const errors = Array.from(Value.Errors(schema, payload)).map((err) => ({
    path: err.instancePath || "/",
    message: err.message,
  }));
  return { ok: false, errors };
}

/** Assert a payload matches a TypeBox schema or throw a descriptive Error. */
export function parseSchema<T extends TSchema>(
  schema: T,
  payload: unknown,
  label = "payload",
): Static<T> {
  const result = validateSchema(schema, payload);
  if (result.ok) {
    return result.data;
  }
  const summary = result.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
  throw new Error(`Invalid ${label}: ${summary}`);
}
