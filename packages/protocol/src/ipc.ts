import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import type {
  AgentPromptRequest,
  AgentPromptResponse,
  AgentStateSnapshot,
  InlineEditRequest,
  InlineEditResponse,
  UpdateAgentConfigRequest,
} from "./agent.js";
import type {
  BuilderStateSnapshot,
  ListContextMentionsResponse,
  StartBuilderTaskRequest,
} from "./builder.js";
import type {
  ChangeSetFileActionRequest,
  ChangeSetMutationResult,
  ChangeSetSnapshot,
  ResolveApprovalRequest,
  RollbackCheckpointRequest,
} from "./changeset.js";
import type { AgentStreamEvent } from "./events.js";
import type {
  DiagnosticsSnapshot,
  LspCompletionRequest,
  LspCompletionResult,
  LspDefinitionResult,
  LspDidChangeRequest,
  LspDidCloseRequest,
  LspDidOpenRequest,
  LspDidSaveRequest,
  LspDocumentPositionRequest,
  LspHoverResult,
  RunProjectCheckRequest,
} from "./lsp.js";
import type {
  DeleteMcpServerRequest,
  McpStateSnapshot,
  SaveMcpServerRequest,
  ToggleMcpServerRequest,
} from "./mcp.js";
import type { PreviewBounds, PreviewNavigateRequest, PreviewStateSnapshot } from "./preview.js";
import type { GetRunOptionsResponse, StartRunRequest, StartRunResponse } from "./runner.js";
import type {
  ForkSessionRequest,
  NavigateSessionTreeRequest,
  SessionTreeSnapshot,
} from "./session-tree.js";
import type {
  DeleteCustomProviderRequest,
  SaveProviderConfigRequest,
  SettingsState,
  TestProviderConnectionRequest,
  TestProviderConnectionResult,
  UpdateSettingsRequest,
} from "./settings.js";
import type { InsightsSummary } from "./telemetry.js";
import type {
  CreateTerminalRequest,
  KillTerminalRequest,
  ResizeTerminalRequest,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalInfo,
  WriteTerminalRequest,
} from "./terminal.js";
import type {
  CreateEntryRequest,
  DeleteEntryRequest,
  FsWatchEvent,
  ListDirRequest,
  ListDirResponse,
  OpenWorkspaceDialogResult,
  ReadFileRequest,
  ReadFileResponse,
  RenameEntryRequest,
  SetWorkspaceRootRequest,
  WorkspaceInfo,
  WriteFileRequest,
  WriteFileResponse,
} from "./workspace.js";

