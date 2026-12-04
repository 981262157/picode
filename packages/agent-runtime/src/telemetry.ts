import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type {
  InsightsSummary,
  TraceRunMode,
  TraceRunRecord,
  TraceRunStatus,
  TraceSpanKind,
  TraceSpanRecord,
  TraceSpanStatus,
} from "@picode/protocol";
import type { Database } from "sql.js";
import { redactTraceText } from "./trace-redactor.js";

const pkgRequire = createRequire(import.meta.url);
const MAX_STORED_RUNS = 400;
const RECENT_RUNS_LIMIT = 30;
const FLUSH_DEBOUNCE_MS = 250;

export type TraceOutcomeKind =
  | "changeset_accept"
  | "changeset_reject"
  | "builder_heal_attempt"
  | "builder_heal_success";

export interface TelemetryStoreOptions {
  dbPath: string;
  getExtraSecrets?: () => readonly string[];
  onSummaryUpdated?: (summary: InsightsSummary) => void;
}

export interface StartTraceRunInput {
  runId?: string;
  sessionId: string;
  mode: TraceRunMode;
  provider: string;
  modelId: string;
  promptText: string;
  startedAt?: number;
}

export interface TraceUsageDelta {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalTokens?: number;
  costUsd?: number;
}

export interface StartTraceSpanInput {
  spanId?: string;
  runId: string;
  parentSpanId?: string | null;
  kind: TraceSpanKind;
  name: string;
  summary?: string;
  startedAt?: number;
}

