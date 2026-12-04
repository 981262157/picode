import type { GetRunOptionsResponse, TerminalDataEvent, TerminalExitEvent } from "@picode/protocol";
import { create } from "zustand";
import { evaluateTabRunEligibility } from "../features/editor/run-resolver";
import { getMessages } from "../i18n";
import { useSettingsStore } from "./settings-store";
import { useWorkspaceStore } from "./workspace-store";

export type RunTargetInput =
  | { mode: "file"; relPath: string }
  | { mode: "script"; scriptName: string };

interface RunState {
  status: "idle" | "running";
  stopping: boolean;
  hasRunSession: boolean;
  activeTerminalSession: "shell" | "run";
  activeRunId: string | null;
  activeLabel: string | null;
  activeCommandLine: string | null;
  lastTarget: RunTargetInput | null;
  lastExitCode: number | null;
  options: GetRunOptionsResponse;
  runError: string | null;
  clearNonce: number;
  terminalSize: { cols: number; rows: number };
  bannerById: Record<string, string>;
  chunksById: Record<string, string[]>;
  exitById: Record<string, number>;

  hydrateRunOptions: () => Promise<void>;
  setActiveTerminalSession: (session: "shell" | "run") => void;
  setTerminalSize: (cols: number, rows: number) => void;
  handleTerminalData: (event: TerminalDataEvent) => void;
  handleTerminalExit: (event: TerminalExitEvent) => void;
  runActiveFile: () => Promise<void>;
  runProjectScript: (scriptName: string) => Promise<void>;
  runDefaultTarget: () => Promise<void>;
  rerunLastTarget: () => Promise<void>;
  stopRun: () => Promise<void>;
  clearRunOutput: () => void;
  clearRunError: () => void;
}

const RUN_ID_PREFIX = "run-";
let runSequence = 0;
let cancelledRunSequence = 0;
let stopEscalationTimer: ReturnType<typeof setTimeout> | null = null;

function clearStopEscalationTimer(): void {
  if (stopEscalationTimer) {
    clearTimeout(stopEscalationTimer);
    stopEscalationTimer = null;
  }
}

function getCurrentMessages() {
  return getMessages(useSettingsStore.getState().locale);
}

