import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRunStore } from "./run-store";
import { useWorkspaceStore } from "./workspace-store";

describe("useRunStore lifecycle and auto-save convergence (Slice 2.5)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useWorkspaceStore.setState({
      workspace: { rootPath: "D:/mock-ws", name: "mock-ws" },
      openTabs: ["hello.ts", "binary.dat"],
      activeTabPath: "hello.ts",
      tabsByPath: {
        "hello.ts": {
          relPath: "hello.ts",
          savedContent: "console.log('old');\n",
          draftContent: "console.log('updated');\n",
          size: 20,
          isBinary: false,
          tooLarge: false,
          isDirty: true,
          isSaving: false,
        },
        "binary.dat": {
          relPath: "binary.dat",
          savedContent: "",
          draftContent: "",
          size: 16,
          isBinary: true,
          tooLarge: false,
          isDirty: false,
          isSaving: false,
        },
      },
      bottomPanelVisible: false,
      bottomPanelTab: "problems",
      errorMessage: null,
    });

    useRunStore.setState({
      status: "idle",
      stopping: false,
      hasRunSession: false,
      activeTerminalSession: "shell",
      activeRunId: null,
      activeLabel: null,
      activeCommandLine: null,
      lastTarget: null,
      lastExitCode: null,
      options: {
        hasWorkspace: true,
        packageManager: "npm",
        scripts: [{ name: "test", command: "vitest" }],
      },
      runError: null,
      clearNonce: 0,
      bannerById: {},
      chunksById: {},
      exitById: {},
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("saves dirty active file before launching run PTY and captures early data/exit events", async () => {
    const writeFile = vi.fn(async ({ content }: { relPath: string; content: string }) => ({
      relPath: "hello.ts",
      size: content.length,
    }));
    const startRun = vi.fn(async () => {
      // Simulate output and fast exit arriving BEFORE IPC promise settles
      useRunStore.getState().handleTerminalData({ id: "run-9", data: "RUN_OUTPUT\n" });
      useRunStore.getState().handleTerminalExit({ id: "run-9", exitCode: 0 });
      return {
        started: true,
        label: "hello.ts",
        commandLine: "& 'node' 'hello.ts'",
        terminalInfo: { id: "run-9", shell: "hello.ts", cwd: "D:/mock-ws" },
      };
    });

    vi.stubGlobal("window", {
      picodeBridge: {
        writeFile,
        startRun,
        writeTerminal: vi.fn(async () => {}),
        killTerminal: vi.fn(async () => {}),
        getRunOptions: vi.fn(async () => ({
          hasWorkspace: true,
          packageManager: "npm",
          scripts: [{ name: "test", command: "vitest" }],
        })),
      },
    });

    await useRunStore.getState().runActiveFile();

    expect(writeFile).toHaveBeenCalledWith({
      relPath: "hello.ts",
      content: "console.log('updated');\n",
    });
    expect(useWorkspaceStore.getState().tabsByPath["hello.ts"]?.isDirty).toBe(false);
    expect(useWorkspaceStore.getState().bottomPanelVisible).toBe(true);
    expect(useWorkspaceStore.getState().bottomPanelTab).toBe("terminal");

    const runState = useRunStore.getState();
    expect(runState.activeTerminalSession).toBe("run");
    expect(runState.activeRunId).toBe("run-9");
    expect(runState.status).toBe("idle");
    expect(runState.lastExitCode).toBe(0);
    expect(runState.chunksById["run-9"]).toEqual(["RUN_OUTPUT\n"]);
  });

  it("blocks binary active files and escalates Stop from Ctrl+C to killTerminal", async () => {
    const writeTerminal = vi.fn(async () => {});
    const killTerminal = vi.fn(async () => {});
    const startRun = vi.fn(async () => ({
      started: true,
      label: "npm run test",
      commandLine: "& 'npm' 'run' 'test'",
      terminalInfo: { id: "run-10", shell: "npm run test", cwd: "D:/mock-ws" },
    }));

    vi.stubGlobal("window", {
      picodeBridge: {
        writeFile: vi.fn(async () => ({ relPath: "hello.ts", size: 10 })),
        startRun,
        writeTerminal,
        killTerminal,
      },
    });

    useWorkspaceStore.getState().setActiveTab("binary.dat");
    await useRunStore.getState().runActiveFile();
    expect(startRun).not.toHaveBeenCalled();
    expect(useRunStore.getState().runError).toContain("Binary");

    await useRunStore.getState().runProjectScript("test");
    expect(useRunStore.getState().status).toBe("running");

    await useRunStore.getState().stopRun();
    expect(writeTerminal).toHaveBeenCalledWith({ id: "run-10", data: "\x03" });
    expect(killTerminal).not.toHaveBeenCalled();

    vi.advanceTimersByTime(650);
    expect(killTerminal).toHaveBeenCalledWith({ id: "run-10" });

    useRunStore.getState().handleTerminalExit({ id: "run-10", exitCode: 130 });
    expect(useRunStore.getState().status).toBe("idle");
    expect(useRunStore.getState().lastExitCode).toBe(130);
  });
});
