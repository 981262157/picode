import type {
  FsEntry,
  FsEntryKind,
  FsWatchEvent,
  ReadFileResponse,
  WorkspaceInfo,
} from "@picode/protocol";
import { create } from "zustand";

interface WorkspaceState {
  workspace: WorkspaceInfo | null;
  entriesByDir: Record<string, FsEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  activeFile: ReadFileResponse | null;
  draftContent: string;
  isDirty: boolean;
  isSaving: boolean;
  errorMessage: string | null;

  hydrateCurrentWorkspace: () => Promise<void>;
  openWorkspaceDialog: () => Promise<void>;
  setWorkspaceRoot: (rootPath: string) => Promise<void>;
  refreshDir: (relPath: string) => Promise<void>;
  toggleDir: (relPath: string) => Promise<void>;
  openFile: (relPath: string) => Promise<void>;
  updateDraft: (content: string) => void;
  saveActiveFile: () => Promise<void>;
  createEntry: (parentRelPath: string, name: string, kind: FsEntryKind) => Promise<void>;
  renameEntry: (fromRelPath: string, newName: string) => Promise<void>;
  deleteEntry: (relPath: string) => Promise<void>;
  handleWatchEvent: (event: FsWatchEvent) => void;
  clearError: () => void;
}

const watchRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();

function getParentDir(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx === -1 ? "" : relPath.slice(0, idx);
}

