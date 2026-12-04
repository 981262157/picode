import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
  type ChangeKind,
  type ChangeSetMutationResult,
  type ChangeSetSnapshot,
  type ChangeStatus,
  type FileChangeEntry,
  isSameNormalizedPath,
  normalizePathSlashes,
} from "@picode/protocol";

const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const MAX_CHECKPOINT_HISTORY = 20;

export interface CheckpointStoreOptions {
  workspaceRoot?: string | null;
  onChangeSetUpdated?: (snapshot: ChangeSetSnapshot) => void;
}

interface InternalFileChange {
  relPath: string;
  existedBefore: boolean;
  changeKind: ChangeKind;
  status: ChangeStatus;
  beforeContent: string | null;
  afterContent: string | null;
  updatedAt: number;
  recorded: boolean;
}

interface InternalCheckpoint {
  checkpointId: string;
  runKey: string;
  label: string;
  createdAt: number;
  files: InternalFileChange[];
}

function createEmptySnapshot(workspaceRoot: string | null): ChangeSetSnapshot {
  return {
    checkpointId: null,
    workspaceRoot,
    label: "",
    createdAt: 0,
    files: [],
    pendingCount: 0,
  };
}

function readSnapshotText(absPath: string): { exists: boolean; content: string | null } {
  if (!existsSync(absPath)) {
    return { exists: false, content: null };
  }
  const stat = statSync(absPath);
  if (!stat.isFile() || stat.size > MAX_SNAPSHOT_BYTES) {
    return { exists: true, content: null };
  }
  return { exists: true, content: readFileSync(absPath, "utf8") };
}

/**
 * Tracks pre-mutation file baselines per agent run inside Electron Main,
 * supporting per-file Diff review (Accept/Reject) and full checkpoint rollback.
 */
export class CheckpointStore {
  private workspaceRoot: string | null;
  private readonly onChangeSetUpdated?: (snapshot: ChangeSetSnapshot) => void;
  private readonly checkpoints: InternalCheckpoint[] = [];
  private activeCheckpointId: string | null = null;
  private currentRunKey = "";
  private currentRunLabel = "";
  private runSequence = 0;

  constructor(options: CheckpointStoreOptions = {}) {
    this.workspaceRoot = options.workspaceRoot ?? null;
    this.onChangeSetUpdated = options.onChangeSetUpdated;
  }

  getWorkspaceRoot(): string | null {
    return this.workspaceRoot;
  }

  setWorkspaceRoot(workspaceRoot: string | null): ChangeSetSnapshot {
    const same =
      (this.workspaceRoot === null && workspaceRoot === null) ||
      (this.workspaceRoot !== null &&
        workspaceRoot !== null &&
        isSameNormalizedPath(this.workspaceRoot, workspaceRoot));
    if (same) {
      return this.getSnapshot();
    }

    this.workspaceRoot = workspaceRoot;
    this.checkpoints.length = 0;
    this.activeCheckpointId = null;
    this.currentRunKey = "";
    this.currentRunLabel = "";
    return this.emitSnapshot();
  }

  beginRun(sessionId: string, label: string): void {
    this.runSequence += 1;
    this.currentRunKey = `${sessionId}:${this.runSequence}`;
    this.currentRunLabel = label.trim().slice(0, 120);
  }

  recordBeforeMutation(relPath: string): void {
    const resolved = this.resolveWorkspaceFile(relPath);
    if (!resolved) {
      return;
    }

    const checkpoint = this.ensureActiveCheckpointForRun();
    const existing = this.findEntry(checkpoint, resolved.relPath);
    if (existing?.recorded && existing.status !== "rejected") {
      return;
    }

    const baseline = readSnapshotText(resolved.absPath);
    if (existing) {
      existing.existedBefore = baseline.exists;
      existing.beforeContent = baseline.content;
      existing.status = "pending";
      existing.recorded = false;
      return;
    }

    checkpoint.files.push({
      relPath: resolved.relPath,
      existedBefore: baseline.exists,
      changeKind: baseline.exists ? "modified" : "created",
      status: "pending",
      beforeContent: baseline.content,
      afterContent: baseline.content,
      updatedAt: Date.now(),
      recorded: false,
    });
  }

