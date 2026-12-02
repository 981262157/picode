import {
  type CreateEntryRequest,
  type DeleteEntryRequest,
  type FsWatchEvent,
  IPC_CHANNELS,
  type ListDirRequest,
  type ListDirResponse,
  type OpenWorkspaceDialogResult,
  type PicodeBridge,
  type PingRequest,
  type PingResponse,
  type ReadFileRequest,
  type ReadFileResponse,
  type RenameEntryRequest,
  type RuntimeInfo,
  type SetWorkspaceRootRequest,
  type WorkspaceInfo,
  type WriteFileRequest,
  type WriteFileResponse,
} from "@picode/protocol";
import { contextBridge, type IpcRendererEvent, ipcRenderer } from "electron";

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
};

contextBridge.exposeInMainWorld("picodeBridge", bridge);
