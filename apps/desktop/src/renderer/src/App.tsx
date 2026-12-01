import type { PingResponse, RuntimeInfo } from "@picode/protocol";
import { useEffect, useRef, useState } from "react";
import { ensureMonacoSetup } from "./monaco-setup";

const INITIAL_SAMPLE = `// Pi-Code Phase 0 — Monaco + Electron + Typed IPC Ready
export interface AgentTask {
  id: string;
  mode: "chat" | "builder" | "inline";
  prompt: string;
}

export function greet(task: AgentTask): string {
  return \`[\${task.mode}] \${task.prompt}\`;
}
`;

export function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
  const [pingResult, setPingResult] = useState<PingResponse | null>(null);
  const [ipcError, setIpcError] = useState<string | null>(null);

  useEffect(() => {
    const monaco = ensureMonacoSetup();
    const el = containerRef.current;
    if (!el) return;

    const editor = monaco.editor.create(el, {
      value: INITIAL_SAMPLE,
      language: "typescript",
      theme: "vs-dark",
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      tabSize: 2,
    });

    return () => {
      editor.dispose();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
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
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePing = async () => {
    setIpcError(null);
    try {
      const res = await window.picodeBridge.ping({
        message: "hello-picode",
        sentAt: Date.now(),
      });
      setPingResult(res);
    } catch (err) {
      setIpcError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col bg-[#0f1117] text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800 bg-[#151822] px-4 py-2 text-xs">
        <div className="flex items-center gap-3">
          <span className="font-semibold tracking-wide text-sky-400">Pi-Code Desktop</span>
          <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">Phase 0 Shell</span>
          {runtimeInfo ? (
            <div className="flex items-center gap-2 text-slate-300">
              <span>Electron {runtimeInfo.electronVersion}</span>
              <span>Node {runtimeInfo.nodeVersion}</span>
              <span
                className={`rounded px-1.5 py-0.5 ${
                  runtimeInfo.nodePtyReady
                    ? "bg-emerald-950 text-emerald-300"
                    : "bg-rose-950 text-rose-300"
                }`}
              >
                node-pty: {runtimeInfo.nodePtyReady ? "OK" : "ERR"}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 ${
                  runtimeInfo.sqliteReady
                    ? "bg-emerald-950 text-emerald-300"
                    : "bg-rose-950 text-rose-300"
                }`}
              >
                sql.js: {runtimeInfo.sqliteReady ? "OK" : "ERR"}
              </span>
            </div>
          ) : (
            <span className="text-slate-400">Probing runtime...</span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {pingResult && (
            <span className="text-emerald-400">
              IPC: {pingResult.reply} (v{pingResult.appVersion})
            </span>
          )}
          {ipcError && <span className="text-rose-400">IPC Error: {ipcError}</span>}
          <button
            type="button"
            onClick={handlePing}
            className="rounded bg-sky-600 px-2.5 py-1 font-medium text-white hover:bg-sky-500"
          >
            Test IPC Ping
          </button>
        </div>
      </header>

      <main className="relative flex-1">
        <div ref={containerRef} className="h-full w-full" />
      </main>
    </div>
  );
}
