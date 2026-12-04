import {
  buildPreviewErrorPrompt,
  type PreviewBounds,
  type PreviewStateSnapshot,
} from "@picode/protocol";
import { create } from "zustand";
import { useChatStore } from "./chat-store";

const INITIAL_PREVIEW_SNAPSHOT: PreviewStateSnapshot = {
  open: false,
  url: "http://localhost:5173",
  loading: false,
  title: "",
  loadError: null,
  logs: [],
  errorCount: 0,
};

interface PreviewStoreState {
  snapshot: PreviewStateSnapshot;
  logsExpanded: boolean;
  urlError: string | null;

  hydrate: () => Promise<void>;
  handleStateUpdated: (snapshot: PreviewStateSnapshot) => void;
  toggleOpen: () => Promise<void>;
  openUrl: (url?: string) => Promise<void>;
  reload: () => Promise<void>;
  close: () => Promise<void>;
  setBounds: (bounds: PreviewBounds) => Promise<void>;
  clearLogs: () => Promise<void>;
  toggleLogsExpanded: () => void;
  setLogsExpanded: (expanded: boolean) => void;
  clearUrlError: () => void;
  sendErrorsToAgent: () => Promise<void>;
}

export const usePreviewStore = create<PreviewStoreState>((set, get) => ({
  snapshot: INITIAL_PREVIEW_SNAPSHOT,
  logsExpanded: false,
  urlError: null,

  hydrate: async () => {
    try {
      const snapshot = await window.picodeBridge.getPreviewState();
      set({ snapshot });
    } catch {
      // keep default state when running outside desktop bridge (e.g. unit test)
    }
  },

  handleStateUpdated: (snapshot) => {
    set((state) => ({
      snapshot,
      logsExpanded: snapshot.errorCount > 0 ? true : state.logsExpanded,
    }));
  },

  toggleOpen: async () => {
    const current = get().snapshot;
    if (current.open) {
      await get().close();
      return;
    }
    set({ urlError: null });
    const snapshot = await window.picodeBridge.openPreview();
    set({ snapshot });
  },

  openUrl: async (url) => {
    const targetUrl = (url ?? get().snapshot.url).trim() || "http://localhost:5173";
    set({ urlError: null });
    try {
      const snapshot = await window.picodeBridge.navigatePreview({ url: targetUrl });
      set({ snapshot });
    } catch (error) {
      set({
        urlError: error instanceof Error ? error.message : String(error),
      });
    }
  },

  reload: async () => {
    set({ urlError: null });
    try {
      const snapshot = await window.picodeBridge.reloadPreview();
      set({ snapshot });
    } catch (error) {
      set({
        urlError: error instanceof Error ? error.message : String(error),
      });
    }
  },

  close: async () => {
    set({ urlError: null });
    const snapshot = await window.picodeBridge.closePreview();
    set({ snapshot });
  },

  setBounds: async (bounds) => {
    await window.picodeBridge.setPreviewBounds(bounds);
  },

  clearLogs: async () => {
    const snapshot = await window.picodeBridge.clearPreviewLogs();
    set({ snapshot, urlError: null });
  },

  toggleLogsExpanded: () => {
    set((state) => ({ logsExpanded: !state.logsExpanded }));
  },

  setLogsExpanded: (expanded) => {
    set({ logsExpanded: expanded });
  },

  clearUrlError: () => {
    set({ urlError: null });
  },

  sendErrorsToAgent: async () => {
    const snap = get().snapshot;
    if (snap.logs.length === 0 && !snap.loadError) return;
    const prompt = buildPreviewErrorPrompt(snap);
    const chat = useChatStore.getState();
    chat.setPanelVisible(true);
    await chat.sendPrompt(prompt);
  },
}));
