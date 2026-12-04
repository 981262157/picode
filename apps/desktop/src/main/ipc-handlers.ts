import {
  AgentPromptRequestSchema,
  ChangeSetFileActionRequestSchema,
  CreateEntryRequestSchema,
  CreateTerminalRequestSchema,
  DeleteCustomProviderRequestSchema,
  DeleteEntryRequestSchema,
  DeleteMcpServerRequestSchema,
  ForkSessionRequestSchema,
  InlineEditRequestSchema,
  IPC_CHANNELS,
  KillTerminalRequestSchema,
  ListDirRequestSchema,
  LspCompletionRequestSchema,
  LspDidChangeRequestSchema,
  LspDidCloseRequestSchema,
  LspDidOpenRequestSchema,
  LspDidSaveRequestSchema,
  LspDocumentPositionRequestSchema,
  NavigateSessionTreeRequestSchema,
  OpenWorkspaceDialogResultSchema,
  PingRequestSchema,
  PingResponseSchema,
  PreviewBoundsSchema,
  PreviewNavigateRequestSchema,
  parseSchema,
  ReadFileRequestSchema,
  RenameEntryRequestSchema,
  ResizeTerminalRequestSchema,
  ResolveApprovalRequestSchema,
  RollbackCheckpointRequestSchema,
  RunProjectCheckRequestSchema,
  type RuntimeInfo,
  RuntimeInfoSchema,
  SaveMcpServerRequestSchema,
  SaveProviderConfigRequestSchema,
  SetWorkspaceRootRequestSchema,
  StartBuilderTaskRequestSchema,
  StartRunRequestSchema,
  TestProviderConnectionRequestSchema,
  ToggleMcpServerRequestSchema,
  UpdateAgentConfigRequestSchema,
  UpdateSettingsRequestSchema,
  WriteFileRequestSchema,
  WriteTerminalRequestSchema,
} from "@picode/protocol";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import type { CheckpointStore } from "./checkpoint-store.js";
import type { DesktopCredentialsStore } from "./credentials-store.js";
import type { DesktopDiagnosticsService } from "./diagnostics-service.js";
import type { WorkspaceFsService } from "./fs-service.js";
import type { DesktopPreviewService } from "./preview-service.js";
import type { PtyManager } from "./pty-manager.js";
import type { DesktopRunService } from "./run-service.js";
import type { DesktopRuntimeBridge } from "./runtime-bridge.js";
import { probeNodePty, probeWasmSqlite } from "./runtime-checks.js";

let pendingRuntimeInfo: Promise<RuntimeInfo> | undefined;

function collectRuntimeInfo(liveProbe = false): Promise<RuntimeInfo> {
  if (pendingRuntimeInfo) return pendingRuntimeInfo;

  pendingRuntimeInfo = (async () => {
    const [ptyResult, sqliteResult] = await Promise.all([
      probeNodePty({ liveExecution: liveProbe }),
      probeWasmSqlite({ liveExecution: liveProbe }),
    ]);
    if (!ptyResult.ready) {
      console.warn("[runtime-check] node-pty not ready:", ptyResult.error);
    }
    if (!sqliteResult.ready) {
      console.warn("[runtime-check] sql.js not ready:", sqliteResult.error);
    }

    return parseSchema(
      RuntimeInfoSchema,
      {
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.versions.node,
        electronVersion: process.versions.electron ?? "unknown",
        chromeVersion: process.versions.chrome ?? "unknown",
        nodePtyReady: ptyResult.ready,
        sqliteReady: sqliteResult.ready,
      },
      "RuntimeInfo",
    );
  })();

  return pendingRuntimeInfo;
}

