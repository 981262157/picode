import type { RuntimeInfo } from "@picode/protocol";
import { FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { CodeEditorPane } from "./features/editor/CodeEditorPane";
import { FileTree } from "./features/explorer/FileTree";
import { useWorkspaceStore } from "./stores/workspace-store";

export function App() {
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
  const [ipcError, setIpcError] = useState<string | null>(null);

  const workspace = useWorkspaceStore((s) => s.workspace);
  const fsError = useWorkspaceStore((s) => s.errorMessage);
  const clearError = useWorkspaceStore((s) => s.clearError);
  const openWorkspaceDialog = useWorkspaceStore((s) => s.openWorkspaceDialog);
  const hydrateCurrentWorkspace = useWorkspaceStore((s) => s.hydrateCurrentWorkspace);
  const handleWatchEvent = useWorkspaceStore((s) => s.handleWatchEvent);

  useEffect(() => {
    let cancelled = false;

    void hydrateCurrentWorkspace();

    window.picodeBridge
      .getRuntimeInfo()
      .then((info) => {
        if (!cancelled) setRuntimeInfo(info);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setIpcError(err instanceof Error ? err.message : String(err));
        }
      });

    const unsubWatch = window.picodeBridge.onFsWatchEvent((event) => {
      handleWatchEvent(event);
    });

    return () => {
      cancelled = true;
      unsubWatch();
    };
  }, [handleWatchEvent, hydrateCurrentWorkspace]);

  const activeError = fsError ?? ipcError;

  return (
    <div className="flex h-screen w-screen flex-col bg-[#0f1117] text-slate-100">
      <header className="flex h-10 shrink-0 items-center justify-between border-b border-slate-800 bg-[#151822] px-3 text-xs">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-semibold tracking-wide text-sky-400">Pi-Code</span>
          <button
            type="button"
            onClick={() => void openWorkspaceDialog()}
            className="flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
          >
            <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
            <span>{workspace ? workspace.name : "Open Folder"}</span>
          </button>
          {workspace && (
            <span className="hidden truncate font-mono text-[11px] text-slate-500 md:inline">
              {workspace.rootPath}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {runtimeInfo ? (
            <>
              <span className="hidden text-slate-400 sm:inline">
                Electron {runtimeInfo.electronVersion}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] ${
                  runtimeInfo.nodePtyReady
                    ? "bg-emerald-950 text-emerald-300"
                    : "bg-rose-950 text-rose-300"
                }`}
              >
                pty: {runtimeInfo.nodePtyReady ? "OK" : "ERR"}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] ${
                  runtimeInfo.sqliteReady
                    ? "bg-emerald-950 text-emerald-300"
                    : "bg-rose-950 text-rose-300"
                }`}
              >
                sqlite: {runtimeInfo.sqliteReady ? "OK" : "ERR"}
              </span>
            </>
          ) : (
            <span className="text-slate-500">Probing runtime...</span>
          )}
        </div>
      </header>

      {activeError && (
        <div className="flex items-center justify-between border-b border-rose-900 bg-rose-950/70 px-3 py-1.5 text-xs text-rose-200">
          <span className="truncate">{activeError}</span>
          <button
            type="button"
            onClick={() => {
              clearError();
              setIpcError(null);
            }}
            className="ml-3 rounded px-1.5 py-0.5 text-[11px] hover:bg-rose-900"
          >
            关闭
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <FileTree />
        <CodeEditorPane />
      </div>
    </div>
  );
}
