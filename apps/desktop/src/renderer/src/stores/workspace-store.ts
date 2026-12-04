import {
  type FsEntry,
  type FsEntryKind,
  type FsWatchEvent,
  isSameNormalizedPath,
  normalizePathSlashes,
  type WorkspaceInfo,
} from "@picode/protocol";
import { create } from "zustand";

export interface EditorRevealTarget {
  relPath: string;
  line: number;
  column: number;
  nonce: number;
}

export interface EditorTabState {
  relPath: string;
  savedContent: string;
  draftContent: string;
  size: number;
  isBinary: boolean;
  tooLarge: boolean;
  isDirty: boolean;
  isSaving: boolean;
  deletedExternally?: boolean;
}

interface WorkspaceState {
  workspace: WorkspaceInfo | null;
  entriesByDir: Record<string, FsEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  openTabs: string[];
  tabsByPath: Record<string, EditorTabState>;
  activeTabPath: string | null;
  cursorPos: { line: number; column: number };
  activeSelectionText: string | null;
  activeSelectionRange: { relPath: string; startLine: number; endLine: number } | null;
  pendingReveal: EditorRevealTarget | null;
  explorerVisible: boolean;
  bottomPanelVisible: boolean;
  bottomPanelTab: "terminal" | "problems" | "insights";
  bottomPanelHeight: number;
  errorMessage: string | null;