export const IPC_CHANNELS = {
  SYSTEM_PING: "picode:system:ping",
  SYSTEM_RUNTIME_INFO: "picode:system:runtimeInfo",
  WORKSPACE_OPEN_DIALOG: "picode:workspace:openDialog",
  WORKSPACE_SET_ROOT: "picode:workspace:setRoot",
  WORKSPACE_GET_CURRENT: "picode:workspace:getCurrent",
  FS_LIST_DIR: "picode:fs:listDir",
  FS_READ_FILE: "picode:fs:readFile",
  FS_WRITE_FILE: "picode:fs:writeFile",
  FS_CREATE_ENTRY: "picode:fs:createEntry",
  FS_RENAME_ENTRY: "picode:fs:renameEntry",
  FS_DELETE_ENTRY: "picode:fs:deleteEntry",
  FS_WATCH_EVENT: "picode:fs:watchEvent",
  TERMINAL_CREATE: "picode:terminal:create",
  TERMINAL_WRITE: "picode:terminal:write",
  TERMINAL_RESIZE: "picode:terminal:resize",
  TERMINAL_KILL: "picode:terminal:kill",
  TERMINAL_DATA: "picode:terminal:data",
  TERMINAL_EXIT: "picode:terminal:exit",
  SETTINGS_GET_STATE: "picode:settings:getState",
  SETTINGS_SAVE_PROVIDER: "picode:settings:saveProvider",
  SETTINGS_DELETE_PROVIDER: "picode:settings:deleteProvider",
  SETTINGS_TEST_CONNECTION: "picode:settings:testConnection",
  SETTINGS_UPDATE: "picode:settings:update",
  AGENT_GET_STATE: "picode:agent:getState",
  AGENT_SEND_PROMPT: "picode:agent:sendPrompt",
  AGENT_ABORT: "picode:agent:abort",
  AGENT_NEW_SESSION: "picode:agent:newSession",
  AGENT_RESOLVE_APPROVAL: "picode:agent:resolveApproval",
  AGENT_UPDATE_CONFIG: "picode:agent:updateConfig",
  AGENT_INLINE_EDIT: "picode:agent:inlineEdit",
  AGENT_STREAM_EVENT: "picode:agent:streamEvent",
  CHANGESET_GET_SNAPSHOT: "picode:changeset:getSnapshot",
  CHANGESET_ACCEPT_FILE: "picode:changeset:acceptFile",
  CHANGESET_REJECT_FILE: "picode:changeset:rejectFile",
  CHANGESET_ACCEPT_ALL: "picode:changeset:acceptAll",
  CHANGESET_ROLLBACK: "picode:changeset:rollback",
  CHANGESET_UPDATED: "picode:changeset:updated",
  DIAGNOSTICS_GET_SNAPSHOT: "picode:diagnostics:getSnapshot",
  DIAGNOSTICS_RUN_CHECKS: "picode:diagnostics:runChecks",
  DIAGNOSTICS_UPDATED: "picode:diagnostics:updated",
  LSP_DID_OPEN: "picode:lsp:didOpen",
  LSP_DID_CHANGE: "picode:lsp:didChange",
  LSP_DID_SAVE: "picode:lsp:didSave",
  LSP_DID_CLOSE: "picode:lsp:didClose",
  LSP_DEFINITION: "picode:lsp:definition",
  LSP_HOVER: "picode:lsp:hover",
  LSP_COMPLETION: "picode:lsp:completion",
  RUNNER_GET_OPTIONS: "picode:runner:getOptions",
  RUNNER_START: "picode:runner:start",
  BUILDER_GET_STATE: "picode:builder:getState",
  BUILDER_START: "picode:builder:start",
  BUILDER_STOP: "picode:builder:stop",
  BUILDER_STATE_UPDATED: "picode:builder:stateUpdated",
  CONTEXT_LIST_MENTIONS: "picode:context:listMentions",
  MCP_GET_STATE: "picode:mcp:getState",
  MCP_SAVE_SERVER: "picode:mcp:saveServer",
  MCP_TOGGLE_SERVER: "picode:mcp:toggleServer",
  MCP_DELETE_SERVER: "picode:mcp:deleteServer",
  PREVIEW_GET_STATE: "picode:preview:getState",
  PREVIEW_OPEN: "picode:preview:open",
  PREVIEW_NAVIGATE: "picode:preview:navigate",
  PREVIEW_RELOAD: "picode:preview:reload",
  PREVIEW_CLOSE: "picode:preview:close",
  PREVIEW_SET_BOUNDS: "picode:preview:setBounds",
  PREVIEW_CLEAR_LOGS: "picode:preview:clearLogs",
  PREVIEW_STATE_UPDATED: "picode:preview:stateUpdated",
  TELEMETRY_GET_INSIGHTS: "picode:telemetry:getInsights",
  TELEMETRY_CLEAR: "picode:telemetry:clear",
  TELEMETRY_UPDATED: "picode:telemetry:updated",
  SESSION_GET_TREE: "picode:session:getTree",
  SESSION_NAVIGATE_TREE: "picode:session:navigateTree",
  SESSION_FORK: "picode:session:fork",
} as const;

export const PingRequestSchema = Type.Object({
  message: Type.String({ minLength: 1 }),
  sentAt: Type.Number(),
});
export type PingRequest = Static<typeof PingRequestSchema>;

export const PingResponseSchema = Type.Object({
  reply: Type.String(),
  receivedAt: Type.Number(),
  appVersion: Type.String(),
});
export type PingResponse = Static<typeof PingResponseSchema>;

