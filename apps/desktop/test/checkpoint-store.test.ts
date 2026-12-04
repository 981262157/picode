import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CheckpointStore } from "../src/main/checkpoint-store.js";

const tempDirs: string[] = [];

function makeTempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "picode-checkpoint-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "src"), { recursive: true });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  }
});

describe("CheckpointStore (Slice 2.4)", () => {
  it("preserves original pre-task baseline across repeated edits, supports accept/reject, and rolls back created & modified files", () => {
    const ws = makeTempWorkspace();
    const existingPath = join(ws, "src", "existing.ts");
    const createdPath = join(ws, "src", "created.ts");
    writeFileSync(existingPath, "export const v = 1;\n", "utf8");

    const store = new CheckpointStore({ workspaceRoot: ws });
    store.beginRun("sess-1", "Modify existing and create new file");

    // Edit existing.ts twice in the same run -> beforeContent must remain v = 1
    store.recordBeforeMutation("src/existing.ts");
    writeFileSync(existingPath, "export const v = 2;\n", "utf8");
    store.recordAfterMutation("src/existing.ts", false);

    store.recordBeforeMutation("src/existing.ts");
    writeFileSync(existingPath, "export const v = 3;\n", "utf8");
    store.recordAfterMutation("src/existing.ts", false);

    // Create a brand new file
    store.recordBeforeMutation("src/created.ts");
    writeFileSync(createdPath, "export const created = true;\n", "utf8");
    const snap = store.recordAfterMutation("src/created.ts", false);

    expect(snap.pendingCount).toBe(2);
    expect(snap.files).toHaveLength(2);
    expect(snap.files[0]).toMatchObject({
      relPath: "src/existing.ts",
      changeKind: "modified",
      status: "pending",
      beforeContent: "export const v = 1;\n",
      afterContent: "export const v = 3;\n",
    });
    expect(snap.files[1]).toMatchObject({
      relPath: "src/created.ts",
      changeKind: "created",
      status: "pending",
      beforeContent: null,
      afterContent: "export const created = true;\n",
    });

    // Accept one file, then rollback entire checkpoint -> restores all non-rejected files
    const acceptRes = store.acceptFile("src/existing.ts");
    expect(acceptRes.snapshot.pendingCount).toBe(1);

    const rollbackRes = store.rollbackCheckpoint();
    expect(rollbackRes.restoredPaths).toEqual(["src/existing.ts"]);
    expect(rollbackRes.deletedPaths).toEqual(["src/created.ts"]);
    expect(readFileSync(existingPath, "utf8")).toBe("export const v = 1;\n");
    expect(existsSync(createdPath)).toBe(false);
    expect(rollbackRes.snapshot.pendingCount).toBe(0);
    expect(rollbackRes.snapshot.files.every((f) => f.status === "rejected")).toBe(true);
  });

  it("rejects a single newly created file without reverting other files", () => {
    const ws = makeTempWorkspace();
    const aPath = join(ws, "src", "a.ts");
    const bPath = join(ws, "src", "b.ts");
    writeFileSync(aPath, "export const a = 1;\n", "utf8");

    const store = new CheckpointStore({ workspaceRoot: ws });
    store.beginRun("sess-2", "Two files");

    store.recordBeforeMutation("src/a.ts");
    writeFileSync(aPath, "export const a = 2;\n", "utf8");
    store.recordAfterMutation("src/a.ts", false);

    store.recordBeforeMutation("src/b.ts");
    writeFileSync(bPath, "export const b = 9;\n", "utf8");
    store.recordAfterMutation("src/b.ts", false);

    const rejectB = store.rejectFile("src/b.ts");
    expect(rejectB.deletedPaths).toEqual(["src/b.ts"]);
    expect(existsSync(bPath)).toBe(false);
    expect(readFileSync(aPath, "utf8")).toBe("export const a = 2;\n");
    expect(rejectB.snapshot.pendingCount).toBe(1);
  });
});
