import {
  CreateEntryRequestSchema,
  DeleteEntryRequestSchema,
  IPC_CHANNELS,
  ListDirRequestSchema,
  OpenWorkspaceDialogResultSchema,
  PingRequestSchema,
  PingResponseSchema,
  parseSchema,
  ReadFileRequestSchema,
  RenameEntryRequestSchema,
  type RuntimeInfo,
  RuntimeInfoSchema,
  SetWorkspaceRootRequestSchema,
  WriteFileRequestSchema,
} from "@picode/protocol";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import type { WorkspaceFsService } from "./fs-service.js";
import { probeNodePty, probeWasmSqlite } from "./runtime-checks.js";

let pendingRuntimeInfo: Promise<RuntimeInfo> | undefined;

function collectRuntimeInfo(): Promise<RuntimeInfo> {
  if (pendingRuntimeInfo) return pendingRuntimeInfo;

  pendingRuntimeInfo = (async () => {
    const [ptyResult, sqliteResult] = await Promise.all([probeNodePty(), probeWasmSqlite()]);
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

export function registerIpcHandlers(fsService: WorkspaceFsService): void {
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
    return collectRuntimeInfo();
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
    return parseSchema(
      OpenWorkspaceDialogResultSchema,
      { canceled: false, workspace },
      "OpenWorkspaceDialogResult",
    );
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_SET_ROOT, async (_event, rawPayload: unknown) => {
    const req = parseSchema(SetWorkspaceRootRequestSchema, rawPayload, "SetWorkspaceRootRequest");
    return fsService.setWorkspaceRoot(req.rootPath);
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
    return fsService.writeFile(req.relPath, req.content);
  });

  ipcMain.handle(IPC_CHANNELS.FS_CREATE_ENTRY, async (_event, rawPayload: unknown) => {
    const req = parseSchema(CreateEntryRequestSchema, rawPayload, "CreateEntryRequest");
    await fsService.createEntry(req);
  });

  ipcMain.handle(IPC_CHANNELS.FS_RENAME_ENTRY, async (_event, rawPayload: unknown) => {
    const req = parseSchema(RenameEntryRequestSchema, rawPayload, "RenameEntryRequest");
    await fsService.renameEntry(req);
  });

  ipcMain.handle(IPC_CHANNELS.FS_DELETE_ENTRY, async (_event, rawPayload: unknown) => {
    const req = parseSchema(DeleteEntryRequestSchema, rawPayload, "DeleteEntryRequest");
    await fsService.deleteEntry(req);
  });
}
