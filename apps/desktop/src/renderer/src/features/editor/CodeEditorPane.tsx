import type * as Monaco from "monaco-editor";
import { useEffect, useRef, useState } from "react";
import { ensureMonacoSetup } from "../../monaco-setup";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { EditorTabs } from "./EditorTabs";
import { inferMonacoLanguage } from "./language-map";

function toModelUri(monaco: typeof Monaco, relPath: string): Monaco.Uri {
  const clean = relPath.replace(/^\/+/, "");
  return monaco.Uri.parse(`file:///workspace/${encodeURI(clean)}`);
}

export function CodeEditorPane() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const modelsRef = useRef<Map<string, Monaco.editor.ITextModel>>(new Map());
  const viewStatesRef = useRef<Map<string, Monaco.editor.ICodeEditorViewState | null>>(new Map());
  const attachedPathRef = useRef<string | null>(null);
  const suppressChangeRef = useRef(false);

  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });

  const workspace = useWorkspaceStore((s) => s.workspace);
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const tabsByPath = useWorkspaceStore((s) => s.tabsByPath);
  const activeTabPath = useWorkspaceStore((s) => s.activeTabPath);
  const saveTab = useWorkspaceStore((s) => s.saveTab);
  const openWorkspaceDialog = useWorkspaceStore((s) => s.openWorkspaceDialog);

  const activeTab = activeTabPath ? (tabsByPath[activeTabPath] ?? null) : null;

  useEffect(() => {
    const monaco = ensureMonacoSetup();
    monacoRef.current = monaco;
    const el = containerRef.current;
    if (!el) return;

    const editor = monaco.editor.create(el, {
      model: null,
      theme: "vs-dark",
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      tabSize: 2,
      scrollBeyondLastLine: false,
    });
    editorRef.current = editor;

    const changeSub = editor.onDidChangeModelContent(() => {
      if (suppressChangeRef.current) return;
      const currentPath = attachedPathRef.current;
      if (!currentPath) return;
      useWorkspaceStore.getState().updateTabDraft(currentPath, editor.getValue());
    });

    const cursorSub = editor.onDidChangeCursorPosition((e) => {
      setCursorPos({ line: e.position.lineNumber, column: e.position.column });
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      void useWorkspaceStore.getState().saveTab();
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS, () => {
      void useWorkspaceStore.getState().saveAllTabs();
    });

    const onWindowKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (e.shiftKey) {
          void useWorkspaceStore.getState().saveAllTabs();
        } else {
          void useWorkspaceStore.getState().saveTab();
        }
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);

    const modelsMap = modelsRef.current;
    const viewStatesMap = viewStatesRef.current;

    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
      cursorSub.dispose();
      changeSub.dispose();
      editor.setModel(null);
      editor.dispose();
      editorRef.current = null;
      attachedPathRef.current = null;
      for (const model of modelsMap.values()) {
        model.dispose();
      }
      modelsMap.clear();
      viewStatesMap.clear();
    };
  }, []);

  // Dispose Monaco models for tabs that were closed or renamed away
  useEffect(() => {
    const openSet = new Set(openTabs);
    for (const [relPath, model] of modelsRef.current.entries()) {
      if (!openSet.has(relPath)) {
        if (attachedPathRef.current === relPath) {
          editorRef.current?.setModel(null);
          attachedPathRef.current = null;
        }
        model.dispose();
        modelsRef.current.delete(relPath);
        viewStatesRef.current.delete(relPath);
      }
    }
  }, [openTabs]);

  // Sync non-dirty models when external disk changes reload tab content
  useEffect(() => {
    for (const relPath of openTabs) {
      const tab = tabsByPath[relPath];
      const model = modelsRef.current.get(relPath);
      if (!tab || !model || tab.isBinary || tab.tooLarge) continue;
      if (!tab.isDirty && model.getValue() !== tab.draftContent) {
        suppressChangeRef.current = true;
        model.setValue(tab.draftContent);
        suppressChangeRef.current = false;
      }
    }
  }, [openTabs, tabsByPath]);

  // Attach active tab's persistent ITextModel and restore its cursor/scroll view state
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;

    const prevPath = attachedPathRef.current;
    if (prevPath && prevPath !== activeTabPath) {
      viewStatesRef.current.set(prevPath, editor.saveViewState());
    }

    if (!activeTab || activeTab.isBinary || activeTab.tooLarge) {
      if (editor.getModel() !== null) {
        editor.setModel(null);
      }
      attachedPathRef.current = null;
      return;
    }

    let model = modelsRef.current.get(activeTab.relPath);
    if (!model || model.isDisposed()) {
      const uri = toModelUri(monaco, activeTab.relPath);
      const existingByUri = monaco.editor.getModel(uri);
      if (existingByUri && !existingByUri.isDisposed()) {
        existingByUri.dispose();
      }
      const lang = inferMonacoLanguage(activeTab.relPath);
      model = monaco.editor.createModel(activeTab.draftContent, lang, uri);
      modelsRef.current.set(activeTab.relPath, model);
    }

    if (editor.getModel() !== model) {
      attachedPathRef.current = activeTab.relPath;
      editor.setModel(model);
      const savedView = viewStatesRef.current.get(activeTab.relPath);
      if (savedView) {
        editor.restoreViewState(savedView);
      }
      editor.focus();
      const pos = editor.getPosition();
      if (pos) {
        setCursorPos({ line: pos.lineNumber, column: pos.column });
      }
    }
  }, [activeTab, activeTabPath]);

  const showNotice = Boolean(activeTab && (activeTab.isBinary || activeTab.tooLarge));

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[#0f1117]">
      <EditorTabs />

      {activeTab && (
        <div className="flex h-7 items-center justify-between border-b border-slate-800/70 bg-[#10131b] px-3 text-[11px] text-slate-400">
          <div className="flex items-center gap-1.5 truncate font-mono">
            {activeTab.relPath.split("/").map((part, idx, arr) => (
              <span key={arr.slice(0, idx + 1).join("/")} className="flex items-center gap-1.5">
                {idx > 0 && <span className="text-slate-600">/</span>}
                <span className={idx === arr.length - 1 ? "text-slate-200" : "text-slate-500"}>
                  {part}
                </span>
              </span>
            ))}
            {activeTab.deletedExternally && (
              <span className="ml-2 rounded bg-rose-950 px-1.5 py-0.5 text-[10px] text-rose-300">
                磁盘文件已删除
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {!showNotice && (
              <span>
                Ln {cursorPos.line}, Col {cursorPos.column}
              </span>
            )}
            <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-300">
              {inferMonacoLanguage(activeTab.relPath)}
            </span>
            <button
              type="button"
              disabled={
                (!activeTab.isDirty && !activeTab.deletedExternally) ||
                activeTab.isSaving ||
                showNotice
              }
              onClick={() => void saveTab(activeTab.relPath)}
              className="rounded bg-sky-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
            >
              {activeTab.isSaving
                ? "Saving..."
                : activeTab.isDirty || activeTab.deletedExternally
                  ? "Save (Ctrl+S)"
                  : "Saved"}
            </button>
          </div>
        </div>
      )}

      <div className="relative flex-1 overflow-hidden">
        <div
          ref={containerRef}
          className={`h-full w-full ${!activeTab || showNotice ? "hidden" : "block"}`}
        />

        {!activeTab && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-slate-400">
            <p className="text-sm font-medium text-slate-200">
              {workspace ? `已打开工作区: ${workspace.name}` : "欢迎使用 Pi-Code Desktop"}
            </p>
            <p className="max-w-md text-xs text-slate-500">
              {workspace
                ? "点击左侧文件树打开多个标签页并独立编辑，按 Ctrl+S 保存当前文件。"
                : "打开本地项目文件夹以浏览文件树并开始编码。"}
            </p>
            {!workspace && (
              <button
                type="button"
                onClick={() => void openWorkspaceDialog()}
                className="mt-1 rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
              >
                打开本地文件夹
              </button>
            )}
          </div>
        )}

        {showNotice && activeTab && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <p className="text-sm font-medium text-slate-200">{activeTab.relPath}</p>
            <p>
              {activeTab.tooLarge
                ? `文件体积过大 (${(activeTab.size / 1024 / 1024).toFixed(2)} MB)，暂不支持直接在编辑器打开。`
                : "检测到二进制文件，已跳过文本渲染。"}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
