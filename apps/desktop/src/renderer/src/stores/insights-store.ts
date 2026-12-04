import type { InsightsSummary } from "@picode/protocol";
import { create } from "zustand";

const EMPTY_INSIGHTS: InsightsSummary = {
  totalRuns: 0,
  successRuns: 0,
  errorRuns: 0,
  avgTtftMs: null,
  avgDurationMs: null,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalTokens: 0,
  totalCostUsd: 0,
  totalToolCalls: 0,
  toolSuccessRate: 100,
  changesetAcceptedFiles: 0,
  changesetRejectedFiles: 0,
  changesetAcceptanceRate: 100,
  builderHealSuccesses: 0,
  builderHealAttempts: 0,
  recentRuns: [],
  recentSpans: [],
};

interface InsightsStoreState {
  summary: InsightsSummary;
  loading: boolean;
  selectedRunId: string | null;

  hydrate: () => Promise<void>;
  handleUpdated: (summary: InsightsSummary) => void;
  selectRun: (runId: string | null) => void;
  clearTraces: () => Promise<void>;
}

export const useInsightsStore = create<InsightsStoreState>((set) => ({
  summary: EMPTY_INSIGHTS,
  loading: false,
  selectedRunId: null,

  hydrate: async () => {
    set({ loading: true });
    try {
      const summary = await window.picodeBridge.getTelemetryInsights();
      set((state) => ({
        summary,
        loading: false,
        selectedRunId:
          state.selectedRunId && summary.recentRuns.some((r) => r.runId === state.selectedRunId)
            ? state.selectedRunId
            : (summary.recentRuns[0]?.runId ?? null),
      }));
    } catch {
      set({ loading: false });
    }
  },

  handleUpdated: (summary) => {
    set((state) => ({
      summary,
      selectedRunId:
        state.selectedRunId && summary.recentRuns.some((r) => r.runId === state.selectedRunId)
          ? state.selectedRunId
          : (summary.recentRuns[0]?.runId ?? null),
    }));
  },

  selectRun: (runId) => set({ selectedRunId: runId }),

  clearTraces: async () => {
    set({ loading: true });
    try {
      const summary = await window.picodeBridge.clearTelemetryTraces();
      set({ summary, loading: false, selectedRunId: null });
    } catch {
      set({ loading: false });
    }
  },
}));
