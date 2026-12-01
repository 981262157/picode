import {
  IPC_CHANNELS,
  type PicodeBridge,
  type PingRequest,
  type PingResponse,
  type RuntimeInfo,
} from "@picode/protocol";
import { contextBridge, ipcRenderer } from "electron";

const bridge: PicodeBridge = {
  ping: (req: PingRequest): Promise<PingResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_PING, req),
  getRuntimeInfo: (): Promise<RuntimeInfo> => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_RUNTIME_INFO),
};

contextBridge.exposeInMainWorld("picodeBridge", bridge);