export function registerIpcHandlers(
  fsService: WorkspaceFsService,
  ptyManager: PtyManager,
  credentialsStorePromise: Promise<DesktopCredentialsStore>,
  runtimeBridge: DesktopRuntimeBridge,
  diagnosticsService: DesktopDiagnosticsService,
  checkpointStore: CheckpointStore,
  runService: DesktopRunService,
  previewService: DesktopPreviewService,
  options: { liveProbe?: boolean } = {},
): void {
  ipcMain.handle(IPC_CHANNELS.SYSTEM_PING, (_event, rawPayload: unknown) => {
    const req = parseSchema(PingRequestSchema, rawPayload, "PingRequest");
    return parseSchema(
      PingResponseSchema,
      {
        reply: `pong:${req.message}`,
        receivedAt: Date.now(),
        appVersion: app.getVersion(),
      },
      "PingResponse",
    );
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_RUNTIME_INFO, async () => {
    return collectRuntimeInfo(options.liveProbe);
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_OPEN_DIALOG, async (event) => {
    const ownerWindow = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const dialogOpts: Electron.OpenDialogOptions = {
      title: "Open Folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = ownerWindow
      ? await dialog.showOpenDialog(ownerWindow, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);

    if (result.canceled || !result.filePaths[0]) {
      return parseSchema(
        OpenWorkspaceDialogResultSchema,
        { canceled: true, workspace: null },
        "OpenWorkspaceDialogResult",
      );
    }

    const workspace = await fsService.setWorkspaceRoot(result.filePaths[0]);
    checkpointStore.setWorkspaceRoot(workspace.rootPath);
    diagnosticsService.setWorkspaceRoot(workspace.rootPath);
    const credentialsStore = await credentialsStorePromise;
    await credentialsStore.setWorkspaceCwd(workspace.rootPath);
    await runtimeBridge.setWorkspaceRoot(workspace.rootPath);
    return parseSchema(
      OpenWorkspaceDialogResultSchema,
      { canceled: false, workspace },
      "OpenWorkspaceDialogResult",
    );
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_SET_ROOT, async (_event, rawPayload: unknown) => {
    const req = parseSchema(SetWorkspaceRootRequestSchema, rawPayload, "SetWorkspaceRootRequest");
    const workspace = await fsService.setWorkspaceRoot(req.rootPath);
    checkpointStore.setWorkspaceRoot(workspace.rootPath);
    diagnosticsService.setWorkspaceRoot(workspace.rootPath);
    const credentialsStore = await credentialsStorePromise;
    await credentialsStore.setWorkspaceCwd(workspace.rootPath);
    await runtimeBridge.setWorkspaceRoot(workspace.rootPath);
    return workspace;
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_GET_CURRENT, () => {
    return fsService.getCurrentWorkspace();
  });

  ipcMain.handle(IPC_CHANNELS.FS_LIST_DIR, async (_event, rawPayload: unknown) => {
    const req = parseSchema(ListDirRequestSchema, rawPayload, "ListDirRequest");
    return fsService.listDir(req.relPath);
  });

  ipcMain.handle(IPC_CHANNELS.FS_READ_FILE, async (_event, rawPayload: unknown) => {
    const req = parseSchema(ReadFileRequestSchema, rawPayload, "ReadFileRequest");
    return fsService.readFile(req.relPath);
  });

  ipcMain.handle(IPC_CHANNELS.FS_WRITE_FILE, async (_event, rawPayload: unknown) => {
    const req = parseSchema(WriteFileRequestSchema, rawPayload, "WriteFileRequest");
    const res = await fsService.writeFile(req.relPath, req.content);
    diagnosticsService.notifyFileSaved(res.relPath, req.content);
    return res;
  });

  ipcMain.handle(IPC_CHANNELS.FS_CREATE_ENTRY, async (_event, rawPayload: unknown) => {
    const req = parseSchema(CreateEntryRequestSchema, rawPayload, "CreateEntryRequest");
    await fsService.createEntry(req);
    diagnosticsService.notifyFilesystemMutation(req.relPath);
  });

  ipcMain.handle(IPC_CHANNELS.FS_RENAME_ENTRY, async (_event, rawPayload: unknown) => {
    const req = parseSchema(RenameEntryRequestSchema, rawPayload, "RenameEntryRequest");
    await fsService.renameEntry(req);
    diagnosticsService.notifyFilesystemMutation(req.toRelPath);
  });

  ipcMain.handle(IPC_CHANNELS.FS_DELETE_ENTRY, async (_event, rawPayload: unknown) => {
    const req = parseSchema(DeleteEntryRequestSchema, rawPayload, "DeleteEntryRequest");
    await fsService.deleteEntry(req);
    diagnosticsService.notifyFilesystemMutation(req.relPath);
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_CREATE, (_event, rawPayload: unknown) => {
    const req = parseSchema(CreateTerminalRequestSchema, rawPayload, "CreateTerminalRequest");
    const currentWorkspaceRoot = fsService.getCurrentWorkspace()?.rootPath;
    return ptyManager.create(req, currentWorkspaceRoot);
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_WRITE, (_event, rawPayload: unknown) => {
    const req = parseSchema(WriteTerminalRequestSchema, rawPayload, "WriteTerminalRequest");
    ptyManager.write(req.id, req.data);
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_RESIZE, (_event, rawPayload: unknown) => {
    const req = parseSchema(ResizeTerminalRequestSchema, rawPayload, "ResizeTerminalRequest");
    ptyManager.resize(req.id, req.cols, req.rows);
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_KILL, (_event, rawPayload: unknown) => {
    const req = parseSchema(KillTerminalRequestSchema, rawPayload, "KillTerminalRequest");
    ptyManager.kill(req.id);
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET_STATE, async () => {
    const credentialsStore = await credentialsStorePromise;
    return credentialsStore.getState();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_SAVE_PROVIDER, async (_event, rawPayload: unknown) => {
    const req = parseSchema(
      SaveProviderConfigRequestSchema,
      rawPayload,
      "SaveProviderConfigRequest",
    );
    const credentialsStore = await credentialsStorePromise;
    const state = await credentialsStore.saveProviderConfig(req);
    await runtimeBridge.syncFromSettings();
    return state;
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_DELETE_PROVIDER, async (_event, rawPayload: unknown) => {
    const req = parseSchema(
      DeleteCustomProviderRequestSchema,
      rawPayload,
      "DeleteCustomProviderRequest",
    );
    const credentialsStore = await credentialsStorePromise;
    const state = await credentialsStore.deleteCustomProvider(req);
    await runtimeBridge.syncFromSettings();
    return state;
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_TEST_CONNECTION, async (_event, rawPayload: unknown) => {
    const req = parseSchema(
      TestProviderConnectionRequestSchema,
      rawPayload,
      "TestProviderConnectionRequest",
    );
    const credentialsStore = await credentialsStorePromise;
    return credentialsStore.testConnection(req);
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, async (_event, rawPayload: unknown) => {
    const req = parseSchema(UpdateSettingsRequestSchema, rawPayload, "UpdateSettingsRequest");
    const credentialsStore = await credentialsStorePromise;
    const state = await credentialsStore.updateSettings(req);
    if (
      req.defaultProvider !== undefined ||
      req.defaultModel !== undefined ||
      req.defaultThinkingLevel !== undefined ||
      req.compactionEnabled !== undefined ||
      req.compactionReserveTokens !== undefined ||
      req.compactionKeepRecentTokens !== undefined
    ) {
      await runtimeBridge.syncFromSettings();
    }
    return state;
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_GET_STATE, () => {
    return runtimeBridge.getState();
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_SEND_PROMPT, (_event, rawPayload: unknown) => {
    const req = parseSchema(AgentPromptRequestSchema, rawPayload, "AgentPromptRequest");
    return runtimeBridge.sendPrompt(req);
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_ABORT, () => {
    return runtimeBridge.abort();
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_NEW_SESSION, () => {
    return runtimeBridge.newSession();
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_RESOLVE_APPROVAL, (_event, rawPayload: unknown) => {
    const req = parseSchema(ResolveApprovalRequestSchema, rawPayload, "ResolveApprovalRequest");
    return runtimeBridge.resolveApproval(req);
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_UPDATE_CONFIG, (_event, rawPayload: unknown) => {
    const req = parseSchema(UpdateAgentConfigRequestSchema, rawPayload, "UpdateAgentConfigRequest");
    return runtimeBridge.updateConfig(req);
  });

  ipcMain.handle(IPC_CHANNELS.AGENT_INLINE_EDIT, (_event, rawPayload: unknown) => {
    const req = parseSchema(InlineEditRequestSchema, rawPayload, "InlineEditRequest");
    return runtimeBridge.runInlineEdit(req);
  });

  ipcMain.handle(IPC_CHANNELS.CHANGESET_GET_SNAPSHOT, () => {
    return checkpointStore.getSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.CHANGESET_ACCEPT_FILE, (_event, rawPayload: unknown) => {
    const req = parseSchema(
      ChangeSetFileActionRequestSchema,
      rawPayload,
      "ChangeSetFileActionRequest",
    );
    const result = checkpointStore.acceptFile(req.relPath, req.checkpointId);
    runtimeBridge.recordOutcome("changeset_accept", 1);
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.CHANGESET_REJECT_FILE, (_event, rawPayload: unknown) => {
    const req = parseSchema(
      ChangeSetFileActionRequestSchema,
      rawPayload,
      "ChangeSetFileActionRequest",
    );
    const result = checkpointStore.rejectFile(req.relPath, req.checkpointId);
    for (const mutatedPath of [...result.restoredPaths, ...result.deletedPaths]) {
      diagnosticsService.notifyFilesystemMutation(mutatedPath);
    }
    runtimeBridge.recordOutcome("changeset_reject", 1);
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.CHANGESET_ACCEPT_ALL, () => {
    const beforePending = checkpointStore.getSnapshot().pendingCount;
    const result = checkpointStore.acceptAll();
    if (beforePending > 0) {
      runtimeBridge.recordOutcome("changeset_accept", beforePending);
    }
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.CHANGESET_ROLLBACK, (_event, rawPayload: unknown) => {
    const beforePending = checkpointStore.getSnapshot().pendingCount;
    const req = parseSchema(
      RollbackCheckpointRequestSchema,
      rawPayload ?? {},
      "RollbackCheckpointRequest",
    );
    const result = checkpointStore.rollbackCheckpoint(req.checkpointId);
    for (const mutatedPath of [...result.restoredPaths, ...result.deletedPaths]) {
      diagnosticsService.notifyFilesystemMutation(mutatedPath);
    }
    if (beforePending > 0) {
      runtimeBridge.recordOutcome("changeset_reject", beforePending);
    }
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_GET_SNAPSHOT, () => {
    return diagnosticsService.getSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_RUN_CHECKS, async (_event, rawPayload: unknown) => {
    const req = parseSchema(
      RunProjectCheckRequestSchema,
      rawPayload ?? {},
      "RunProjectCheckRequest",
    );
    return diagnosticsService.runChecks(req);
  });

  ipcMain.handle(IPC_CHANNELS.LSP_DID_OPEN, async (_event, rawPayload: unknown) => {
    const req = parseSchema(LspDidOpenRequestSchema, rawPayload, "LspDidOpenRequest");
    await diagnosticsService.lspDidOpen(req);
  });

  ipcMain.handle(IPC_CHANNELS.LSP_DID_CHANGE, async (_event, rawPayload: unknown) => {
    const req = parseSchema(LspDidChangeRequestSchema, rawPayload, "LspDidChangeRequest");
    await diagnosticsService.lspDidChange(req);
  });

  ipcMain.handle(IPC_CHANNELS.LSP_DID_SAVE, async (_event, rawPayload: unknown) => {
    const req = parseSchema(LspDidSaveRequestSchema, rawPayload, "LspDidSaveRequest");
    await diagnosticsService.lspDidSave(req);
  });

  ipcMain.handle(IPC_CHANNELS.LSP_DID_CLOSE, async (_event, rawPayload: unknown) => {
    const req = parseSchema(LspDidCloseRequestSchema, rawPayload, "LspDidCloseRequest");
    await diagnosticsService.lspDidClose(req);
  });

  ipcMain.handle(IPC_CHANNELS.LSP_DEFINITION, async (_event, rawPayload: unknown) => {
    const req = parseSchema(
      LspDocumentPositionRequestSchema,
      rawPayload,
      "LspDocumentPositionRequest",
    );
    return diagnosticsService.lspDefinition(req);
  });

  ipcMain.handle(IPC_CHANNELS.LSP_HOVER, async (_event, rawPayload: unknown) => {
    const req = parseSchema(
      LspDocumentPositionRequestSchema,
      rawPayload,
      "LspDocumentPositionRequest",
    );
    return diagnosticsService.lspHover(req);
  });

  ipcMain.handle(IPC_CHANNELS.LSP_COMPLETION, async (_event, rawPayload: unknown) => {
    const req = parseSchema(LspCompletionRequestSchema, rawPayload, "LspCompletionRequest");
    return diagnosticsService.lspCompletion(req);
  });

  ipcMain.handle(IPC_CHANNELS.RUNNER_GET_OPTIONS, () => {
    return runService.getRunOptions();
  });

  ipcMain.handle(IPC_CHANNELS.RUNNER_START, (_event, rawPayload: unknown) => {
    const req = parseSchema(StartRunRequestSchema, rawPayload, "StartRunRequest");
    return runService.startRun(req);
  });

  ipcMain.handle(IPC_CHANNELS.BUILDER_GET_STATE, () => {
    return runtimeBridge.getBuilderState();
  });

  ipcMain.handle(IPC_CHANNELS.BUILDER_START, (_event, rawPayload: unknown) => {
    const req = parseSchema(StartBuilderTaskRequestSchema, rawPayload, "StartBuilderTaskRequest");
    return runtimeBridge.startBuilderTask(req);
  });

  ipcMain.handle(IPC_CHANNELS.BUILDER_STOP, () => {
    return runtimeBridge.stopBuilderTask();
  });

  ipcMain.handle(IPC_CHANNELS.CONTEXT_LIST_MENTIONS, () => {
    return runtimeBridge.listContextMentions();
  });

  ipcMain.handle(IPC_CHANNELS.MCP_GET_STATE, () => {
    return runtimeBridge.getMcpState();
  });

  ipcMain.handle(IPC_CHANNELS.MCP_SAVE_SERVER, (_event, rawPayload: unknown) => {
    const req = parseSchema(SaveMcpServerRequestSchema, rawPayload, "SaveMcpServerRequest");
    return runtimeBridge.saveMcpServer(req);
  });

  ipcMain.handle(IPC_CHANNELS.MCP_TOGGLE_SERVER, (_event, rawPayload: unknown) => {
    const req = parseSchema(ToggleMcpServerRequestSchema, rawPayload, "ToggleMcpServerRequest");
    return runtimeBridge.toggleMcpServer(req);
  });

  ipcMain.handle(IPC_CHANNELS.MCP_DELETE_SERVER, (_event, rawPayload: unknown) => {
    const req = parseSchema(DeleteMcpServerRequestSchema, rawPayload, "DeleteMcpServerRequest");
    return runtimeBridge.deleteMcpServer(req);
  });

  ipcMain.handle(IPC_CHANNELS.PREVIEW_GET_STATE, () => {
    return previewService.getState();
  });

  ipcMain.handle(IPC_CHANNELS.PREVIEW_OPEN, () => {
    return previewService.open();
  });

  ipcMain.handle(IPC_CHANNELS.PREVIEW_NAVIGATE, async (_event, rawPayload: unknown) => {
    const req = parseSchema(PreviewNavigateRequestSchema, rawPayload, "PreviewNavigateRequest");
    return previewService.navigate(req.url);
  });

  ipcMain.handle(IPC_CHANNELS.PREVIEW_RELOAD, () => {
    return previewService.reload();
  });

  ipcMain.handle(IPC_CHANNELS.PREVIEW_CLOSE, () => {
    return previewService.close();
  });

  ipcMain.handle(IPC_CHANNELS.PREVIEW_SET_BOUNDS, (_event, rawPayload: unknown) => {
    const req = parseSchema(PreviewBoundsSchema, rawPayload, "PreviewBounds");
    previewService.setBounds(req);
  });

  ipcMain.handle(IPC_CHANNELS.PREVIEW_CLEAR_LOGS, () => {
    return previewService.clearLogs();
  });

  ipcMain.handle(IPC_CHANNELS.TELEMETRY_GET_INSIGHTS, () => {
    return runtimeBridge.getTelemetryInsights();
  });

  ipcMain.handle(IPC_CHANNELS.TELEMETRY_CLEAR, () => {
    return runtimeBridge.clearTelemetryTraces();
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_GET_TREE, () => {
    return runtimeBridge.getSessionTree();
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_NAVIGATE_TREE, (_event, rawPayload: unknown) => {
    const req = parseSchema(
      NavigateSessionTreeRequestSchema,
      rawPayload,
      "NavigateSessionTreeRequest",
    );
    return runtimeBridge.navigateSessionTree(req.targetId);
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_FORK, (_event, rawPayload: unknown) => {
    const req = parseSchema(ForkSessionRequestSchema, rawPayload, "ForkSessionRequest");
    return runtimeBridge.forkSession(req.entryId, req.position);
  });
}