export const RuntimeInfoSchema = Type.Object({
  appVersion: Type.String(),
  platform: Type.String(),
  arch: Type.String(),
  nodeVersion: Type.String(),
  electronVersion: Type.String(),
  chromeVersion: Type.String(),
  nodePtyReady: Type.Boolean(),
  sqliteReady: Type.Boolean(),
});
export type RuntimeInfo = Static<typeof RuntimeInfoSchema>;

export const IpcErrorSchema = Type.Object({
  code: Type.String(),
  message: Type.String(),
  details: Type.Optional(Type.Unknown()),
});
export type IpcError = Static<typeof IpcErrorSchema>;

export interface PicodeBridge {
  ping: (req: PingRequest) => Promise<PingResponse>;
  getRuntimeInfo: () => Promise<RuntimeInfo>;
  openWorkspaceDialog: () => Promise<OpenWorkspaceDialogResult>;
  setWorkspaceRoot: (req: SetWorkspaceRootRequest) => Promise<WorkspaceInfo>;
  getCurrentWorkspace: () => Promise<WorkspaceInfo | null>;
  listDir: (req: ListDirRequest) => Promise<ListDirResponse>;
  readFile: (req: ReadFileRequest) => Promise<ReadFileResponse>;
  writeFile: (req: WriteFileRequest) => Promise<WriteFileResponse>;
  createEntry: (req: CreateEntryRequest) => Promise<void>;
  renameEntry: (req: RenameEntryRequest) => Promise<void>;
  deleteEntry: (req: DeleteEntryRequest) => Promise<void>;
  onFsWatchEvent: (listener: (event: FsWatchEvent) => void) => () => void;
  createTerminal: (req: CreateTerminalRequest) => Promise<TerminalInfo>;
  writeTerminal: (req: WriteTerminalRequest) => Promise<void>;
  resizeTerminal: (req: ResizeTerminalRequest) => Promise<void>;
  killTerminal: (req: KillTerminalRequest) => Promise<void>;
  onTerminalData: (listener: (event: TerminalDataEvent) => void) => () => void;
  onTerminalExit: (listener: (event: TerminalExitEvent) => void) => () => void;
  getSettingsState: () => Promise<SettingsState>;
  saveProviderConfig: (req: SaveProviderConfigRequest) => Promise<SettingsState>;
  deleteCustomProvider: (req: DeleteCustomProviderRequest) => Promise<SettingsState>;
  testProviderConnection: (
    req: TestProviderConnectionRequest,
  ) => Promise<TestProviderConnectionResult>;
  updateSettings: (req: UpdateSettingsRequest) => Promise<SettingsState>;
  getAgentState: () => Promise<AgentStateSnapshot>;
  sendAgentPrompt: (req: AgentPromptRequest) => Promise<AgentPromptResponse>;
  abortAgent: () => Promise<void>;
  newAgentSession: () => Promise<AgentStateSnapshot>;
  resolveAgentApproval: (req: ResolveApprovalRequest) => Promise<void>;
  updateAgentConfig: (req: UpdateAgentConfigRequest) => Promise<AgentStateSnapshot>;
  runInlineEdit: (req: InlineEditRequest) => Promise<InlineEditResponse>;
  onAgentEvent: (listener: (event: AgentStreamEvent) => void) => () => void;
  getChangeSetSnapshot: () => Promise<ChangeSetSnapshot>;
  acceptFileChange: (req: ChangeSetFileActionRequest) => Promise<ChangeSetMutationResult>;
  rejectFileChange: (req: ChangeSetFileActionRequest) => Promise<ChangeSetMutationResult>;
  acceptAllChanges: () => Promise<ChangeSetMutationResult>;
  rollbackCheckpoint: (req?: RollbackCheckpointRequest) => Promise<ChangeSetMutationResult>;
  onChangeSetUpdated: (listener: (snapshot: ChangeSetSnapshot) => void) => () => void;
  getDiagnosticsSnapshot: () => Promise<DiagnosticsSnapshot>;
  runDiagnosticsCheck: (req?: RunProjectCheckRequest) => Promise<DiagnosticsSnapshot>;
  onDiagnosticsUpdated: (listener: (snapshot: DiagnosticsSnapshot) => void) => () => void;
  lspDidOpen: (req: LspDidOpenRequest) => Promise<void>;
  lspDidChange: (req: LspDidChangeRequest) => Promise<void>;
  lspDidSave: (req: LspDidSaveRequest) => Promise<void>;
  lspDidClose: (req: LspDidCloseRequest) => Promise<void>;
  lspDefinition: (req: LspDocumentPositionRequest) => Promise<LspDefinitionResult>;
  lspHover: (req: LspDocumentPositionRequest) => Promise<LspHoverResult | null>;
  lspCompletion: (req: LspCompletionRequest) => Promise<LspCompletionResult>;
  getRunOptions: () => Promise<GetRunOptionsResponse>;
  startRun: (req: StartRunRequest) => Promise<StartRunResponse>;
  getBuilderState: () => Promise<BuilderStateSnapshot>;
  startBuilderTask: (req: StartBuilderTaskRequest) => Promise<BuilderStateSnapshot>;
  stopBuilderTask: () => Promise<BuilderStateSnapshot>;
  onBuilderStateUpdated: (listener: (snapshot: BuilderStateSnapshot) => void) => () => void;
  listContextMentions: () => Promise<ListContextMentionsResponse>;
  getMcpState: () => Promise<McpStateSnapshot>;
  saveMcpServer: (req: SaveMcpServerRequest) => Promise<McpStateSnapshot>;
  toggleMcpServer: (req: ToggleMcpServerRequest) => Promise<McpStateSnapshot>;
  deleteMcpServer: (req: DeleteMcpServerRequest) => Promise<McpStateSnapshot>;
  getPreviewState: () => Promise<PreviewStateSnapshot>;
  openPreview: () => Promise<PreviewStateSnapshot>;
  navigatePreview: (req: PreviewNavigateRequest) => Promise<PreviewStateSnapshot>;
  reloadPreview: () => Promise<PreviewStateSnapshot>;
  closePreview: () => Promise<PreviewStateSnapshot>;
  setPreviewBounds: (req: PreviewBounds) => Promise<void>;
  clearPreviewLogs: () => Promise<PreviewStateSnapshot>;
  onPreviewStateUpdated: (listener: (snapshot: PreviewStateSnapshot) => void) => () => void;
  getTelemetryInsights: () => Promise<InsightsSummary>;
  clearTelemetryTraces: () => Promise<InsightsSummary>;
  onTelemetryUpdated: (listener: (summary: InsightsSummary) => void) => () => void;
  getSessionTree: () => Promise<SessionTreeSnapshot>;
  navigateSessionTree: (req: NavigateSessionTreeRequest) => Promise<SessionTreeSnapshot>;
  forkSession: (req: ForkSessionRequest) => Promise<SessionTreeSnapshot>;
}

/** Validate an unknown payload against a TypeBox schema and return typed errors on failure. */
export function validateSchema<T extends TSchema>(
  schema: T,
  payload: unknown,
): { ok: true; data: Static<T> } | { ok: false; errors: Array<{ path: string; message: string }> } {
  if (Value.Check(schema, payload)) {
    return { ok: true, data: payload as Static<T> };
  }
  const errors = Array.from(Value.Errors(schema, payload)).map((err) => ({
    path: err.instancePath || "/",
    message: err.message,
  }));
  return { ok: false, errors };
}

/** Assert a payload matches a TypeBox schema or throw a descriptive Error. */
export function parseSchema<T extends TSchema>(
  schema: T,
  payload: unknown,
  label = "payload",
): Static<T> {
  const result = validateSchema(schema, payload);
  if (result.ok) {
    return result.data;
  }
  const summary = result.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
  throw new Error(`Invalid ${label}: ${summary}`);
}