function resolveSqlWasmPath(): string {
  const resolved = pkgRequire.resolve("sql.js/dist/sql-wasm.wasm");
  if (existsSync(resolved)) {
    return resolved;
  }
  const unpacked = resolved.replace("app.asar", "app.asar.unpacked");
  if (existsSync(unpacked)) {
    return unpacked;
  }
  return resolved;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function nullableNum(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function nullableStr(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * Local WASM SQLite (`sql.js`) trace persistence backing the Insights dashboard.
 * All prompt previews, tool summaries, and errors are scrubbed via `redactTraceText`.
 */
export class TelemetryStore {
  private readonly dbPath: string;
  private readonly getExtraSecrets?: () => readonly string[];
  private readonly onSummaryUpdated?: (summary: InsightsSummary) => void;
  private readonly runStartTimes = new Map<string, number>();
  private readonly runHasTtft = new Set<string>();
  private readonly spanMeta = new Map<
    string,
    { runId: string; kind: TraceSpanKind; startedAt: number }
  >();

  private db: Database | null;
  private flushTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  private constructor(db: Database, options: TelemetryStoreOptions) {
    this.db = db;
    this.dbPath = options.dbPath;
    this.getExtraSecrets = options.getExtraSecrets;
    this.onSummaryUpdated = options.onSummaryUpdated;
    this.initSchema();
  }

  static async create(options: TelemetryStoreOptions): Promise<TelemetryStore> {
    const initSqlJs = (await import("sql.js")).default;
    const wasmPath = resolveSqlWasmPath();
    const sqlDistDir = dirname(wasmPath);
    const SQL = await initSqlJs({
      locateFile: (file: string) => join(sqlDistDir, file),
    });

    let existingBytes: Uint8Array | undefined;
    if (existsSync(options.dbPath)) {
      try {
        existingBytes = new Uint8Array(readFileSync(options.dbPath));
      } catch {
        existingBytes = undefined;
      }
    }

    const db = existingBytes ? new SQL.Database(existingBytes) : new SQL.Database();
    return new TelemetryStore(db, options);
  }

  private initSchema(): void {
    const db = this.requireDb();
    db.run(`
      CREATE TABLE IF NOT EXISTS trace_runs (
        run_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        status TEXT NOT NULL,
        prompt_preview TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        ttft_ms INTEGER,
        duration_ms INTEGER,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        tool_count INTEGER NOT NULL DEFAULT 0,
        tool_error_count INTEGER NOT NULL DEFAULT 0,
        error_message TEXT
      );
      CREATE TABLE IF NOT EXISTS trace_spans (
        span_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        parent_span_id TEXT,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        duration_ms INTEGER,
        summary TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS trace_outcomes (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        count INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_trace_runs_started_at ON trace_runs(started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_trace_spans_run_id ON trace_spans(run_id, started_at ASC);
    `);
    this.flush();
  }

  private requireDb(): Database {
    if (!this.db) {
      throw new Error("TelemetryStore is already disposed.");
    }
    return this.db;
  }

  private redact(text: string, maxLength = 320): string {
    return redactTraceText(text, this.getExtraSecrets?.() ?? [], maxLength);
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, FLUSH_DEBOUNCE_MS);
  }

  private pruneOldRuns(): void {
    const db = this.db;
    if (!db) return;
    db.run(
      `DELETE FROM trace_runs WHERE run_id NOT IN (
        SELECT run_id FROM trace_runs ORDER BY started_at DESC LIMIT ?
      )`,
      [MAX_STORED_RUNS],
    );
    db.run(`DELETE FROM trace_spans WHERE run_id NOT IN (SELECT run_id FROM trace_runs)`);
  }

  private emitUpdated(): void {
    if (!this.db || !this.onSummaryUpdated) return;
    this.onSummaryUpdated(this.getSummary());
  }

  startRun(input: StartTraceRunInput): string {
    const db = this.requireDb();
    const runId = input.runId ?? randomUUID();
    const startedAt = input.startedAt ?? Date.now();
    this.runStartTimes.set(runId, startedAt);
    this.runHasTtft.delete(runId);

    db.run(
      `INSERT OR REPLACE INTO trace_runs (
        run_id, session_id, mode, provider, model_id, status, prompt_preview, started_at,
        ended_at, ttft_ms, duration_ms, input_tokens, output_tokens, cache_read_tokens,
        cache_write_tokens, total_tokens, cost_usd, tool_count, tool_error_count, error_message
      ) VALUES (?, ?, ?, ?, ?, 'running', ?, ?, NULL, NULL, NULL, 0, 0, 0, 0, 0, 0, 0, 0, NULL)`,
      [
        runId,
        input.sessionId,
        input.mode,
        input.provider,
        input.modelId,
        this.redact(input.promptText, 240),
        startedAt,
      ],
    );

    this.scheduleFlush();
    this.emitUpdated();
    return runId;
  }

  recordFirstToken(runId: string, now = Date.now()): void {
    const db = this.db;
    if (!db || this.runHasTtft.has(runId)) return;
    const startedAt = this.runStartTimes.get(runId);
    if (startedAt === undefined) return;
    this.runHasTtft.add(runId);
    const ttftMs = Math.max(0, Math.round(now - startedAt));
    db.run(`UPDATE trace_runs SET ttft_ms = COALESCE(ttft_ms, ?) WHERE run_id = ?`, [
      ttftMs,
      runId,
    ]);
    this.scheduleFlush();
  }

  addUsage(runId: string, delta: TraceUsageDelta): void {
    const db = this.db;
    if (!db) return;
    const inputTokens = Math.max(0, Math.round(delta.inputTokens ?? 0));
    const outputTokens = Math.max(0, Math.round(delta.outputTokens ?? 0));
    const cacheReadTokens = Math.max(0, Math.round(delta.cacheReadTokens ?? 0));
    const cacheWriteTokens = Math.max(0, Math.round(delta.cacheWriteTokens ?? 0));
    const totalTokens = Math.max(
      0,
      Math.round(
        delta.totalTokens ?? inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
      ),
    );
    const costUsd = Math.max(0, delta.costUsd ?? 0);

    db.run(
      `UPDATE trace_runs
       SET input_tokens = input_tokens + ?,
           output_tokens = output_tokens + ?,
           cache_read_tokens = cache_read_tokens + ?,
           cache_write_tokens = cache_write_tokens + ?,
           total_tokens = total_tokens + ?,
           cost_usd = cost_usd + ?
       WHERE run_id = ?`,
      [inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens, costUsd, runId],
    );
    this.scheduleFlush();
  }

  startSpan(input: StartTraceSpanInput): string {
    const db = this.requireDb();
    const spanId = input.spanId ?? randomUUID();
    const startedAt = input.startedAt ?? Date.now();
    this.spanMeta.set(spanId, { runId: input.runId, kind: input.kind, startedAt });

    db.run(
      `INSERT OR REPLACE INTO trace_spans (
        span_id, run_id, parent_span_id, kind, name, status, started_at, duration_ms, summary
      ) VALUES (?, ?, ?, ?, ?, 'running', ?, NULL, ?)`,
      [
        spanId,
        input.runId,
        input.parentSpanId ?? null,
        input.kind,
        input.name,
        startedAt,
        this.redact(input.summary ?? "", 260),
      ],
    );

    if (input.kind === "tool_call") {
      db.run(`UPDATE trace_runs SET tool_count = tool_count + 1 WHERE run_id = ?`, [input.runId]);
    }

    this.scheduleFlush();
    return spanId;
  }

  finishSpan(
    spanId: string,
    result: { status: TraceSpanStatus; summary?: string; durationMs?: number; endedAt?: number },
  ): void {
    const db = this.db;
    if (!db) return;
    const meta = this.spanMeta.get(spanId);
    this.spanMeta.delete(spanId);

    const endedAt = result.endedAt ?? Date.now();
    const computedDuration =
      result.durationMs !== undefined
        ? Math.max(0, Math.round(result.durationMs))
        : meta
          ? Math.max(0, Math.round(endedAt - meta.startedAt))
          : 0;

    if (result.summary !== undefined) {
      db.run(`UPDATE trace_spans SET status = ?, duration_ms = ?, summary = ? WHERE span_id = ?`, [
        result.status,
        computedDuration,
        this.redact(result.summary, 260),
        spanId,
      ]);
    } else {
      db.run(`UPDATE trace_spans SET status = ?, duration_ms = ? WHERE span_id = ?`, [
        result.status,
        computedDuration,
        spanId,
      ]);
    }

    if (meta?.kind === "tool_call" && (result.status === "error" || result.status === "blocked")) {
      db.run(`UPDATE trace_runs SET tool_error_count = tool_error_count + 1 WHERE run_id = ?`, [
        meta.runId,
      ]);
    }

    this.scheduleFlush();
  }

  finishRun(
    runId: string,
    result: {
      status: Exclude<TraceRunStatus, "running">;
      errorMessage?: string | null;
      endedAt?: number;
    },
  ): void {
    const db = this.db;
    if (!db) return;
    const endedAt = result.endedAt ?? Date.now();
    const startedAt = this.runStartTimes.get(runId);
    const durationMs =
      startedAt !== undefined ? Math.max(0, Math.round(endedAt - startedAt)) : null;

    this.runStartTimes.delete(runId);
    this.runHasTtft.delete(runId);

    db.run(
      `UPDATE trace_runs
       SET status = ?,
           ended_at = ?,
           duration_ms = COALESCE(duration_ms, ?),
           error_message = ?
       WHERE run_id = ?`,
      [
        result.status,
        endedAt,
        durationMs,
        result.errorMessage ? this.redact(result.errorMessage, 320) : null,
        runId,
      ],
    );

    this.pruneOldRuns();
    this.dirty = true;
    this.flush();
    this.emitUpdated();
  }

  recordOutcome(kind: TraceOutcomeKind, count = 1): void {
    const db = this.db;
    if (!db || count <= 0) return;
    db.run(`INSERT INTO trace_outcomes (id, kind, count, created_at) VALUES (?, ?, ?, ?)`, [
      randomUUID(),
      kind,
      Math.round(count),
      Date.now(),
    ]);
    this.dirty = true;
    this.flush();
    this.emitUpdated();
  }

  getSummary(): InsightsSummary {
    const db = this.requireDb();

    const aggRes = db.exec(`
      SELECT
        COUNT(*) AS total_runs,
        COALESCE(SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END), 0) AS success_runs,
        COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS error_runs,
        AVG(CASE WHEN ttft_ms IS NOT NULL THEN ttft_ms END) AS avg_ttft_ms,
        AVG(CASE WHEN duration_ms IS NOT NULL THEN duration_ms END) AS avg_duration_ms,
        COALESCE(SUM(input_tokens), 0) AS total_input_tokens,
        COALESCE(SUM(output_tokens), 0) AS total_output_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(cost_usd), 0) AS total_cost_usd,
        COALESCE(SUM(tool_count), 0) AS total_tool_calls,
        COALESCE(SUM(tool_error_count), 0) AS total_tool_errors
      FROM trace_runs
    `);
    const aggRow = aggRes[0]?.values[0] ?? [];
    const totalRuns = num(aggRow[0]);
    const successRuns = num(aggRow[1]);
    const errorRuns = num(aggRow[2]);
    const avgTtftRaw = nullableNum(aggRow[3]);
    const avgDurRaw = nullableNum(aggRow[4]);
    const totalInputTokens = num(aggRow[5]);
    const totalOutputTokens = num(aggRow[6]);
    const totalTokens = num(aggRow[7]);
    const totalCostUsd = num(aggRow[8]);
    const totalToolCalls = num(aggRow[9]);
    const totalToolErrors = num(aggRow[10]);

    const toolSuccessRate =
      totalToolCalls > 0
        ? Math.max(
            0,
            Math.min(
              100,
              Number((((totalToolCalls - totalToolErrors) / totalToolCalls) * 100).toFixed(1)),
            ),
          )
        : 100;

    const outcomeRes = db.exec(`
      SELECT kind, COALESCE(SUM(count), 0)
      FROM trace_outcomes
      GROUP BY kind
    `);
    const outcomeMap = new Map<string, number>();
    for (const row of outcomeRes[0]?.values ?? []) {
      outcomeMap.set(str(row[0]), num(row[1]));
    }
    const changesetAcceptedFiles = outcomeMap.get("changeset_accept") ?? 0;
    const changesetRejectedFiles = outcomeMap.get("changeset_reject") ?? 0;
    const csTotal = changesetAcceptedFiles + changesetRejectedFiles;
    const changesetAcceptanceRate =
      csTotal > 0 ? Number(((changesetAcceptedFiles / csTotal) * 100).toFixed(1)) : 100;
    const builderHealAttempts = outcomeMap.get("builder_heal_attempt") ?? 0;
    const builderHealSuccesses = outcomeMap.get("builder_heal_success") ?? 0;

    const runsStmt = db.prepare(`
      SELECT
        run_id, session_id, mode, provider, model_id, status, prompt_preview,
        started_at, ended_at, ttft_ms, duration_ms, input_tokens, output_tokens,
        cache_read_tokens, cache_write_tokens, total_tokens, cost_usd,
        tool_count, tool_error_count, error_message
      FROM trace_runs
      ORDER BY started_at DESC
      LIMIT ?
    `);
    runsStmt.bind([RECENT_RUNS_LIMIT]);
    const recentRuns: TraceRunRecord[] = [];
    while (runsStmt.step()) {
      const row = runsStmt.get();
      recentRuns.push({
        runId: str(row[0]),
        sessionId: str(row[1]),
        mode: str(row[2], "chat") as TraceRunRecord["mode"],
        provider: str(row[3]),
        modelId: str(row[4]),
        status: str(row[5], "running") as TraceRunRecord["status"],
        promptPreview: str(row[6]),
        startedAt: num(row[7]),
        endedAt: nullableNum(row[8]),
        ttftMs: nullableNum(row[9]),
        durationMs: nullableNum(row[10]),
        inputTokens: num(row[11]),
        outputTokens: num(row[12]),
        cacheReadTokens: num(row[13]),
        cacheWriteTokens: num(row[14]),
        totalTokens: num(row[15]),
        costUsd: num(row[16]),
        toolCount: num(row[17]),
        toolErrorCount: num(row[18]),
        errorMessage: nullableStr(row[19]),
      });
    }
    runsStmt.free();

    const recentSpans: TraceSpanRecord[] = [];
    if (recentRuns.length > 0) {
      const placeholders = recentRuns.map(() => "?").join(",");
      const spansStmt = db.prepare(`
        SELECT span_id, run_id, parent_span_id, kind, name, status, started_at, duration_ms, summary
        FROM trace_spans
        WHERE run_id IN (${placeholders})
        ORDER BY started_at ASC
      `);
      spansStmt.bind(recentRuns.map((r) => r.runId));
      while (spansStmt.step()) {
        const row = spansStmt.get();
        recentSpans.push({
          spanId: str(row[0]),
          runId: str(row[1]),
          parentSpanId: nullableStr(row[2]),
          kind: str(row[3], "tool_call") as TraceSpanRecord["kind"],
          name: str(row[4]),
          status: str(row[5], "ok") as TraceSpanRecord["status"],
          startedAt: num(row[6]),
          durationMs: nullableNum(row[7]),
          summary: str(row[8]),
        });
      }
      spansStmt.free();
    }

    return {
      totalRuns,
      successRuns,
      errorRuns,
      avgTtftMs: avgTtftRaw !== null ? Math.round(avgTtftRaw) : null,
      avgDurationMs: avgDurRaw !== null ? Math.round(avgDurRaw) : null,
      totalInputTokens,
      totalOutputTokens,
      totalTokens,
      totalCostUsd: Number(totalCostUsd.toFixed(6)),
      totalToolCalls,
      toolSuccessRate,
      changesetAcceptedFiles,
      changesetRejectedFiles,
      changesetAcceptanceRate,
      builderHealSuccesses,
      builderHealAttempts,
      recentRuns,
      recentSpans,
    };
  }

  clearAll(): InsightsSummary {
    const db = this.requireDb();
    db.run(`DELETE FROM trace_spans; DELETE FROM trace_runs; DELETE FROM trace_outcomes;`);
    this.runStartTimes.clear();
    this.runHasTtft.clear();
    this.spanMeta.clear();
    this.dirty = true;
    this.flush();
    const summary = this.getSummary();
    this.emitUpdated();
    return summary;
  }

  flush(): void {
    if (!this.db) return;
    if (!this.dirty && existsSync(this.dbPath)) return;
    mkdirSync(dirname(this.dbPath), { recursive: true });
    const bytes = this.db.export();
    writeFileSync(this.dbPath, Buffer.from(bytes));
    this.dirty = false;
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.db) {
      this.dirty = true;
      this.flush();
      this.db.close();
      this.db = null;
    }
  }
}