function joinRelPath(parentRelPath: string, name: string): string {
  return parentRelPath ? `${parentRelPath}/${name}` : name;
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  workspace: null,
  entriesByDir: {},
  expandedDirs: {},
  loadingDirs: {},
  activeFile: null,
  draftContent: "",
  isDirty: false,
  isSaving: false,
  errorMessage: null,

  clearError: () => set({ errorMessage: null }),

  hydrateCurrentWorkspace: async () => {
    try {
      const ws = await window.picodeBridge.getCurrentWorkspace();
      if (!ws) return;
      set({ workspace: ws, entriesByDir: {}, expandedDirs: {} });
      await get().refreshDir("");
    } catch (err) {
      set({ errorMessage: toErrorMessage(err) });
    }
  },

  openWorkspaceDialog: async () => {
    set({ errorMessage: null });
    try {
      const res = await window.picodeBridge.openWorkspaceDialog();
      if (res.canceled || !res.workspace) return;
      set({
        workspace: res.workspace,
        entriesByDir: {},
        expandedDirs: {},
        activeFile: null,
        draftContent: "",
        isDirty: false,
      });
      await get().refreshDir("");
    } catch (err) {
      set({ errorMessage: toErrorMessage(err) });
    }
  },

  setWorkspaceRoot: async (rootPath: string) => {
    set({ errorMessage: null });
    try {
      const workspace = await window.picodeBridge.setWorkspaceRoot({ rootPath });
      set({
        workspace,
        entriesByDir: {},
        expandedDirs: {},
        activeFile: null,
        draftContent: "",
        isDirty: false,
      });
      await get().refreshDir("");
    } catch (err) {
      set({ errorMessage: toErrorMessage(err) });
    }
  },

  refreshDir: async (relPath: string) => {
    set((state) => ({
      loadingDirs: { ...state.loadingDirs, [relPath]: true },
    }));
    try {
      const res = await window.picodeBridge.listDir({ relPath });
      set((state) => {
        const nextLoading = { ...state.loadingDirs };
        delete nextLoading[relPath];
        return {
          entriesByDir: { ...state.entriesByDir, [relPath]: res.entries },
          loadingDirs: nextLoading,
        };
      });
    } catch (err) {
      set((state) => {
        const nextLoading = { ...state.loadingDirs };
        delete nextLoading[relPath];
        return {
          loadingDirs: nextLoading,
          errorMessage: toErrorMessage(err),
        };
      });
    }
  },

  toggleDir: async (relPath: string) => {
    const { expandedDirs, entriesByDir, refreshDir } = get();
    const isExpanded = Boolean(expandedDirs[relPath]);
    if (isExpanded) {
      set((state) => ({
        expandedDirs: { ...state.expandedDirs, [relPath]: false },
      }));
      return;
    }

    set((state) => ({
      expandedDirs: { ...state.expandedDirs, [relPath]: true },
    }));
    if (!entriesByDir[relPath]) {
      await refreshDir(relPath);
    }
  },

  openFile: async (relPath: string) => {
    set({ errorMessage: null });
    try {
      const file = await window.picodeBridge.readFile({ relPath });
      set({
        activeFile: file,
        draftContent: file.content,
        isDirty: false,
      });
    } catch (err) {
      set({ errorMessage: toErrorMessage(err) });
    }
  },

  updateDraft: (content: string) => {
    set((state) => ({
      draftContent: content,
      isDirty: state.activeFile ? content !== state.activeFile.content : false,
    }));
  },

  saveActiveFile: async () => {
    const { activeFile, draftContent, isDirty } = get();
    if (!activeFile || !isDirty || activeFile.isBinary || activeFile.tooLarge) return;

    set({ isSaving: true, errorMessage: null });
    try {
      const res = await window.picodeBridge.writeFile({
        relPath: activeFile.relPath,
        content: draftContent,
      });
      set({
        activeFile: { ...activeFile, content: draftContent, size: res.size },
        isDirty: false,
        isSaving: false,
      });
    } catch (err) {
      set({ isSaving: false, errorMessage: toErrorMessage(err) });
    }
  },

  createEntry: async (parentRelPath: string, name: string, kind: FsEntryKind) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const relPath = joinRelPath(parentRelPath, trimmed);
    set({ errorMessage: null });
    try {
      await window.picodeBridge.createEntry({ relPath, kind });
      if (parentRelPath) {
        set((state) => ({
          expandedDirs: { ...state.expandedDirs, [parentRelPath]: true },
        }));
      }
      await get().refreshDir(parentRelPath);
      if (kind === "file") {
        await get().openFile(relPath);
      }
    } catch (err) {
      set({ errorMessage: toErrorMessage(err) });
    }
  },

  renameEntry: async (fromRelPath: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const parentRelPath = getParentDir(fromRelPath);
    const toRelPath = joinRelPath(parentRelPath, trimmed);
    if (fromRelPath === toRelPath) return;

    set({ errorMessage: null });
    try {
      await window.picodeBridge.renameEntry({ fromRelPath, toRelPath });
      const active = get().activeFile;
      if (active && active.relPath === fromRelPath) {
        set({ activeFile: { ...active, relPath: toRelPath } });
      }
      await get().refreshDir(parentRelPath);
    } catch (err) {
      set({ errorMessage: toErrorMessage(err) });
    }
  },

  deleteEntry: async (relPath: string) => {
    const parentRelPath = getParentDir(relPath);
    set({ errorMessage: null });
    try {
      await window.picodeBridge.deleteEntry({ relPath });
      const active = get().activeFile;
      if (active && (active.relPath === relPath || active.relPath.startsWith(`${relPath}/`))) {
        set({ activeFile: null, draftContent: "", isDirty: false });
      }
      await get().refreshDir(parentRelPath);
    } catch (err) {
      set({ errorMessage: toErrorMessage(err) });
    }
  },

  handleWatchEvent: (event: FsWatchEvent) => {
    const state = get();
    if (!state.workspace || state.workspace.rootPath !== event.workspaceRoot) return;

    // Reload currently open file on external disk modification if there are no unsaved edits
    if (event.kind === "change" && state.activeFile?.relPath === event.relPath && !state.isDirty) {
      void get().openFile(event.relPath);
    } else if (
      event.kind === "unlink" &&
      state.activeFile?.relPath === event.relPath &&
      !state.isDirty
    ) {
      set({ activeFile: null, draftContent: "", isDirty: false });
    }

    if (event.kind === "change") return;

    const dirKey = event.parentRelPath;
    if (dirKey !== "" && !state.expandedDirs[dirKey] && !state.entriesByDir[dirKey]) {
      return;
    }

    const existingTimer = watchRefreshTimers.get(dirKey);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      watchRefreshTimers.delete(dirKey);
      void get().refreshDir(dirKey);
    }, 120);
    watchRefreshTimers.set(dirKey, timer);
  },
}));
