import {
  type AgentPromptRequest,
  type AgentPromptResponse,
  type AgentStateSnapshot,
  type AgentStreamEvent,
  type BuilderStateSnapshot,
  type ChangeSetFileActionRequest,
  type ChangeSetMutationResult,
  type ChangeSetSnapshot,
  type CreateEntryRequest,
  type CreateTerminalRequest,
  type DeleteCustomProviderRequest,
  type DeleteEntryRequest,
  type DeleteMcpServerRequest,
  type DiagnosticsSnapshot,
  type ForkSessionRequest,
  type FsWatchEvent,
  type GetRunOptionsResponse,
  type InlineEditRequest,
  type InlineEditResponse,
  type InsightsSummary,
  IPC_CHANNELS,
  type KillTerminalRequest,
  type ListContextMentionsResponse,
  type ListDirRequest,
  type ListDirResponse,
  type LspCompletionRequest,
  type LspCompletionResult,
  type LspDefinitionResult,
  type LspDidChangeRequest,
  type LspDidCloseRequest,
  type LspDidOpenRequest,
  type LspDidSaveRequest,
  type LspDocumentPositionRequest,
  type LspHoverResult,
  type McpStateSnapshot,
  type NavigateSessionTreeRequest,
  type OpenWorkspaceDialogResult,
  type PicodeBridge,
  type PingRequest,
  type PingResponse,
  type PreviewBounds,
  type PreviewNavigateRequest,
  type PreviewStateSnapshot,
  type ReadFileRequest,
  type ReadFileResponse,
  type RenameEntryRequest,
  type ResizeTerminalRequest,
  type ResolveApprovalRequest,
  type RollbackCheckpointRequest,
  type RunProjectCheckRequest,
  type RuntimeInfo,
  type SaveMcpServerRequest,
  type SaveProviderConfigRequest,
  type SessionTreeSnapshot,
  type SettingsState,
  type SetWorkspaceRootRequest,
  type StartBuilderTaskRequest,
  type StartRunRequest,
  type StartRunResponse,
  type TerminalDataEvent,
  type TerminalExitEvent,
  type TerminalInfo,
  type TestProviderConnectionRequest,
  type TestProviderConnectionResult,
  type ToggleMcpServerRequest,
  type UpdateAgentConfigRequest,
  type UpdateSettingsRequest,
  type WorkspaceInfo,
  type WriteFileRequest,
  type WriteFileResponse,
  type WriteTerminalRequest,
} from "@picode/protocol";
import { contextBridge, type IpcRendererEvent, ipcRenderer } from "electron";

