import {
  type ChangeSetMutationResult,
  type ChangeSetSnapshot,
  isSameNormalizedPath,
} from "@picode/protocol";
import { create } from "zustand";
import { useWorkspaceStore } from "./workspace-store";

export const EMPTY_CHANGESET_SNAPSHOT: ChangeSetSnapshot = {
  checkpointId: null,
  workspaceRoot: null,
  label: "",
  createdAt: 0,
  files: [],
  pendingCount: 0,
};

interface ChangeSetState {
  snapshot: ChangeSetSnapshot;
  activeDiffRelPath: string | null;
  busy: boolean;
  errorMessage: string | null;

  hydrateChangeSet: () => Promise<void>;
  handleChangeSetUpdated: (snapshot: ChangeSetSnapshot) => void;
  openDiffReview: (relPath: string) => void;
  closeDiffReview: () => void;
  acceptFile: (relPath: string) => Promise<void>;
  rejectFile: (relPath: string) => Promise<void>;
  acceptAll: () => Promise<void>;
  rollbackAll: () => Promise<void>;
}

function getParentDir(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx === -1 ? "" : relPath.slice(0, idx);
}

async function syncWorkspaceAfterRevert(result: ChangeSetMutationResult): Promise<void> {
  const ws = useWorkspaceStore.getState();
  const dirsToRefresh = new Set<string>();

  for (const relPath of result.restoredPaths) {
    dirsToRefresh.add(getParentDir(relPath));
    const existingTabKey = ws.openTabs.find((p) => isSameNormalizedPath(p, relPath));
    if (existingTabKey) {
      await ws.openFile(existingTabKey, { forceReload: true });
    }
  }

  for (const relPath of result.deletedPaths) {
    dirsToRefresh.add(getParentDir(relPath));
    const existingTabKey = ws.openTabs.find((p) => isSameNormalizedPath(p, relPath));
    if (existingTabKey) {
      ws.closeTab(existingTabKey, { force: true });
    }
  }

  for (const dir of dirsToRefresh) {
    if (dir === "" || ws.expandedDirs[dir] || ws.entriesByDir[dir]) {
      await ws.refreshDir(dir);
    }
  }
}

export const useChangeSetStore = create<ChangeSetState>((set, get) => ({
  snapshot: EMPTY_CHANGESET_SNAPSHOT,
  activeDiffRelPath: null,
  busy: false,
  errorMessage: null,

  hydrateChangeSet: async () => {
    try {
      const snapshot = await window.picodeBridge.getChangeSetSnapshot();
      set({ snapshot, errorMessage: null });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  handleChangeSetUpdated: (snapshot) => {
    set((state) => {
      const activePath = state.activeDiffRelPath;
      const stillExists =
        activePath !== null &&
        snapshot.files.some((f) => isSameNormalizedPath(f.relPath, activePath));
      return {
        snapshot,
        activeDiffRelPath: stillExists ? activePath : null,
        errorMessage: null,
      };
    });
  },

  openDiffReview: (relPath) => set({ activeDiffRelPath: relPath }),
  closeDiffReview: () => set({ activeDiffRelPath: null }),

  acceptFile: async (relPath) => {
    set({ busy: true, errorMessage: null });
    try {
      const result = await window.picodeBridge.acceptFileChange({
        checkpointId: get().snapshot.checkpointId ?? undefined,
        relPath,
      });
      set((state) => ({
        snapshot: result.snapshot,
        activeDiffRelPath:
          state.activeDiffRelPath && isSameNormalizedPath(state.activeDiffRelPath, relPath)
            ? null
            : state.activeDiffRelPath,
        busy: false,
      }));
    } catch (err) {
      set({
        busy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  rejectFile: async (relPath) => {
    set({ busy: true, errorMessage: null });
    try {
      const result = await window.picodeBridge.rejectFileChange({
        checkpointId: get().snapshot.checkpointId ?? undefined,
        relPath,
      });
      await syncWorkspaceAfterRevert(result);
      set((state) => ({
        snapshot: result.snapshot,
        activeDiffRelPath:
          state.activeDiffRelPath && isSameNormalizedPath(state.activeDiffRelPath, relPath)
            ? null
            : state.activeDiffRelPath,
        busy: false,
      }));
    } catch (err) {
      set({
        busy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  acceptAll: async () => {
    set({ busy: true, errorMessage: null });
    try {
      const result = await window.picodeBridge.acceptAllChanges();
      set({
        snapshot: result.snapshot,
        activeDiffRelPath: null,
        busy: false,
      });
    } catch (err) {
      set({
        busy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  rollbackAll: async () => {
    set({ busy: true, errorMessage: null });
    try {
      const result = await window.picodeBridge.rollbackCheckpoint({
        checkpointId: get().snapshot.checkpointId ?? undefined,
      });
      await syncWorkspaceAfterRevert(result);
      set({
        snapshot: result.snapshot,
        activeDiffRelPath: null,
        busy: false,
      });
    } catch (err) {
      set({
        busy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },
}));