  recordAfterMutation(relPath: string, isError: boolean): ChangeSetSnapshot {
    const resolved = this.resolveWorkspaceFile(relPath);
    const checkpoint = this.getTargetCheckpoint();
    if (!resolved || !checkpoint) {
      return this.getSnapshot();
    }

    const entryIdx = checkpoint.files.findIndex((item) =>
      isSameNormalizedPath(item.relPath, resolved.relPath),
    );
    if (entryIdx === -1) {
      return this.getSnapshot();
    }

    const entry = checkpoint.files[entryIdx];
    if (!entry) {
      return this.getSnapshot();
    }

    if (isError) {
      if (!entry.recorded) {
        checkpoint.files.splice(entryIdx, 1);
      }
      return this.getSnapshot();
    }

    const afterState = readSnapshotText(resolved.absPath);
    const changeKind: ChangeKind =
      !entry.existedBefore && afterState.exists
        ? "created"
        : entry.existedBefore && !afterState.exists
          ? "deleted"
          : "modified";

    if (
      !entry.recorded &&
      entry.existedBefore === afterState.exists &&
      entry.beforeContent === afterState.content
    ) {
      checkpoint.files.splice(entryIdx, 1);
      return this.getSnapshot();
    }

    entry.changeKind = changeKind;
    entry.afterContent = afterState.content;
    entry.status = "pending";
    entry.updatedAt = Date.now();
    entry.recorded = true;
    this.activeCheckpointId = checkpoint.checkpointId;

    return this.emitSnapshot();
  }

  acceptFile(relPath: string, checkpointId?: string): ChangeSetMutationResult {
    const checkpoint = this.getTargetCheckpoint(checkpointId);
    if (!checkpoint) {
      return { snapshot: this.getSnapshot(), restoredPaths: [], deletedPaths: [] };
    }

    const entry = this.findEntry(checkpoint, relPath);
    if (entry?.recorded) {
      entry.status = "accepted";
      entry.updatedAt = Date.now();
    }

    return {
      snapshot: this.emitSnapshot(checkpoint),
      restoredPaths: [],
      deletedPaths: [],
    };
  }

  acceptAll(checkpointId?: string): ChangeSetMutationResult {
    const checkpoint = this.getTargetCheckpoint(checkpointId);
    if (!checkpoint) {
      return { snapshot: this.getSnapshot(), restoredPaths: [], deletedPaths: [] };
    }

    const now = Date.now();
    for (const entry of checkpoint.files) {
      if (entry.recorded && entry.status === "pending") {
        entry.status = "accepted";
        entry.updatedAt = now;
      }
    }

    return {
      snapshot: this.emitSnapshot(checkpoint),
      restoredPaths: [],
      deletedPaths: [],
    };
  }

  rejectFile(relPath: string, checkpointId?: string): ChangeSetMutationResult {
    const checkpoint = this.getTargetCheckpoint(checkpointId);
    if (!checkpoint) {
      return { snapshot: this.getSnapshot(), restoredPaths: [], deletedPaths: [] };
    }

    const entry = this.findEntry(checkpoint, relPath);
    if (!entry?.recorded || entry.status === "rejected") {
      return { snapshot: this.getSnapshot(checkpoint), restoredPaths: [], deletedPaths: [] };
    }

    const { restoredPaths, deletedPaths } = this.revertSingleEntry(entry);
    return {
      snapshot: this.emitSnapshot(checkpoint),
      restoredPaths,
      deletedPaths,
    };
  }

  rollbackCheckpoint(checkpointId?: string): ChangeSetMutationResult {
    const checkpoint = this.getTargetCheckpoint(checkpointId);
    if (!checkpoint) {
      return { snapshot: this.getSnapshot(), restoredPaths: [], deletedPaths: [] };
    }

    const restoredPaths: string[] = [];
    const deletedPaths: string[] = [];

    for (let i = checkpoint.files.length - 1; i >= 0; i -= 1) {
      const entry = checkpoint.files[i];
      if (!entry?.recorded || entry.status === "rejected") {
        continue;
      }
      const res = this.revertSingleEntry(entry);
      restoredPaths.push(...res.restoredPaths);
      deletedPaths.push(...res.deletedPaths);
    }

    return {
      snapshot: this.emitSnapshot(checkpoint),
      restoredPaths,
      deletedPaths,
    };
  }

