import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FsWatchEvent } from "@picode/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { resolveSafeWorkspacePath, WorkspaceFsService } from "../src/main/fs-service.js";

const tempDirs: string[] = [];
const services: WorkspaceFsService[] = [];

function makeTempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "picode-fs-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (services.length > 0) {
    const svc = services.pop();
    if (svc) await svc.dispose();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("WorkspaceFsService (Slice 1.1)", () => {
  it("blocks path traversal, absolute paths, and .git internals", () => {
    const root = makeTempWorkspace();

    expect(() => resolveSafeWorkspacePath(root, "", { allowRoot: false })).toThrow();
    expect(resolveSafeWorkspacePath(root, "", { allowRoot: true }).relPath).toBe("");
    expect(() => resolveSafeWorkspacePath(root, "../escape.txt")).toThrow();
    expect(() => resolveSafeWorkspacePath(root, "..\\escape.txt")).toThrow();
    expect(() => resolveSafeWorkspacePath(root, join(tmpdir(), "other.txt"))).toThrow();
    expect(() => resolveSafeWorkspacePath(root, ".git/config")).toThrow();
    expect(() => resolveSafeWorkspacePath(root, "src\0evil.ts")).toThrow();
  });

  it("lists directories sorted folders-first and supports create, read, write, rename, delete", async () => {
    const root = makeTempWorkspace();
    mkdirSync(join(root, ".git"), { recursive: true });
    mkdirSync(join(root, "node_modules"), { recursive: true });
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "README.md"), "# Hello\n", "utf8");
    writeFileSync(join(root, "src", "index.ts"), "export const x = 1;\n", "utf8");

    const svc = new WorkspaceFsService();
    services.push(svc);

    const ws = await svc.setWorkspaceRoot(root);
    expect(ws.name).toBeTruthy();

    const rootList = await svc.listDir("");
    expect(rootList.entries.map((e) => e.name)).toEqual(["node_modules", "src", "README.md"]);
    expect(rootList.entries.find((e) => e.name === "node_modules")?.ignored).toBe(true);
    expect(rootList.entries.some((e) => e.name === ".git")).toBe(false);

    await svc.createEntry({ relPath: "src/utils", kind: "directory" });
    await svc.createEntry({
      relPath: "src/utils/math.ts",
      kind: "file",
      content: "export const a = 2;\n",
    });

    const created = await svc.readFile("src/utils/math.ts");
    expect(created.content).toBe("export const a = 2;\n");
    expect(created.isBinary).toBe(false);

    await svc.writeFile("src/utils/math.ts", "export const a = 42;\n");
    expect((await svc.readFile("src/utils/math.ts")).content).toBe("export const a = 42;\n");

    await svc.renameEntry({ fromRelPath: "src/utils/math.ts", toRelPath: "src/utils/calc.ts" });
    const utilsList = await svc.listDir("src/utils");
    expect(utilsList.entries.map((e) => e.name)).toEqual(["calc.ts"]);

    await svc.deleteEntry({ relPath: "src/utils/calc.ts" });
    expect((await svc.listDir("src/utils")).entries).toEqual([]);
  });

  it("detects binary files safely without crashing UTF-8 reader", async () => {
    const root = makeTempWorkspace();
    writeFileSync(join(root, "icon.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

    const svc = new WorkspaceFsService();
    services.push(svc);
    await svc.setWorkspaceRoot(root);

    const res = await svc.readFile("icon.bin");
    expect(res.isBinary).toBe(true);
    expect(res.content).toBe("");
  });

  it("emits Chokidar watch events when external files are added or modified", async () => {
    const root = makeTempWorkspace();
    const events: FsWatchEvent[] = [];

    const svc = new WorkspaceFsService({
      onWatchEvent: (ev) => events.push(ev),
    });
    services.push(svc);

    await svc.setWorkspaceRoot(root);
    await svc.waitForWatcherReady();

    writeFileSync(join(root, "external.ts"), "export const ext = true;\n", "utf8");

    await new Promise<void>((resolveWait, rejectWait) => {
      const deadline = Date.now() + 4000;
      const poll = setInterval(() => {
        const hit = events.find((e) => e.relPath === "external.ts" && e.kind === "add");
        if (hit) {
          clearInterval(poll);
          resolveWait();
        } else if (Date.now() > deadline) {
          clearInterval(poll);
          rejectWait(
            new Error(`Timed out waiting for Chokidar event; got: ${JSON.stringify(events)}`),
          );
        }
      }, 50);
    });

    expect(events.some((e) => e.relPath === "external.ts" && e.parentRelPath === "")).toBe(true);
  });
});
