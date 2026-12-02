import { existsSync, realpathSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  type CreateEntryRequest,
  type DeleteEntryRequest,
  type FsEntry,
  type FsWatchEvent,
  type FsWatchEventKind,
  type ListDirResponse,
  normalizePathSlashes,
  type ReadFileResponse,
  type RenameEntryRequest,
  type WorkspaceInfo,
  type WriteFileResponse,
} from "@picode/protocol";
import { type FSWatcher, watch } from "chokidar";

const MAX_READABLE_BYTES = 2 * 1024 * 1024;
const TREE_HIDDEN_NAMES = new Set([".git"]);
const TREE_IGNORED_NAMES = new Set(["node_modules", "dist", "out", "build", ".next"]);
const WATCH_IGNORED_SEGMENTS = new Set([".git", "node_modules"]);

function isSameOrInside(rootReal: string, targetPath: string): boolean {
  const normRoot = normalizePathSlashes(rootReal);
  const normTarget = normalizePathSlashes(targetPath);
  const rel = relative(
    process.platform === "win32" ? normRoot.toLowerCase() : normRoot,
    process.platform === "win32" ? normTarget.toLowerCase() : normTarget,
  );
  return rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\") && !isAbsolute(rel);
}

/** Find the closest existing ancestor path to verify symlinks do not escape the workspace. */
function resolveRealAncestor(targetPath: string): string {
  let current = targetPath;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return existsSync(current) ? realpathSync(current) : current;
}

/**
 * Resolve a workspace-relative path safely inside `workspaceRoot`, blocking
 * absolute paths, `..` traversal, `.git` internals, and symlink escapes.
 */
export function resolveSafeWorkspacePath(
  workspaceRoot: string,
  rawRelPath: string,
  options: { allowRoot?: boolean; rootIsCanonical?: boolean } = {},
): { absPath: string; relPath: string } {
  if (rawRelPath.includes("\0")) {
    throw new Error("Invalid path: null byte is not allowed");
  }

  const trimmed = normalizePathSlashes(rawRelPath).replace(/^\/+|\/+$/g, "");
  if (trimmed === "") {
    if (!options.allowRoot) {
      throw new Error("Path cannot be empty for this operation");
    }
    return { absPath: workspaceRoot, relPath: "" };
  }

  if (isAbsolute(rawRelPath) || /^[a-zA-Z]:/.test(rawRelPath)) {
    throw new Error(`Absolute paths are not allowed: ${rawRelPath}`);
  }

  const segments = trimmed.split("/").filter(Boolean);
  if (segments.some((seg) => seg === "." || seg === "..")) {
    throw new Error(`Path traversal is not allowed: ${rawRelPath}`);
  }
  if (segments[0] === ".git") {
    throw new Error(`Access to .git directory is blocked: ${rawRelPath}`);
  }

  const absPath = resolve(workspaceRoot, ...segments);
  const rootReal = options.rootIsCanonical
    ? workspaceRoot
    : existsSync(workspaceRoot)
      ? realpathSync(workspaceRoot)
      : workspaceRoot;
  if (!isSameOrInside(rootReal, absPath)) {
    throw new Error(`Path escapes workspace root: ${rawRelPath}`);
  }

  const realAncestor = resolveRealAncestor(absPath);
  if (!isSameOrInside(rootReal, realAncestor)) {
    throw new Error(`Symlink escapes workspace root: ${rawRelPath}`);
  }

  return { absPath, relPath: segments.join("/") };
}

function shouldIgnoreWatchPath(fsPath: string): boolean {
  const segments = normalizePathSlashes(fsPath).split("/").filter(Boolean);
  return segments.some((seg) => WATCH_IGNORED_SEGMENTS.has(seg));
}

