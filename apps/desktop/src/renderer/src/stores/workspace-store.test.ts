import type { PicodeBridge } from "@picode/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceStore } from "./workspace-store";

function createMockBridge(files: Record<string, string>): PicodeBridge {
  return {
    ping: vi.fn(),
    getRuntimeInfo: vi.fn(),
    openWorkspaceDialog: vi.fn(),
    setWorkspaceRoot: vi.fn(async ({ rootPath }) => ({ rootPath, name: "mock-ws" })),
    getCurrentWorkspace: vi.fn(async () => null),
    listDir: vi.fn(async () => ({
      relPath: "",
      entries: Object.keys(files).map((relPath) => ({
        name: relPath,
        relPath,
        kind: "file" as const,
        ignored: false,
      })),
    })),
    readFile: vi.fn(async ({ relPath }) => {
      const content = files[relPath];
      if (content === undefined) throw new Error(`Missing file: ${relPath}`);
      return {
        relPath,
        content,
        size: content.length,
        isBinary: false,
        tooLarge: false,
      };
    }),
    writeFile: vi.fn(async ({ relPath, content }) => {
      files[relPath] = content;
      return { relPath, size: content.length };
    }),
    createEntry: vi.fn(async () => {}),
    renameEntry: vi.fn(async ({ fromRelPath, toRelPath }) => {
      const val = files[fromRelPath];
      if (val !== undefined) {
        delete files[fromRelPath];
        files[toRelPath] = val;
      }
    }),
    deleteEntry: vi.fn(async ({ relPath }) => {
      delete files[relPath];
    }),
    onFsWatchEvent: vi.fn(() => () => {}),
    createTerminal: vi.fn(async () => ({ id: "term-1", shell: "powershell", cwd: "D:/mock-ws" })),
    writeTerminal: vi.fn(async () => {}),
    resizeTerminal: vi.fn(async () => {}),
    killTerminal: vi.fn(async () => {}),
    onTerminalData: vi.fn(() => () => {}),
    onTerminalExit: vi.fn(() => () => {}),
    getSettingsState: vi.fn(),
    saveProviderConfig: vi.fn(),
    deleteCustomProvider: vi.fn(),
    testProviderConnection: vi.fn(),
    updateSettings: vi.fn(),
    getAgentState: vi.fn(),
    sendAgentPrompt: vi.fn(),
    abortAgent: vi.fn(),
    newAgentSession: vi.fn(),
    resolveAgentApproval: vi.fn(async () => {}),
    updateAgentConfig: vi.fn(),
    runInlineEdit: vi.fn(),
    onAgentEvent: vi.fn(() => () => {}),
    getChangeSetSnapshot: vi.fn(),
    acceptFileChange: vi.fn(),
    rejectFileChange: vi.fn(),
    acceptAllChanges: vi.fn(),
    rollbackCheckpoint: vi.fn(),
    onChangeSetUpdated: vi.fn(() => () => {}),
    getDiagnosticsSnapshot: vi.fn(),
    runDiagnosticsCheck: vi.fn(),
    onDiagnosticsUpdated: vi.fn(() => () => {}),
    lspDidOpen: vi.fn(async () => {}),
    lspDidChange: vi.fn(async () => {}),
    lspDidSave: vi.fn(async () => {}),
    lspDidClose: vi.fn(async () => {}),
    lspDefinition: vi.fn(async () => ({ locations: [] })),
    lspHover: vi.fn(async () => null),
    lspCompletion: vi.fn(async () => ({ isIncomplete: false, items: [] })),
    getRunOptions: vi.fn(async () => ({
      hasWorkspace: false,
      packageManager: "npm" as const,
      scripts: [],
    })),
    startRun: vi.fn(async () => ({ started: false, label: "", commandLine: "" })),
    getBuilderState: vi.fn(async () => ({
      taskId: null,
      active: false,
      goal: "",
      status: "idle" as const,
      iteration: 0,
      maxIterations: 4,
      modifiedFiles: [],
      remainingErrorCount: 0,
      planSteps: [],
    })),
    startBuilderTask: vi.fn(),
    stopBuilderTask: vi.fn(),
    onBuilderStateUpdated: vi.fn(() => () => {}),
    listContextMentions: vi.fn(async () => ({ files: [], rules: [], problemCount: 0 })),
    getMcpState: vi.fn(async () => ({
      servers: [],
      exposedTools: [],
      errors: [],
      globalConfigPath: "",
      projectConfigPath: null,
    })),
    saveMcpServer: vi.fn(),
    toggleMcpServer: vi.fn(),
    deleteMcpServer: vi.fn(),
    getPreviewState: vi.fn(async () => ({
      open: false,
      url: "http://localhost:5173",
      loading: false,
      title: "",
      loadError: null,
      logs: [],
      errorCount: 0,
    })),
    openPreview: vi.fn(),
    navigatePreview: vi.fn(),
    reloadPreview: vi.fn(),
    closePreview: vi.fn(),
    setPreviewBounds: vi.fn(async () => {}),
    clearPreviewLogs: vi.fn(),
    onPreviewStateUpdated: vi.fn(() => () => {}),
    getTelemetryInsights: vi.fn(),
    clearTelemetryTraces: vi.fn(),
    onTelemetryUpdated: vi.fn(() => () => {}),
    getSessionTree: vi.fn(),
    navigateSessionTree: vi.fn(),
    forkSession: vi.fn(),
  };
}