  hydrateCurrentWorkspace: () => Promise<void>;
  openWorkspaceDialog: () => Promise<void>;
  setWorkspaceRoot: (rootPath: string) => Promise<void>;
  refreshDir: (relPath: string) => Promise<void>;
  toggleDir: (relPath: string) => Promise<void>;
  openFile: (relPath: string, options?: { forceReload?: boolean }) => Promise<void>;
  revealLocation: (relPath: string, line: number, column: number) => Promise<void>;
  clearPendingReveal: () => void;
  setActiveTab: (relPath: string) => void;
  closeTab: (relPath: string, options?: { force?: boolean }) => boolean;
  updateTabDraft: (relPath: string, content: string) => void;
  setCursorPos: (line: number, column: number) => void;
  setActiveSelection: (
    text: string | null,
    range?: { relPath: string; startLine: number; endLine: number } | null,
  ) => void;
  toggleExplorer: () => void;
  toggleBottomPanel: () => void;
  setBottomPanelTab: (tab: "terminal" | "problems" | "insights") => void;
  setBottomPanelHeight: (height: number) => void;
  saveTab: (relPath?: string) => Promise<void>;
  saveAllTabs: () => Promise<void>;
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

function isSameOrDescendant(targetPath: string, basePath: string): boolean {
  return targetPath === basePath || targetPath.startsWith(`${basePath}/`);
}

function replacePrefix(targetPath: string, oldPrefix: string, newPrefix: string): string {
  if (targetPath === oldPrefix) return newPrefix;
  if (targetPath.startsWith(`${oldPrefix}/`)) {
    return `${newPrefix}${targetPath.slice(oldPrefix.length)}`;
  }
  return targetPath;
}

function pickNextActiveTab(
  openTabs: string[],
  closedIdx: number,
  currentActive: string | null,
  closedPath: string,
): string | null {
  if (currentActive !== closedPath) return currentActive;
  const remaining = openTabs.filter((p) => p !== closedPath);
  if (remaining.length === 0) return null;
  const nextIdx = Math.min(closedIdx, remaining.length - 1);
  return remaining[nextIdx] ?? null;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  workspace: null,
  entriesByDir: {},
  expandedDirs: {},
  loadingDirs: {},
  openTabs: [],
  tabsByPath: {},
  activeTabPath: null,
  cursorPos: { line: 1, column: 1 },
  pendingReveal: null,
  activeSelectionText: null,
  activeSelectionRange: null,
  explorerVisible: true,
  bottomPanelVisible: true,
  bottomPanelTab: "terminal",
  bottomPanelHeight: 220,
  errorMessage: null,

  clearError: () => set({ errorMessage: null }),
  clearPendingReveal: () => set({ pendingReveal: null }),
  setCursorPos: (line: number, column: number) => set({ cursorPos: { line, column } }),
  setActiveSelection: (text, range = null) =>
    set({ activeSelectionText: text, activeSelectionRange: range }),
  toggleExplorer: () => set((state) => ({ explorerVisible: !state.explorerVisible })),
  toggleBottomPanel: () => set((state) => ({ bottomPanelVisible: !state.bottomPanelVisible })),
  setBottomPanelTab: (tab) => set({ bottomPanelTab: tab, bottomPanelVisible: true }),
  setBottomPanelHeight: (height) =>
    set({ bottomPanelHeight: Math.max(120, Math.min(520, Math.round(height))) }),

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
        openTabs: [],
        tabsByPath: {},
        activeTabPath: null,
        pendingReveal: null,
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
        openTabs: [],
        tabsByPath: {},
        activeTabPath: null,
        pendingReveal: null,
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

  openFile: async (relPath: string, options = {}) => {
    const existing = get().tabsByPath[relPath];
    if (existing && !options.forceReload) {
      set({ activeTabPath: relPath, errorMessage: null });
      return;
    }

    set({ errorMessage: null });
    try {
      const file = await window.picodeBridge.readFile({ relPath });
      set((state) => {
        const currentExisting = state.tabsByPath[file.relPath];
        const nextOpenTabs = state.openTabs.includes(file.relPath)
          ? state.openTabs
          : [...state.openTabs, file.relPath];
        const nextTab: EditorTabState = {
          relPath: file.relPath,
          savedContent: file.content,
          draftContent: currentExisting?.isDirty ? currentExisting.draftContent : file.content,
          size: file.size,
          isBinary: file.isBinary,
          tooLarge: file.tooLarge,
          isDirty: currentExisting?.isDirty ? currentExisting.draftContent !== file.content : false,
          isSaving: false,
          deletedExternally: false,
        };
        return {
          openTabs: nextOpenTabs,
          tabsByPath: { ...state.tabsByPath, [file.relPath]: nextTab },
          activeTabPath: options.forceReload ? state.activeTabPath : file.relPath,
        };
      });
    } catch (err) {
      set({ errorMessage: toErrorMessage(err) });
    }
  },

  setActiveTab: (relPath: string) => {
    if (!get().tabsByPath[relPath]) return;
    set({ activeTabPath: relPath });
  },

  revealLocation: async (relPath: string, line: number, column: number) => {
    const normalizedPath = normalizePathSlashes(relPath).replace(/^\/+/, "");
    const existingTabKey = get().openTabs.find((p) => isSameNormalizedPath(p, normalizedPath));
    const targetPath = existingTabKey ?? normalizedPath;

    await get().openFile(targetPath);

    const openedTabKey =
      get().openTabs.find((p) => isSameNormalizedPath(p, targetPath)) ?? get().activeTabPath;
    if (!openedTabKey) {
      return;
    }

    set({
      activeTabPath: openedTabKey,
      pendingReveal: {
        relPath: openedTabKey,
        line: Math.max(1, line),
        column: Math.max(1, column),
        nonce: Date.now() + Math.random(),
      },
    });
  },

  closeTab: (relPath: string, options = {}) => {
    const state = get();
    const tab = state.tabsByPath[relPath];
    if (!tab) return true;
    if (tab.isDirty && !options.force) {
      return false;
    }

    const idx = state.openTabs.indexOf(relPath);
    const nextTabs = state.openTabs.filter((p) => p !== relPath);
    const nextTabsByPath = { ...state.tabsByPath };
    delete nextTabsByPath[relPath];

    set({
      openTabs: nextTabs,
      tabsByPath: nextTabsByPath,
      activeTabPath: pickNextActiveTab(state.openTabs, idx, state.activeTabPath, relPath),
    });
    return true;
  },

  updateTabDraft: (relPath: string, content: string) => {
    set((state) => {
      const tab = state.tabsByPath[relPath];
      if (!tab) return state;
      return {
        tabsByPath: {
          ...state.tabsByPath,
          [relPath]: {
            ...tab,
            draftContent: content,
            isDirty: content !== tab.savedContent,
          },
        },
      };
    });
  },

  saveTab: async (targetPath?: string) => {
    const state = get();
    const relPath = targetPath ?? state.activeTabPath;
    if (!relPath) return;

    const tab = state.tabsByPath[relPath];
    if (!tab || (!tab.isDirty && !tab.deletedExternally) || tab.isBinary || tab.tooLarge) return;

    set((s) => {
      const current = s.tabsByPath[relPath];
      if (!current) return s;
      return {
        errorMessage: null,
        tabsByPath: {
          ...s.tabsByPath,
          [relPath]: { ...current, isSaving: true },
        },
      };
    });

    try {
      const contentToSave = get().tabsByPath[relPath]?.draftContent ?? tab.draftContent;
      const res = await window.picodeBridge.writeFile({
        relPath,
        content: contentToSave,
      });
      set((s) => {
        const current = s.tabsByPath[relPath];
        if (!current) return s;
        return {
          tabsByPath: {
            ...s.tabsByPath,
            [relPath]: {
              ...current,
              savedContent: contentToSave,
              size: res.size,
              isDirty: current.draftContent !== contentToSave,
              isSaving: false,
              deletedExternally: false,
            },
          },
        };
      });
    } catch (err) {
      set((s) => {
        const current = s.tabsByPath[relPath];
        const nextTabsByPath = current
          ? { ...s.tabsByPath, [relPath]: { ...current, isSaving: false } }
          : s.tabsByPath;
        return {
          errorMessage: toErrorMessage(err),
          tabsByPath: nextTabsByPath,
        };
      });
    }
  },

  saveAllTabs: async () => {
    const { openTabs, tabsByPath, saveTab } = get();
    for (const relPath of openTabs) {
      const tab = tabsByPath[relPath];
      if (tab?.isDirty && !tab.isBinary && !tab.tooLarge) {
        await saveTab(relPath);
      }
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
      set((state) => {
        const nextOpenTabs = state.openTabs.map((p) => replacePrefix(p, fromRelPath, toRelPath));
        const nextTabsByPath: Record<string, EditorTabState> = {};
        for (const [key, tab] of Object.entries(state.tabsByPath)) {
          const nextPath = replacePrefix(key, fromRelPath, toRelPath);
          nextTabsByPath[nextPath] = nextPath === key ? tab : { ...tab, relPath: nextPath };
        }
        const nextActive = state.activeTabPath
          ? replacePrefix(state.activeTabPath, fromRelPath, toRelPath)
          : null;
        return {
          openTabs: nextOpenTabs,
          tabsByPath: nextTabsByPath,
          activeTabPath: nextActive,
        };
      });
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
      set((state) => {
        const nextTabs = state.openTabs.filter((p) => !isSameOrDescendant(p, relPath));
        const nextTabsByPath: Record<string, EditorTabState> = {};
        for (const [key, tab] of Object.entries(state.tabsByPath)) {
          if (!isSameOrDescendant(key, relPath)) {
            nextTabsByPath[key] = tab;
          }
        }
        let nextActive = state.activeTabPath;
        if (nextActive && isSameOrDescendant(nextActive, relPath)) {
          nextActive = nextTabs[0] ?? null;
        }
        return {
          openTabs: nextTabs,
          tabsByPath: nextTabsByPath,
          activeTabPath: nextActive,
        };
      });
      await get().refreshDir(parentRelPath);
    } catch (err) {
      set({ errorMessage: toErrorMessage(err) });
    }
  },

  handleWatchEvent: (event: FsWatchEvent) => {
    const state = get();
    if (!state.workspace || state.workspace.rootPath !== event.workspaceRoot) return;

    const watchedTab = state.tabsByPath[event.relPath];
    if (watchedTab) {
      if (event.kind === "change" && !watchedTab.isDirty) {
        void get().openFile(event.relPath, { forceReload: true });
      } else if (event.kind === "unlink") {
        if (!watchedTab.isDirty) {
          get().closeTab(event.relPath, { force: true });
        } else {
          set((s) => {
            const current = s.tabsByPath[event.relPath];
            if (!current) return s;
            return {
              tabsByPath: {
                ...s.tabsByPath,
                [event.relPath]: { ...current, deletedExternally: true },
              },
            };
          });
        }
      }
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
