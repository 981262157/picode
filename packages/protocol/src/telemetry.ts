import { type Static, Type } from "typebox";

export const TraceRunModeSchema = Type.Union([
  Type.Literal("chat"),
  Type.Literal("builder"),
  Type.Literal("inline_edit"),
]);
export type TraceRunMode = Static<typeof TraceRunModeSchema>;

export const TraceRunStatusSchema = Type.Union([
  Type.Literal("running"),
  Type.Literal("success"),
  Type.Literal("aborted"),
  Type.Literal("error"),
]);
export type TraceRunStatus = Static<typeof TraceRunStatusSchema>;

export const TraceSpanKindSchema = Type.Union([
  Type.Literal("agent_run"),
  Type.Literal("llm_turn"),
  Type.Literal("tool_call"),
  Type.Literal("builder_heal"),
]);
export type TraceSpanKind = Static<typeof TraceSpanKindSchema>;

export const TraceSpanStatusSchema = Type.Union([
  Type.Literal("running"),
  Type.Literal("ok"),
  Type.Literal("error"),
  Type.Literal("blocked"),
]);
export type TraceSpanStatus = Static<typeof TraceSpanStatusSchema>;

export const TraceRunRecordSchema = Type.Object({
  runId: Type.String({ minLength: 1 }),
  sessionId: Type.String(),
  mode: TraceRunModeSchema,
  provider: Type.String(),
  modelId: Type.String(),
  status: TraceRunStatusSchema,
  promptPreview: Type.String(),
  startedAt: Type.Number(),
  endedAt: Type.Union([Type.Number(), Type.Null()]),
  ttftMs: Type.Union([Type.Number(), Type.Null()]),
  durationMs: Type.Union([Type.Number(), Type.Null()]),
  inputTokens: Type.Integer({ minimum: 0 }),
  outputTokens: Type.Integer({ minimum: 0 }),
  cacheReadTokens: Type.Integer({ minimum: 0 }),
  cacheWriteTokens: Type.Integer({ minimum: 0 }),
  totalTokens: Type.Integer({ minimum: 0 }),
  costUsd: Type.Number({ minimum: 0 }),
  toolCount: Type.Integer({ minimum: 0 }),
  toolErrorCount: Type.Integer({ minimum: 0 }),
  errorMessage: Type.Union([Type.String(), Type.Null()]),
});
export type TraceRunRecord = Static<typeof TraceRunRecordSchema>;

export const TraceSpanRecordSchema = Type.Object({
  spanId: Type.String({ minLength: 1 }),
  runId: Type.String({ minLength: 1 }),
  parentSpanId: Type.Union([Type.String(), Type.Null()]),
  kind: TraceSpanKindSchema,
  name: Type.String(),
  status: TraceSpanStatusSchema,
  startedAt: Type.Number(),
  durationMs: Type.Union([Type.Number(), Type.Null()]),
  summary: Type.String(),
});
export type TraceSpanRecord = Static<typeof TraceSpanRecordSchema>;

export const InsightsSummarySchema = Type.Object({
  totalRuns: Type.Integer({ minimum: 0 }),
  successRuns: Type.Integer({ minimum: 0 }),
  errorRuns: Type.Integer({ minimum: 0 }),
  avgTtftMs: Type.Union([Type.Number(), Type.Null()]),
  avgDurationMs: Type.Union([Type.Number(), Type.Null()]),
  totalInputTokens: Type.Integer({ minimum: 0 }),
  totalOutputTokens: Type.Integer({ minimum: 0 }),
  totalTokens: Type.Integer({ minimum: 0 }),
  totalCostUsd: Type.Number({ minimum: 0 }),
  totalToolCalls: Type.Integer({ minimum: 0 }),
  toolSuccessRate: Type.Number({ minimum: 0, maximum: 100 }),
  changesetAcceptedFiles: Type.Integer({ minimum: 0 }),
  changesetRejectedFiles: Type.Integer({ minimum: 0 }),
  changesetAcceptanceRate: Type.Number({ minimum: 0, maximum: 100 }),
  builderHealSuccesses: Type.Integer({ minimum: 0 }),
  builderHealAttempts: Type.Integer({ minimum: 0 }),
  recentRuns: Type.Array(TraceRunRecordSchema),
  recentSpans: Type.Array(TraceSpanRecordSchema),
});
export type InsightsSummary = Static<typeof InsightsSummarySchema>;