  getSnapshot(explicitCheckpoint?: InternalCheckpoint | null): ChangeSetSnapshot {
    const target = explicitCheckpoint ?? this.getTargetCheckpoint();
    if (!target) {
      return createEmptySnapshot(this.workspaceRoot);
    }

    const recordedFiles: FileChangeEntry[] = target.files
      .filter((item) => item.recorded)
      .map((item) => ({
        relPath: item.relPath,
        changeKind: item.changeKind,
        status: item.status,
        beforeContent: item.beforeContent,
        afterContent: item.afterContent,
        updatedAt: item.updatedAt,
      }));

    if (recordedFiles.length === 0) {
      return createEmptySnapshot(this.workspaceRoot);
    }

    const pendingCount = recordedFiles.filter((f) => f.status === "pending").length;
    return {
      checkpointId: target.checkpointId,
      workspaceRoot: this.workspaceRoot,
      label: target.label,
      createdAt: target.createdAt,
      files: recordedFiles,
      pendingCount,
    };
  }

  private revertSingleEntry(entry: InternalFileChange): {
    restoredPaths: string[];
    deletedPaths: string[];
  } {
    const resolved = this.resolveWorkspaceFile(entry.relPath);
    if (!resolved) {
      return { restoredPaths: [], deletedPaths: [] };
    }

    const restoredPaths: string[] = [];
    const deletedPaths: string[] = [];

    if (entry.existedBefore) {
      mkdirSync(dirname(resolved.absPath), { recursive: true });
      writeFileSync(resolved.absPath, entry.beforeContent ?? "", "utf8");
      restoredPaths.push(entry.relPath);
    } else if (existsSync(resolved.absPath)) {
      rmSync(resolved.absPath, { force: true });
      deletedPaths.push(entry.relPath);
    }

    entry.status = "rejected";
    entry.afterContent = entry.beforeContent;
    entry.updatedAt = Date.now();
    return { restoredPaths, deletedPaths };
  }

  private ensureActiveCheckpointForRun(): InternalCheckpoint {
    const runKey = this.currentRunKey || "default-run";
    const active = this.getTargetCheckpoint();
    if (active && active.runKey === runKey) {
      return active;
    }

    // Reuse an empty checkpoint from an earlier no-op run instead of growing stale empties.
    if (active?.files.every((f) => !f.recorded)) {
      active.runKey = runKey;
      active.label = this.currentRunLabel;
      active.createdAt = Date.now();
      active.files = [];
      return active;
    }

    const created: InternalCheckpoint = {
      checkpointId: randomUUID(),
      runKey,
      label: this.currentRunLabel,
      createdAt: Date.now(),
      files: [],
    };
    this.checkpoints.push(created);
    if (this.checkpoints.length > MAX_CHECKPOINT_HISTORY) {
      this.checkpoints.shift();
    }
    this.activeCheckpointId = created.checkpointId;
    return created;
  }

  private getTargetCheckpoint(checkpointId?: string): InternalCheckpoint | null {
    const targetId = checkpointId ?? this.activeCheckpointId;
    if (!targetId) {
      return null;
    }
    return this.checkpoints.find((cp) => cp.checkpointId === targetId) ?? null;
  }

  private findEntry(
    checkpoint: InternalCheckpoint,
    relPath: string,
  ): InternalFileChange | undefined {
    const normalized = normalizePathSlashes(relPath).replace(/^\/+/, "");
    return checkpoint.files.find((item) => isSameNormalizedPath(item.relPath, normalized));
  }

  private resolveWorkspaceFile(rawRelPath: string): { relPath: string; absPath: string } | null {
    if (!this.workspaceRoot) {
      return null;
    }
    const cleaned = normalizePathSlashes(rawRelPath).replace(/^\/+/, "");
    if (!cleaned || isAbsolute(rawRelPath)) {
      return null;
    }
    const resolvedRoot = resolve(this.workspaceRoot);
    const absPath = resolve(resolvedRoot, cleaned);
    const rel = normalizePathSlashes(relative(resolvedRoot, absPath));
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
      return null;
    }
    return { relPath: rel, absPath };
  }

  private emitSnapshot(checkpoint?: InternalCheckpoint | null): ChangeSetSnapshot {
    const snapshot = this.getSnapshot(checkpoint);
    this.onChangeSetUpdated?.(snapshot);
    return snapshot;
  }
}