describe("useWorkspaceStore multi-tab state (Slice 1.2)", () => {
  let mockFiles: Record<string, string>;

  beforeEach(async () => {
    mockFiles = {
      "a.ts": "export const a = 1;\n",
      "b.md": "# Doc B\n",
      "c.js": "console.log('c');\n",
    };
    vi.stubGlobal("window", { picodeBridge: createMockBridge(mockFiles) });
    useWorkspaceStore.setState({
      workspace: null,
      entriesByDir: {},
      expandedDirs: {},
      loadingDirs: {},
      openTabs: [],
      tabsByPath: {},
      activeTabPath: null,
      pendingReveal: null,
      errorMessage: null,
    });
    await useWorkspaceStore.getState().setWorkspaceRoot("D:/mock-ws");
  });

  it("opens multiple tabs, preserves separate dirty drafts across switches, and saves cleanly", async () => {
    const store = useWorkspaceStore.getState();
    await store.openFile("a.ts");
    await store.openFile("b.md");
    await store.openFile("c.js");

    expect(useWorkspaceStore.getState().openTabs).toEqual(["a.ts", "b.md", "c.js"]);
    expect(useWorkspaceStore.getState().activeTabPath).toBe("c.js");

    // Edit a.ts and b.md independently
    useWorkspaceStore.getState().setActiveTab("a.ts");
    useWorkspaceStore.getState().updateTabDraft("a.ts", "export const a = 99;\n");

    useWorkspaceStore.getState().setActiveTab("b.md");
    useWorkspaceStore.getState().updateTabDraft("b.md", "# Updated B\n");

    // Switching back to a.ts without forceReload keeps its dirty buffer instead of re-reading disk
    await useWorkspaceStore.getState().openFile("a.ts");
    expect(useWorkspaceStore.getState().tabsByPath["a.ts"]?.isDirty).toBe(true);
    expect(useWorkspaceStore.getState().tabsByPath["a.ts"]?.draftContent).toBe(
      "export const a = 99;\n",
    );
    expect(useWorkspaceStore.getState().tabsByPath["b.md"]?.isDirty).toBe(true);
    expect(useWorkspaceStore.getState().tabsByPath["c.js"]?.isDirty).toBe(false);

    // Save active tab (a.ts)
    await useWorkspaceStore.getState().saveTab();
    expect(mockFiles["a.ts"]).toBe("export const a = 99;\n");
    expect(useWorkspaceStore.getState().tabsByPath["a.ts"]?.isDirty).toBe(false);
    expect(useWorkspaceStore.getState().tabsByPath["b.md"]?.isDirty).toBe(true);

    // Save remaining dirty tabs via saveAllTabs
    await useWorkspaceStore.getState().saveAllTabs();
    expect(mockFiles["b.md"]).toBe("# Updated B\n");
    expect(useWorkspaceStore.getState().tabsByPath["b.md"]?.isDirty).toBe(false);
  });

  it("guards dirty tabs on close and focuses adjacent tab when closing", async () => {
    await useWorkspaceStore.getState().openFile("a.ts");
    await useWorkspaceStore.getState().openFile("b.md");
    await useWorkspaceStore.getState().openFile("c.js");

    useWorkspaceStore.getState().updateTabDraft("b.md", "unsaved");
    expect(useWorkspaceStore.getState().closeTab("b.md")).toBe(false);
    expect(useWorkspaceStore.getState().openTabs).toEqual(["a.ts", "b.md", "c.js"]);

    // Force close dirty b.md
    expect(useWorkspaceStore.getState().closeTab("b.md", { force: true })).toBe(true);
    expect(useWorkspaceStore.getState().openTabs).toEqual(["a.ts", "c.js"]);

    // Close active tab c.js -> selects adjacent tab a.ts
    useWorkspaceStore.getState().setActiveTab("c.js");
    expect(useWorkspaceStore.getState().closeTab("c.js")).toBe(true);
    expect(useWorkspaceStore.getState().activeTabPath).toBe("a.ts");
  });

  it("migrates open tabs on rename and marks dirty tabs deletedExternally on external unlink", async () => {
    await useWorkspaceStore.getState().openFile("a.ts");
    await useWorkspaceStore.getState().openFile("b.md");
    useWorkspaceStore.getState().updateTabDraft("a.ts", "dirty draft");

    await useWorkspaceStore.getState().renameEntry("a.ts", "a-renamed.ts");
    expect(useWorkspaceStore.getState().openTabs).toEqual(["a-renamed.ts", "b.md"]);
    expect(useWorkspaceStore.getState().tabsByPath["a-renamed.ts"]?.draftContent).toBe(
      "dirty draft",
    );

    // External delete on clean b.md closes tab; external delete on dirty a-renamed.ts preserves it
    useWorkspaceStore.getState().handleWatchEvent({
      workspaceRoot: "D:/mock-ws",
      kind: "unlink",
      relPath: "b.md",
      parentRelPath: "",
    });
    useWorkspaceStore.getState().handleWatchEvent({
      workspaceRoot: "D:/mock-ws",
      kind: "unlink",
      relPath: "a-renamed.ts",
      parentRelPath: "",
    });

    expect(useWorkspaceStore.getState().openTabs).toEqual(["a-renamed.ts"]);
    expect(useWorkspaceStore.getState().tabsByPath["a-renamed.ts"]?.deletedExternally).toBe(true);
  });

  it("opens target file and sets pendingReveal when revealLocation is invoked", async () => {
    await useWorkspaceStore.getState().revealLocation("a.ts", 4, 9);
    const state = useWorkspaceStore.getState();

    expect(state.activeTabPath).toBe("a.ts");
    expect(state.openTabs).toContain("a.ts");
    expect(state.pendingReveal).toMatchObject({
      relPath: "a.ts",
      line: 4,
      column: 9,
    });

    state.clearPendingReveal();
    expect(useWorkspaceStore.getState().pendingReveal).toBeNull();
  });
});
