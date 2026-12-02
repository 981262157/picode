import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DiagnosticsSnapshot } from "@picode/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  DesktopDiagnosticsService,
  isDiagnosticsRelevantFile,
} from "../src/main/diagnostics-service.js";

const tempDirs: string[] = [];

function waitForSnapshot(
  snapshots: DiagnosticsSnapshot[],
  predicate: (snap: DiagnosticsSnapshot) => boolean,
  timeoutMs = 10_000,
): Promise<DiagnosticsSnapshot> {
  const existing = snapshots.find(predicate);
  if (existing) {
    return Promise.resolve(existing);
  }

  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const match = snapshots.find(predicate);
      if (match) {
        clearInterval(timer);
        resolve(match);
        return;
      }
      if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error("Timed out waiting for matching DiagnosticsSnapshot"));
      }
    }, 30);
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("DesktopDiagnosticsService (Slice 2.2)", () => {
  it("filters diagnostics-relevant source and config files accurately", () => {
    expect(isDiagnosticsRelevantFile("src/app.ts")).toBe(true);
    expect(isDiagnosticsRelevantFile("tsconfig.json")).toBe(true);
    expect(isDiagnosticsRelevantFile("eslint.config.mjs")).toBe(true);
    expect(isDiagnosticsRelevantFile("README.md")).toBe(false);
    expect(isDiagnosticsRelevantFile("node_modules/pkg/index.ts")).toBe(false);
    expect(isDiagnosticsRelevantFile(".git/index.ts")).toBe(false);
  });

  it("re-runs tsc on save, deduplicates immediate watch bounce, and clears markers once fixed", async () => {
    const workspaceRoot = mkdtempSync(join(tmpdir(), "picode-diag-service-"));
    tempDirs.push(workspaceRoot);
    mkdirSync(join(workspaceRoot, "src"), { recursive: true });

    writeFileSync(
      join(workspaceRoot, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: true,
          noEmit: true,
        },
        include: ["src/**/*.ts"],
      }),
    );

    const targetFile = join(workspaceRoot, "src", "app.ts");
    writeFileSync(targetFile, "export const count: number = 1;\n");

    const snapshots: DiagnosticsSnapshot[] = [];
    const service = new DesktopDiagnosticsService({
      saveDebounceMs: 25,
      watchDebounceMs: 40,
      onSnapshotUpdated: (snap) => snapshots.push(snap),
    });

    try {
      service.setWorkspaceRoot(workspaceRoot);
      const initial = await waitForSnapshot(
        snapshots,
        (s) => s.checkedAt > 0 && !s.running && s.sources.includes("tsc"),
      );
      expect(initial.summary.errors).toBe(0);

      snapshots.length = 0;
      writeFileSync(targetFile, 'export const count: number = "broken";\n');
      service.notifyFileSaved("src/app.ts");

      // Immediate chokidar change notification for the same self-write should be suppressed
      service.notifyWatchEvent({
        workspaceRoot,
        kind: "change",
        relPath: "src/app.ts",
        parentRelPath: "src",
      });

      const errored = await waitForSnapshot(snapshots, (s) => !s.running && s.summary.errors === 1);
      expect(errored.items[0]).toMatchObject({
        file: "src/app.ts",
        line: 1,
        column: 14,
        severity: "error",
        source: "tsc",
        code: "TS2322",
      });

      const completedChecksCount = snapshots.filter((s) => !s.running).length;
      expect(completedChecksCount).toBe(1);

      snapshots.length = 0;
      writeFileSync(targetFile, "export const count: number = 2;\n");
      service.notifyFileSaved("src/app.ts");

      const cleared = await waitForSnapshot(
        snapshots,
        (s) => !s.running && s.summary.errors === 0 && s.items.length === 0,
      );
      expect(cleared.summary.total).toBe(0);
    } finally {
      service.dispose();
    }
  });
});
