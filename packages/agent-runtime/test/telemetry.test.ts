import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { redactTraceText, TelemetryStore } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Slice 4.1 trace redactor and WASM SQLite TelemetryStore", () => {
  it("strips API keys, bearer tokens, basic auth URLs, and runtime secrets before storage", () => {
    const raw =
      'Authorization: Bearer my-secret-bearer-token_123456 api_key="custom-vault-key-9876" https://alice:s3cr3tPass@api.example.com sk-proj-abcdefghijklmno SECRET_TOKEN_XYZ';
    const redacted = redactTraceText(raw, ["SECRET_TOKEN_XYZ"]);

    expect(redacted).not.toContain("my-secret-bearer-token_123456");
    expect(redacted).not.toContain("custom-vault-key-9876");
    expect(redacted).not.toContain("s3cr3tPass");
    expect(redacted).not.toContain("abcdefghijklmno");
    expect(redacted).not.toContain("SECRET_TOKEN_XYZ");
    expect(redacted).toContain("[REDACTED]");
  });

  it("persists runs, spans, usage tokens, outcomes, and aggregates cleanly across reopen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "picode-telemetry-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "telemetry", "traces.sqlite");

    const store = await TelemetryStore.create({
      dbPath,
      getExtraSecrets: () => ["SUPER_SECRET_KEY_123"],
    });

    const runId = store.startRun({
      sessionId: "sess-1",
      mode: "builder",
      provider: "openai",
      modelId: "gpt-4.1",
      promptText: "Fix bug using token SUPER_SECRET_KEY_123",
      startedAt: 1000,
    });
    store.recordFirstToken(runId, 1180);
    store.addUsage(runId, {
      inputTokens: 120,
      outputTokens: 80,
      totalTokens: 200,
      costUsd: 0.0025,
    });
    const spanId = store.startSpan({
      runId,
      kind: "tool_call",
      name: "write",
      summary: "Authorization: Bearer raw-token-secret-value",
      startedAt: 1200,
    });
    store.finishSpan(spanId, {
      status: "ok",
      durationMs: 35,
    });
    store.finishRun(runId, { status: "success", endedAt: 1600 });

    store.recordOutcome("changeset_accept", 3);
    store.recordOutcome("changeset_reject", 1);
    store.recordOutcome("builder_heal_attempt", 1);
    store.recordOutcome("builder_heal_success", 1);

    const summaryBeforeClose = store.getSummary();
    expect(summaryBeforeClose.totalRuns).toBe(1);
    expect(summaryBeforeClose.avgTtftMs).toBe(180);
    expect(summaryBeforeClose.avgDurationMs).toBe(600);
    expect(summaryBeforeClose.totalTokens).toBe(200);
    expect(summaryBeforeClose.toolSuccessRate).toBe(100);
    expect(summaryBeforeClose.changesetAcceptanceRate).toBe(75);
    expect(summaryBeforeClose.builderHealSuccesses).toBe(1);
    expect(summaryBeforeClose.recentRuns[0]?.promptPreview).not.toContain("SUPER_SECRET_KEY_123");
    expect(summaryBeforeClose.recentSpans[0]?.summary).not.toContain("raw-token-secret-value");

    store.dispose();

    const reopened = await TelemetryStore.create({ dbPath });
    const persisted = reopened.getSummary();
    expect(persisted.totalRuns).toBe(1);
    expect(persisted.totalTokens).toBe(200);
    expect(persisted.recentSpans).toHaveLength(1);
    expect(persisted.changesetAcceptedFiles).toBe(3);
    reopened.dispose();
  });
});