function subscribeEvent<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T) => {
    listener(payload);
  };
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const bridge: PicodeBridge = {
  ping: (req: PingRequest): Promise<PingResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_PING, req),
  getRuntimeInfo: (): Promise<RuntimeInfo> => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_RUNTIME_INFO),
  openWorkspaceDialog: (): Promise<OpenWorkspaceDialogResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_OPEN_DIALOG),
  setWorkspaceRoot: (req: SetWorkspaceRootRequest): Promise<WorkspaceInfo> =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_SET_ROOT, req),
  getCurrentWorkspace: (): Promise<WorkspaceInfo | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GET_CURRENT),
  listDir: (req: ListDirRequest): Promise<ListDirResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.FS_LIST_DIR, req),
  readFile: (req: ReadFileRequest): Promise<ReadFileResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.FS_READ_FILE, req),
  writeFile: (req: WriteFileRequest): Promise<WriteFileResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.FS_WRITE_FILE, req),
  createEntry: (req: CreateEntryRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.FS_CREATE_ENTRY, req),
  renameEntry: (req: RenameEntryRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.FS_RENAME_ENTRY, req),
  deleteEntry: (req: DeleteEntryRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.FS_DELETE_ENTRY, req),
  onFsWatchEvent: (listener: (event: FsWatchEvent) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: FsWatchEvent) => {
      listener(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.FS_WATCH_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.FS_WATCH_EVENT, handler);
    };
  },
  createTerminal: (req: CreateTerminalRequest): Promise<TerminalInfo> =>
    ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_CREATE, req),
  writeTerminal: (req: WriteTerminalRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_WRITE, req),
  resizeTerminal: (req: ResizeTerminalRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_RESIZE, req),
  killTerminal: (req: KillTerminalRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_KILL, req),
  onTerminalData: (listener: (event: TerminalDataEvent) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: TerminalDataEvent) => {
      listener(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.TERMINAL_DATA, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.TERMINAL_DATA, handler);
    };
  },
  onTerminalExit: (listener: (event: TerminalExitEvent) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: TerminalExitEvent) => {
      listener(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.TERMINAL_EXIT, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.TERMINAL_EXIT, handler);
    };
  },
  getSettingsState: (): Promise<SettingsState> =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_STATE),
  saveProviderConfig: (req: SaveProviderConfigRequest): Promise<SettingsState> =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SAVE_PROVIDER, req),
  deleteCustomProvider: (req: DeleteCustomProviderRequest): Promise<SettingsState> =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_DELETE_PROVIDER, req),
  testProviderConnection: (
    req: TestProviderConnectionRequest,
  ): Promise<TestProviderConnectionResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_TEST_CONNECTION, req),
  updateSettings: (req: UpdateSettingsRequest): Promise<SettingsState> =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, req),
  getAgentState: (): Promise<AgentStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT_GET_STATE),
  sendAgentPrompt: (req: AgentPromptRequest): Promise<AgentPromptResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT_SEND_PROMPT, req),
  abortAgent: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.AGENT_ABORT),
  newAgentSession: (): Promise<AgentStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT_NEW_SESSION),
  resolveAgentApproval: (req: ResolveApprovalRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT_RESOLVE_APPROVAL, req),
  updateAgentConfig: (req: UpdateAgentConfigRequest): Promise<AgentStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT_UPDATE_CONFIG, req),
  runInlineEdit: (req: InlineEditRequest): Promise<InlineEditResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.AGENT_INLINE_EDIT, req),
  onAgentEvent: (listener: (event: AgentStreamEvent) => void): (() => void) =>
    subscribeEvent(IPC_CHANNELS.AGENT_STREAM_EVENT, listener),
  getChangeSetSnapshot: (): Promise<ChangeSetSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.CHANGESET_GET_SNAPSHOT),
  acceptFileChange: (req: ChangeSetFileActionRequest): Promise<ChangeSetMutationResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.CHANGESET_ACCEPT_FILE, req),
  rejectFileChange: (req: ChangeSetFileActionRequest): Promise<ChangeSetMutationResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.CHANGESET_REJECT_FILE, req),
  acceptAllChanges: (): Promise<ChangeSetMutationResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.CHANGESET_ACCEPT_ALL),
  rollbackCheckpoint: (req?: RollbackCheckpointRequest): Promise<ChangeSetMutationResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.CHANGESET_ROLLBACK, req ?? {}),
  onChangeSetUpdated: (listener: (snapshot: ChangeSetSnapshot) => void): (() => void) =>
    subscribeEvent(IPC_CHANNELS.CHANGESET_UPDATED, listener),
  getDiagnosticsSnapshot: (): Promise<DiagnosticsSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS_GET_SNAPSHOT),
  runDiagnosticsCheck: (req?: RunProjectCheckRequest): Promise<DiagnosticsSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS_RUN_CHECKS, req ?? {}),
  onDiagnosticsUpdated: (listener: (snapshot: DiagnosticsSnapshot) => void): (() => void) =>
    subscribeEvent(IPC_CHANNELS.DIAGNOSTICS_UPDATED, listener),
  lspDidOpen: (req: LspDidOpenRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.LSP_DID_OPEN, req),
  lspDidChange: (req: LspDidChangeRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.LSP_DID_CHANGE, req),
  lspDidSave: (req: LspDidSaveRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.LSP_DID_SAVE, req),
  lspDidClose: (req: LspDidCloseRequest): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.LSP_DID_CLOSE, req),
  lspDefinition: (req: LspDocumentPositionRequest): Promise<LspDefinitionResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.LSP_DEFINITION, req),
  lspHover: (req: LspDocumentPositionRequest): Promise<LspHoverResult | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.LSP_HOVER, req),
  lspCompletion: (req: LspCompletionRequest): Promise<LspCompletionResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.LSP_COMPLETION, req),
  getRunOptions: (): Promise<GetRunOptionsResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.RUNNER_GET_OPTIONS),
  startRun: (req: StartRunRequest): Promise<StartRunResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.RUNNER_START, req),
  getBuilderState: (): Promise<BuilderStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.BUILDER_GET_STATE),
  startBuilderTask: (req: StartBuilderTaskRequest): Promise<BuilderStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.BUILDER_START, req),
  stopBuilderTask: (): Promise<BuilderStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.BUILDER_STOP),
  onBuilderStateUpdated: (listener: (snapshot: BuilderStateSnapshot) => void): (() => void) =>
    subscribeEvent(IPC_CHANNELS.BUILDER_STATE_UPDATED, listener),
  listContextMentions: (): Promise<ListContextMentionsResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTEXT_LIST_MENTIONS),
  getMcpState: (): Promise<McpStateSnapshot> => ipcRenderer.invoke(IPC_CHANNELS.MCP_GET_STATE),
  saveMcpServer: (req: SaveMcpServerRequest): Promise<McpStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.MCP_SAVE_SERVER, req),
  toggleMcpServer: (req: ToggleMcpServerRequest): Promise<McpStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.MCP_TOGGLE_SERVER, req),
  deleteMcpServer: (req: DeleteMcpServerRequest): Promise<McpStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.MCP_DELETE_SERVER, req),
  getPreviewState: (): Promise<PreviewStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_GET_STATE),
  openPreview: (): Promise<PreviewStateSnapshot> => ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_OPEN),
  navigatePreview: (req: PreviewNavigateRequest): Promise<PreviewStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_NAVIGATE, req),
  reloadPreview: (): Promise<PreviewStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_RELOAD),
  closePreview: (): Promise<PreviewStateSnapshot> => ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_CLOSE),
  setPreviewBounds: (req: PreviewBounds): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_SET_BOUNDS, req),
  clearPreviewLogs: (): Promise<PreviewStateSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_CLEAR_LOGS),
  onPreviewStateUpdated: (listener: (snapshot: PreviewStateSnapshot) => void): (() => void) =>
    subscribeEvent(IPC_CHANNELS.PREVIEW_STATE_UPDATED, listener),
  getTelemetryInsights: (): Promise<InsightsSummary> =>
    ipcRenderer.invoke(IPC_CHANNELS.TELEMETRY_GET_INSIGHTS),
  clearTelemetryTraces: (): Promise<InsightsSummary> =>
    ipcRenderer.invoke(IPC_CHANNELS.TELEMETRY_CLEAR),
  onTelemetryUpdated: (listener: (summary: InsightsSummary) => void): (() => void) =>
    subscribeEvent(IPC_CHANNELS.TELEMETRY_UPDATED, listener),
  getSessionTree: (): Promise<SessionTreeSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_GET_TREE),
  navigateSessionTree: (req: NavigateSessionTreeRequest): Promise<SessionTreeSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_NAVIGATE_TREE, req),
  forkSession: (req: ForkSessionRequest): Promise<SessionTreeSnapshot> =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_FORK, req),
};

contextBridge.exposeInMainWorld("picodeBridge", bridge);