function sortEntries(entries: FsEntry[]): FsEntry[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === "directory" ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

function toParentRelPath(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx === -1 ? "" : relPath.slice(0, idx);
}

export class WorkspaceFsService {
  private currentWorkspace: WorkspaceInfo | null = null;
  private watcher: FSWatcher | null = null;
  private readyPromise: Promise<void> | null = null;
  private readonly onWatchEvent?: (event: FsWatchEvent) => void;

  constructor(options: { onWatchEvent?: (event: FsWatchEvent) => void } = {}) {
    this.onWatchEvent = options.onWatchEvent;
  }

  getCurrentWorkspace(): WorkspaceInfo | null {
    return this.currentWorkspace;
  }

  /** Wait until the active Chokidar watcher finishes initial scan (mainly for tests). */
  async waitForWatcherReady(): Promise<void> {
    if (this.readyPromise) {
      await this.readyPromise;
    }
  }

  async setWorkspaceRoot(dirPath: string): Promise<WorkspaceInfo> {
    const info = await stat(dirPath).catch(() => null);
    if (!info?.isDirectory()) {
      throw new Error(`Workspace path is not an existing directory: ${dirPath}`);
    }

    const canonicalRoot = normalizePathSlashes(realpathSync(dirPath));
    const workspace: WorkspaceInfo = {
      rootPath: canonicalRoot,
      name: basename(canonicalRoot) || canonicalRoot,
    };

    await this.stopWatcher();
    this.currentWorkspace = workspace;
    this.startWatcher(canonicalRoot);

    return workspace;
  }

  async listDir(relPath: string): Promise<ListDirResponse> {
    const root = this.requireWorkspaceRoot();
    const target = resolveSafeWorkspacePath(root, relPath, {
      allowRoot: true,
      rootIsCanonical: true,
    });
    const dirents = await readdir(target.absPath, { withFileTypes: true });

    const entries: FsEntry[] = [];
    for (const dirent of dirents) {
      if (TREE_HIDDEN_NAMES.has(dirent.name)) continue;

      let isDir = dirent.isDirectory();
      if (dirent.isSymbolicLink()) {
        try {
          const linkedStat = await stat(join(target.absPath, dirent.name));
          isDir = linkedStat.isDirectory();
        } catch {
          continue;
        }
      }

      const childRelPath = target.relPath ? `${target.relPath}/${dirent.name}` : dirent.name;
      entries.push({
        name: dirent.name,
        relPath: childRelPath,
        kind: isDir ? "directory" : "file",
        ignored: TREE_IGNORED_NAMES.has(dirent.name),
      });
    }

    return {
      relPath: target.relPath,
      entries: sortEntries(entries),
    };
  }

  async readFile(relPath: string): Promise<ReadFileResponse> {
    const root = this.requireWorkspaceRoot();
    const target = resolveSafeWorkspacePath(root, relPath, { rootIsCanonical: true });
    const fileStat = await stat(target.absPath);
    if (!fileStat.isFile()) {
      throw new Error(`Target is not a file: ${relPath}`);
    }

    if (fileStat.size > MAX_READABLE_BYTES) {
      return {
        relPath: target.relPath,
        content: "",
        size: fileStat.size,
        isBinary: false,
        tooLarge: true,
      };
    }

    const buffer = await readFile(target.absPath);
    const sample = buffer.subarray(0, 8192);
    if (sample.includes(0)) {
      return {
        relPath: target.relPath,
        content: "",
        size: buffer.length,
        isBinary: true,
        tooLarge: false,
      };
    }

    return {
      relPath: target.relPath,
      content: buffer.toString("utf8"),
      size: buffer.length,
      isBinary: false,
      tooLarge: false,
    };
  }

  async writeFile(relPath: string, content: string): Promise<WriteFileResponse> {
    const root = this.requireWorkspaceRoot();
    const target = resolveSafeWorkspacePath(root, relPath, { rootIsCanonical: true });
    await mkdir(dirname(target.absPath), { recursive: true });
    await writeFile(target.absPath, content, "utf8");
    const updatedStat = await stat(target.absPath);
    return {
      relPath: target.relPath,
      size: updatedStat.size,
    };
  }

  async createEntry(req: CreateEntryRequest): Promise<void> {
    const root = this.requireWorkspaceRoot();
    const target = resolveSafeWorkspacePath(root, req.relPath, { rootIsCanonical: true });
    if (existsSync(target.absPath)) {
      throw new Error(`Entry already exists: ${req.relPath}`);
    }

    if (req.kind === "directory") {
      await mkdir(target.absPath, { recursive: true });
      return;
    }

    await mkdir(dirname(target.absPath), { recursive: true });
    await writeFile(target.absPath, req.content ?? "", { encoding: "utf8", flag: "wx" });
  }

  async renameEntry(req: RenameEntryRequest): Promise<void> {
    const root = this.requireWorkspaceRoot();
    const source = resolveSafeWorkspacePath(root, req.fromRelPath, { rootIsCanonical: true });
    const dest = resolveSafeWorkspacePath(root, req.toRelPath, { rootIsCanonical: true });

    if (!existsSync(source.absPath)) {
      throw new Error(`Source entry does not exist: ${req.fromRelPath}`);
    }
    if (existsSync(dest.absPath)) {
      throw new Error(`Destination already exists: ${req.toRelPath}`);
    }

    await mkdir(dirname(dest.absPath), { recursive: true });
    await rename(source.absPath, dest.absPath);
  }

  async deleteEntry(req: DeleteEntryRequest): Promise<void> {
    const root = this.requireWorkspaceRoot();
    const target = resolveSafeWorkspacePath(root, req.relPath, { rootIsCanonical: true });
    if (!existsSync(target.absPath)) {
      throw new Error(`Entry does not exist: ${req.relPath}`);
    }
    await rm(target.absPath, { recursive: true, force: false });
  }

  async dispose(): Promise<void> {
    await this.stopWatcher();
    this.currentWorkspace = null;
  }

  private requireWorkspaceRoot(): string {
    if (!this.currentWorkspace) {
      throw new Error("No workspace is currently open");
    }
    return this.currentWorkspace.rootPath;
  }

  private startWatcher(rootPath: string): void {
    const watcher = watch(rootPath, {
      ignoreInitial: true,
      ignorePermissionErrors: true,
      followSymlinks: false,
      ignored: (val) => shouldIgnoreWatchPath(val),
    });

    this.readyPromise = new Promise<void>((resolveReady) => {
      watcher.once("ready", () => resolveReady());
    });

    const emitChange = (kind: FsWatchEventKind, changedPath: string) => {
      if (!this.onWatchEvent || !this.currentWorkspace) return;
      const rel = normalizePathSlashes(relative(rootPath, changedPath));
      if (!rel || rel.startsWith("..") || isAbsolute(rel)) return;
      this.onWatchEvent({
        workspaceRoot: this.currentWorkspace.rootPath,
        kind,
        relPath: rel,
        parentRelPath: toParentRelPath(rel),
      });
    };

    watcher.on("add", (p) => emitChange("add", p));
    watcher.on("change", (p) => emitChange("change", p));
    watcher.on("unlink", (p) => emitChange("unlink", p));
    watcher.on("addDir", (p) => emitChange("addDir", p));
    watcher.on("unlinkDir", (p) => emitChange("unlinkDir", p));
    watcher.on("error", (err) => {
      console.warn("[fs-watcher] error:", err);
    });

    this.watcher = watcher;
  }

  private async stopWatcher(): Promise<void> {
    this.readyPromise = null;
    if (this.watcher) {
      const active = this.watcher;
      this.watcher = null;
      await active.close();
    }
  }
}