export const useRunStore = create<RunState>((set, get) => {
  const executeTarget = async (target: RunTargetInput) => {
    clearStopEscalationTimer();
    const seq = ++runSequence;
    const { cols, rows } = get().terminalSize;

    useWorkspaceStore.getState().setBottomPanelTab("terminal");
    set({
      hasRunSession: true,
      activeTerminalSession: "run",
      status: "running",
      stopping: false,
      lastExitCode: null,
      lastTarget: target,
      activeLabel:
        target.mode === "file"
          ? target.relPath
          : `${get().options.packageManager} run ${target.scriptName}`,
      runError: null,
    });

    try {
      const res = await window.picodeBridge.startRun({
        mode: target.mode,
        relPath: target.mode === "file" ? target.relPath : undefined,
        scriptName: target.mode === "script" ? target.scriptName : undefined,
        cols: Math.max(20, Math.floor(cols)),
        rows: Math.max(4, Math.floor(rows)),
      });

      if (seq !== runSequence || seq === cancelledRunSequence) {
        if (res.terminalInfo?.id) {
          void window.picodeBridge.killTerminal({ id: res.terminalInfo.id });
        }
        if (seq === runSequence) {
          set({
            status: "idle",
            stopping: false,
            lastExitCode: 130,
          });
        }
        return;
      }

      if (!res.started || !res.terminalInfo) {
        set({
          status: "idle",
          stopping: false,
          runError: res.reason ?? "Failed to run target.",
        });
        return;
      }

      const runId = res.terminalInfo.id;
      set((state) => {
        const alreadyExited = state.exitById[runId];
        const preservedChunks = state.chunksById[runId] ?? [];
        const nextExitById: Record<string, number> =
          alreadyExited !== undefined ? { [runId]: alreadyExited } : {};

        return {
          activeRunId: runId,
          activeLabel: res.label,
          activeCommandLine: res.commandLine,
          status: alreadyExited !== undefined ? "idle" : "running",
          stopping: false,
          lastExitCode: alreadyExited ?? null,
          bannerById: { [runId]: res.commandLine },
          chunksById: { [runId]: preservedChunks },
          exitById: nextExitById,
        };
      });
    } catch (err) {
      if (seq !== runSequence) return;
      const message = err instanceof Error ? err.message : String(err);
      set({
        status: "idle",
        stopping: false,
        runError: message,
      });
    }
  };

  return {
    status: "idle",
    stopping: false,
    hasRunSession: false,
    activeTerminalSession: "shell",
    activeRunId: null,
    activeLabel: null,
    activeCommandLine: null,
    lastTarget: null,
    lastExitCode: null,
    options: { hasWorkspace: false, packageManager: "npm", scripts: [] },
    runError: null,
    clearNonce: 0,
    terminalSize: { cols: 100, rows: 24 },
    bannerById: {},
    chunksById: {},
    exitById: {},

    hydrateRunOptions: async () => {
      try {
        const options = await window.picodeBridge.getRunOptions();
        set({ options });
      } catch {
        // ignore transient refresh failure
      }
    },

    setActiveTerminalSession: (session) => {
      set({ activeTerminalSession: session });
    },

    setTerminalSize: (cols, rows) => {
      if (cols >= 2 && rows >= 1) {
        set({ terminalSize: { cols, rows } });
      }
    },

    handleTerminalData: (event) => {
      if (!event.id.startsWith(RUN_ID_PREFIX)) return;
      set((state) => {
        const prev = state.chunksById[event.id] ?? [];
        return {
          chunksById: {
            ...state.chunksById,
            [event.id]: [...prev, event.data],
          },
        };
      });
    },

    handleTerminalExit: (event) => {
      if (!event.id.startsWith(RUN_ID_PREFIX)) return;
      set((state) => {
        const nextExitById = {
          ...state.exitById,
          [event.id]: event.exitCode,
        };
        if (state.activeRunId !== event.id) {
          return { exitById: nextExitById };
        }
        clearStopEscalationTimer();
        return {
          exitById: nextExitById,
          status: "idle",
          stopping: false,
          lastExitCode: event.exitCode,
        };
      });
    },

    runActiveFile: async () => {
      const ws = useWorkspaceStore.getState();
      const activePath = ws.activeTabPath;
      const tab = activePath ? (ws.tabsByPath[activePath] ?? null) : null;
      const eligibility = evaluateTabRunEligibility(tab, getCurrentMessages());

      if (!eligibility.runnable || !tab) {
        set({ runError: eligibility.reason ?? getCurrentMessages().runner.noActiveFile });
        return;
      }

      if (tab.isDirty) {
        await ws.saveTab(tab.relPath);
        const refreshed = useWorkspaceStore.getState().tabsByPath[tab.relPath];
        if (refreshed?.isDirty) {
          set({
            runError:
              useWorkspaceStore.getState().errorMessage ?? "Failed to save file before running.",
          });
          return;
        }
      }

      await executeTarget({ mode: "file", relPath: tab.relPath });
    },

    runProjectScript: async (scriptName: string) => {
      const ws = useWorkspaceStore.getState();
      await ws.saveAllTabs();
      const afterSave = useWorkspaceStore.getState();
      const stillDirty = afterSave.openTabs.some((relPath) => {
        const t = afterSave.tabsByPath[relPath];
        return Boolean(t?.isDirty && !t.isBinary && !t.tooLarge);
      });
      if (stillDirty) {
        set({
          runError: afterSave.errorMessage ?? "Failed to save dirty files before running script.",
        });
        return;
      }

      await executeTarget({ mode: "script", scriptName });
    },

    runDefaultTarget: async () => {
      const ws = useWorkspaceStore.getState();
      if (ws.activeTabPath) {
        await get().runActiveFile();
        return;
      }
      const { lastTarget, options } = get();
      if (lastTarget) {
        await get().rerunLastTarget();
        return;
      }
      if (options.scripts.length > 0) {
        const preferred =
          options.scripts.find((s) => s.name === "dev") ??
          options.scripts.find((s) => s.name === "start") ??
          options.scripts[0];
        if (preferred) {
          await get().runProjectScript(preferred.name);
        }
      }
    },

    rerunLastTarget: async () => {
      const { lastTarget } = get();
      if (!lastTarget) {
        await get().runActiveFile();
        return;
      }
      if (lastTarget.mode === "script") {
        await get().runProjectScript(lastTarget.scriptName);
        return;
      }
      const ws = useWorkspaceStore.getState();
      const tab = ws.tabsByPath[lastTarget.relPath];
      if (tab?.isDirty && !tab.isBinary && !tab.tooLarge) {
        await ws.saveTab(tab.relPath);
      }
      await executeTarget(lastTarget);
    },

    stopRun: async () => {
      const { activeRunId, status, stopping } = get();
      if (status !== "running") return;

      if (!activeRunId) {
        cancelledRunSequence = runSequence;
        set({ status: "idle", stopping: false, lastExitCode: 130 });
        return;
      }

      if (stopping) {
        clearStopEscalationTimer();
        await window.picodeBridge.killTerminal({ id: activeRunId });
        if (get().status === "running" && get().activeRunId === activeRunId) {
          get().handleTerminalExit({ id: activeRunId, exitCode: 130 });
        }
        return;
      }

      set({ stopping: true });
      try {
        await window.picodeBridge.writeTerminal({ id: activeRunId, data: "\x03" });
      } catch {
        // ignore write failure if process is already exiting
      }

      clearStopEscalationTimer();
      stopEscalationTimer = setTimeout(() => {
        const current = get();
        if (current.status === "running" && current.activeRunId === activeRunId) {
          void window.picodeBridge.killTerminal({ id: activeRunId }).then(() => {
            if (get().status === "running" && get().activeRunId === activeRunId) {
              get().handleTerminalExit({ id: activeRunId, exitCode: 130 });
            }
          });
        }
      }, 600);
    },

    clearRunOutput: () => {
      const { activeRunId, chunksById, bannerById } = get();
      if (!activeRunId) {
        set((s) => ({ clearNonce: s.clearNonce + 1 }));
        return;
      }
      const nextChunks = { ...chunksById };
      delete nextChunks[activeRunId];
      const nextBanners = { ...bannerById };
      delete nextBanners[activeRunId];
      set((s) => ({
        clearNonce: s.clearNonce + 1,
        chunksById: nextChunks,
        bannerById: nextBanners,
      }));
    },

    clearRunError: () => {
      set({ runError: null });
    },
  };
});
