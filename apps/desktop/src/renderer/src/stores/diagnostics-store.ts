import type { DiagnosticSource, DiagnosticsSnapshot } from "@picode/protocol";
import { create } from "zustand";

export type DiagnosticsSeverityFilter = "all" | "error" | "warning" | "info";

export const EMPTY_DIAGNOSTICS_SNAPSHOT: DiagnosticsSnapshot = {
  workspaceRoot: null,
  checkedAt: 0,
  running: false,
  sources: [],
  summary: {
    errors: 0,
    warnings: 0,
    infos: 0,
    total: 0,
  },
  items: [],
  checkerErrors: [],
};

interface DiagnosticsState {
  snapshot: DiagnosticsSnapshot;
  severityFilter: DiagnosticsSeverityFilter;
  lastError: string | null;

  hydrateDiagnostics: () => Promise<void>;
  handleDiagnosticsUpdated: (snapshot: DiagnosticsSnapshot) => void;
  runChecks: (sources?: DiagnosticSource[]) => Promise<void>;
  setSeverityFilter: (filter: DiagnosticsSeverityFilter) => void;
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const useDiagnosticsStore = create<DiagnosticsState>((set) => ({
  snapshot: EMPTY_DIAGNOSTICS_SNAPSHOT,
  severityFilter: "all",
  lastError: null,

  hydrateDiagnostics: async () => {
    try {
      const snapshot = await window.picodeBridge.getDiagnosticsSnapshot();
      set({ snapshot, lastError: null });
    } catch (err) {
      set({ lastError: toErrorMessage(err) });
    }
  },

  handleDiagnosticsUpdated: (snapshot: DiagnosticsSnapshot) => {
    set({ snapshot, lastError: null });
  },

  runChecks: async (sources?: DiagnosticSource[]) => {
    set((state) => ({
      lastError: null,
      snapshot: { ...state.snapshot, running: true },
    }));
    try {
      const snapshot = await window.picodeBridge.runDiagnosticsCheck(sources ? { sources } : {});
      set({ snapshot, lastError: null });
    } catch (err) {
      set((state) => ({
        lastError: toErrorMessage(err),
        snapshot: { ...state.snapshot, running: false },
      }));
    }
  },

  setSeverityFilter: (severityFilter: DiagnosticsSeverityFilter) => {
    set({ severityFilter });
  },
}));
