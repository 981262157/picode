import type * as Monaco from "monaco-editor";
import { useEffect, useRef } from "react";
import { ensureMonacoSetup } from "../../monaco-setup";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { inferMonacoLanguage } from "./language-map";

export function CodeEditorPane() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const suppressChangeRef = useRef(false);

  const activeFile = useWorkspaceStore((s) => s.activeFile);
  const draftContent = useWorkspaceStore((s) => s.draftContent);
  const isDirty = useWorkspaceStore((s) => s.isDirty);
  const isSaving = useWorkspaceStore((s) => s.isSaving);
  const updateDraft = useWorkspaceStore((s) => s.updateDraft);
  const saveActiveFile = useWorkspaceStore((s) => s.saveActiveFile);
  const openWorkspaceDialog = useWorkspaceStore((s) => s.openWorkspaceDialog);
  const workspace = useWorkspaceStore((s) => s.workspace);

  useEffect(() => {
    const monaco = ensureMonacoSetup();
    monacoRef.current = monaco;
    const el = containerRef.current;
    if (!el) return;

    const editor = monaco.editor.create(el, {
      value: "",
      language: "plaintext",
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
      updateDraft(editor.getValue());
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      void useWorkspaceStore.getState().saveActiveFile();
    });

    return () => {
      changeSub.dispose();
      editor.dispose();
      editorRef.current = null;
    };
  }, [updateDraft]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || !activeFile || activeFile.isBinary || activeFile.tooLarge) return;

    const model = editor.getModel();
    if (!model) return;

    const lang = inferMonacoLanguage(activeFile.relPath);
    monaco.editor.setModelLanguage(model, lang);

    if (editor.getValue() !== draftContent) {
      suppressChangeRef.current = true;
      editor.setValue(draftContent);
      suppressChangeRef.current = false;
    }
  }, [activeFile, draftContent]);

  const showNotice = Boolean(activeFile && (activeFile.isBinary || activeFile.tooLarge));

  return (
    <div className="flex h-full flex-1 flex-col bg-[#0f1117]">
      {activeFile && (
        <div className="flex h-9 items-center justify-between border-b border-slate-800 bg-[#131620] px-3 text-xs">
          <div className="flex items-center gap-2 truncate">
            <span className="truncate font-mono text-slate-200">{activeFile.relPath}</span>
            {isDirty && (
              <span
                className="h-2 w-2 rounded-full bg-amber-400"
                title="未保存修改 (Ctrl+S 保存)"
              />
            )}
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-400">
              {inferMonacoLanguage(activeFile.relPath)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isDirty || isSaving || showNotice}
              onClick={() => void saveActiveFile()}
              className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
            >
              {isSaving ? "Saving..." : isDirty ? "Save (Ctrl+S)" : "Saved"}
            </button>
          </div>
        </div>
      )}

      <div className="relative flex-1 overflow-hidden">
        <div
          ref={containerRef}
          className={`h-full w-full ${!activeFile || showNotice ? "hidden" : "block"}`}
        />

        {!activeFile && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-slate-400">
            <p className="text-sm font-medium text-slate-200">
              {workspace ? `已打开工作区: ${workspace.name}` : "欢迎使用 Pi-Code Desktop"}
            </p>
            <p className="max-w-md text-xs text-slate-500">
              {workspace
                ? "点击左侧文件树中的任意文件即可预览和编辑。"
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

        {showNotice && activeFile && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <p className="text-sm font-medium text-slate-200">{activeFile.relPath}</p>
            <p>
              {activeFile.tooLarge
                ? `文件体积过大 (${(activeFile.size / 1024 / 1024).toFixed(2)} MB)，暂不支持直接在编辑器打开。`
                : "检测到二进制文件，已跳过文本渲染。"}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
