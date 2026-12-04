import { describe, expect, it } from "vitest";
import { runBenchmarkSuite } from "./run-eval.js";

describe("Slice 4.3 Offline Node evaluation harness", () => {
  it("evaluates all 5 multi-file TypeScript tasks and proves Full Stack exceeds Baseline", async () => {
    const report = await runBenchmarkSuite({ silent: true });

    expect(report.tracks.baseline.totalTasks).toBe(5);
    expect(report.tracks.fullstack.totalTasks).toBe(5);
    expect(report.tracks.fullstack.passedTasks).toBe(5);
    expect(report.tracks.fullstack.passAt1).toBe(100);
    expect(report.tracks.fullstack.passAt1).toBeGreaterThan(report.tracks.baseline.passAt1);
    expect(report.tracks.fullstack.avgTokens).toBeGreaterThan(0);
  }, 45_000);
});
