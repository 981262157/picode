import { isSameNormalizedPath } from "@picode/protocol";
import type * as Monaco from "monaco-editor";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../i18n";
import { ensureMonacoSetup } from "../../monaco-setup";
import { useChangeSetStore } from "../../stores/changeset-store";
import { useDiagnosticsStore } from "../../stores/diagnostics-store";
import { usePreviewStore } from "../../stores/preview-store";
import { useRunStore } from "../../stores/run-store";
import { useSettingsStore } from "../../stores/settings-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { PreviewPane } from "../preview/PreviewPane";
import { DiffReviewPane } from "./DiffReviewPane";
import { applyDiagnosticsMarkersToModels } from "./diagnostics-markers";
import { EditorTabs } from "./EditorTabs";
import { InlineEditWidget } from "./InlineEditWidget";
import { extractMonacoInlineContext, type InlineEditContextSlice } from "./inline-edit";
import { inferMonacoLanguage } from "./language-map";
import {
  LspDocumentSyncManager,
  registerMonacoLspProviders,
  toWorkspaceModelUri,
} from "./lsp-providers";

interface ActiveInlineEditSession {
  relPath: string;
  slice: InlineEditContextSlice;
  loading: boolean;
  replacementText: string | null;
  errorMessage: string | null;
}

export function CodeEditorPane() {
  const t = useI18n();
  const theme = useSettingsStore((s) => s.theme);
  const previewOpen = usePreviewStore((s) => s.snapshot.open);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const modelsRef = useRef<Map<string, Monaco.editor.ITextModel>>(new Map());
  const modelSubsRef = useRef<Map<string, Monaco.IDisposable>>(new Map());
  const viewStatesRef = useRef<Map<string, Monaco.editor.ICodeEditorViewState | null>>(new Map());
  const attachedPathRef = useRef<string | null>(null);
  const suppressChangeRef = useRef(false);
  const lspSyncRef = useRef<LspDocumentSyncManager | null>(null);

  const workspace = useWorkspaceStore((s) => s.workspace);
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const tabsByPath = useWorkspaceStore((s) => s.tabsByPath);
  const activeTabPath = useWorkspaceStore((s) => s.activeTabPath);
  const pendingReveal = useWorkspaceStore((s) => s.pendingReveal);
  const clearPendingReveal = useWorkspaceStore((s) => s.clearPendingReveal);
  const saveTab = useWorkspaceStore((s) => s.saveTab);
  const openWorkspaceDialog = useWorkspaceStore((s) => s.openWorkspaceDialog);
  const diagnosticsSnapshot = useDiagnosticsStore((s) => s.snapshot);
  const activeDiffRelPath = useChangeSetStore((s) => s.activeDiffRelPath);
  const changeSetFiles = useChangeSetStore((s) => s.snapshot.files);
  const [activeMarkerCount, setActiveMarkerCount] = useState(0);

  const activeTab = activeTabPath ? (tabsByPath[activeTabPath] ?? null) : null;
  const activeDiffEntry = activeDiffRelPath
    ? (changeSetFiles.find((file) => isSameNormalizedPath(file.relPath, activeDiffRelPath)) ?? null)
    : null;

  const [inlineSession, setInlineSession] = useState<ActiveInlineEditSession | null>(null);
  const [inlinePortalEl, setInlinePortalEl] = useState<HTMLDivElement | null>(null);
  const inlineDecorationsRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);

  const openInlineEditSession = useCallback(() => {
    const editor = editorRef.current;
    const relPath = attachedPathRef.current;
    const model = editor?.getModel();
    if (!editor || !relPath || !model) return;
    const slice = extractMonacoInlineContext(model, editor.getSelection(), 50);
    setInlineSession({
      relPath,
      slice,
      loading: false,
      replacementText: null,
      errorMessage: null,
    });
  }, []);

  const closeInlineEditSession = useCallback(() => {
    setInlineSession(null);
    inlineDecorationsRef.current?.clear();
    editorRef.current?.focus();
  }, []);

  const handleGenerateInlineEdit = useCallback(
    async (instruction: string) => {
      if (!inlineSession) return;
      const diagnostics = useDiagnosticsStore
        .getState()
        .snapshot.items.filter((item) => isSameNormalizedPath(item.file, inlineSession.relPath))
        .map(
          (item) => `${item.file}:${item.line}:${item.column} [${item.severity}] ${item.message}`,
        );

      setInlineSession((prev) => (prev ? { ...prev, loading: true, errorMessage: null } : null));
      try {
        const res = await window.picodeBridge.runInlineEdit({
          relPath: inlineSession.relPath,
          instruction,
          selectionText: inlineSession.slice.selectionText,
          prefixContext: inlineSession.slice.prefixContext,
          suffixContext: inlineSession.slice.suffixContext,
          startLine: inlineSession.slice.startLine,
          endLine: inlineSession.slice.endLine,
          fileDiagnostics: diagnostics,
        });
        setInlineSession((prev) =>
          prev
            ? {
                ...prev,
                loading: false,
                replacementText: res.replacementText,
              }
            : null,
        );
      } catch (err) {
        setInlineSession((prev) =>
          prev
            ? {
                ...prev,
                loading: false,
                errorMessage: err instanceof Error ? err.message : String(err),
              }
            : null,
        );
      }
    },
    [inlineSession],
  );

  const handleAcceptInlineEdit = useCallback(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model || !inlineSession || inlineSession.replacementText === null) {
      return;
    }
    const { startLine, startColumn, endLine, endColumn } = inlineSession.slice;
    const range = new monaco.Range(startLine, startColumn, endLine, endColumn);
    editor.pushUndoStop();
    editor.executeEdits("picode-inline-edit", [
      {
        range,
        text: inlineSession.replacementText,
        forceMoveMarkers: true,
      },
    ]);
    editor.pushUndoStop();
    closeInlineEditSession();
  }, [closeInlineEditSession, inlineSession]);

  useEffect(() => {
    const monaco = ensureMonacoSetup();
    monacoRef.current = monaco;
    const el = containerRef.current;
    if (!el) return;

    const editor = monaco.editor.create(el, {
      model: null,
      theme: useSettingsStore.getState().theme === "light" ? "picode-light" : "picode-dark",
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      tabSize: 2,
      scrollBeyondLastLine: false,
    });
    editorRef.current = editor;

    const lspSync = new LspDocumentSyncManager(window.picodeBridge);
    lspSyncRef.current = lspSync;
    const lspProvidersDisposable = registerMonacoLspProviders(
      monaco,
      window.picodeBridge,
      lspSync,
      (relPath, line, column) => useWorkspaceStore.getState().revealLocation(relPath, line, column),
    );

    const changeSub = editor.onDidChangeModelContent(() => {
      if (suppressChangeRef.current) return;
      const currentPath = attachedPathRef.current;
      if (!currentPath) return;
      useWorkspaceStore.getState().updateTabDraft(currentPath, editor.getValue());
    });

    const cursorSub = editor.onDidChangeCursorPosition((e) => {
      useWorkspaceStore.getState().setCursorPos(e.position.lineNumber, e.position.column);
    });

    const selectionSub = editor.onDidChangeCursorSelection((e) => {
      const model = editor.getModel();
      const relPath = attachedPathRef.current;
      if (!model || !relPath || e.selection.isEmpty()) {
        useWorkspaceStore.getState().setActiveSelection(null, null);
        return;
      }
      const selected = model.getValueInRange(e.selection);
      if (!selected.trim()) {
        useWorkspaceStore.getState().setActiveSelection(null, null);
        return;
      }
      useWorkspaceStore.getState().setActiveSelection(selected, {
        relPath,
        startLine: e.selection.startLineNumber,
        endLine: e.selection.endLineNumber,
      });
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      void useWorkspaceStore.getState().saveTab();
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS, () => {
      void useWorkspaceStore.getState().saveAllTabs();
    });

    editor.addCommand(monaco.KeyCode.F5, () => {
      void useRunStore.getState().runDefaultTarget();
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.F5, () => {
      void useRunStore.getState().runDefaultTarget();
    });

    editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F5, () => {
      void useRunStore.getState().stopRun();
    });

    const onInlineEditShortcut = () => {
      const currentRelPath = attachedPathRef.current;
      const model = editor.getModel();
      if (!currentRelPath || !model) return;
      const slice = extractMonacoInlineContext(model, editor.getSelection(), 50);
      setInlineSession({
        relPath: currentRelPath,
        slice,
        loading: false,
        replacementText: null,
        errorMessage: null,
      });
    };

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, onInlineEditShortcut);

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
    const modelSubsMap = modelSubsRef.current;
    const viewStatesMap = viewStatesRef.current;

    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
      inlineDecorationsRef.current?.clear();
      inlineDecorationsRef.current = null;
      lspProvidersDisposable.dispose();
      lspSync.dispose();
      lspSyncRef.current = null;
      selectionSub.dispose();
      cursorSub.dispose();
      changeSub.dispose();
      editor.setModel(null);
      editor.dispose();
      editorRef.current = null;
      attachedPathRef.current = null;
      for (const sub of modelSubsMap.values()) {
        sub.dispose();
      }
      modelSubsMap.clear();
      for (const model of modelsMap.values()) {
        model.dispose();
      }
      modelsMap.clear();
      viewStatesMap.clear();
    };
  }, []);

  // Reset tracked models and LSP sync timers when switching workspaces
  useEffect(() => {
    const workspaceRoot = workspace?.rootPath ?? null;
    if (workspaceRoot === null) {
      lspSyncRef.current?.reset();
      return;
    }
    return () => {
      lspSyncRef.current?.reset();
      for (const sub of modelSubsRef.current.values()) {
        sub.dispose();
      }
      modelSubsRef.current.clear();
      if (attachedPathRef.current) {
        editorRef.current?.setModel(null);
        attachedPathRef.current = null;
      }
      for (const model of modelsRef.current.values()) {
        model.dispose();
      }
      modelsRef.current.clear();
      viewStatesRef.current.clear();
    };
  }, [workspace?.rootPath]);

  // Dispose Monaco models and close LSP documents for tabs that were closed or renamed away
  useEffect(() => {
    const openSet = new Set(openTabs);
    for (const [relPath, model] of modelsRef.current.entries()) {
      if (!openSet.has(relPath)) {
        if (attachedPathRef.current === relPath) {
          editorRef.current?.setModel(null);
          attachedPathRef.current = null;
        }
        modelSubsRef.current.get(relPath)?.dispose();
        modelSubsRef.current.delete(relPath);
        lspSyncRef.current?.closeDocument(relPath);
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
      const uri = toWorkspaceModelUri(monaco, activeTab.relPath);
      const existingByUri = monaco.editor.getModel(uri);
      if (existingByUri && !existingByUri.isDisposed()) {
        existingByUri.dispose();
      }
      const lang = inferMonacoLanguage(activeTab.relPath);
      model = monaco.editor.createModel(activeTab.draftContent, lang, uri);
      modelsRef.current.set(activeTab.relPath, model);

      const trackedRelPath = activeTab.relPath;
      const trackedModel = model;
      modelSubsRef.current.get(trackedRelPath)?.dispose();
      modelSubsRef.current.set(
        trackedRelPath,
        trackedModel.onDidChangeContent(() => {
          lspSyncRef.current?.scheduleChange(
            trackedRelPath,
            trackedModel.getVersionId(),
            trackedModel.getValue(),
          );
        }),
      );
      lspSyncRef.current?.openDocument(
        trackedRelPath,
        trackedModel.getVersionId(),
        trackedModel.getValue(),
      );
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
        useWorkspaceStore.getState().setCursorPos(pos.lineNumber, pos.column);
      }
    }
  }, [activeTab, activeTabPath]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (monaco) {
      monaco.editor.setTheme(theme === "light" ? "picode-light" : "picode-dark");
    }
  }, [theme]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    const count = applyDiagnosticsMarkersToModels(
      monaco,
      modelsRef.current,
      workspace?.rootPath ?? null,
      diagnosticsSnapshot,
      activeTabPath,
    );
    setActiveMarkerCount(count);
  }, [diagnosticsSnapshot, workspace?.rootPath, activeTabPath]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || !inlineSession) {
      inlineDecorationsRef.current?.clear();
      setInlinePortalEl(null);
      return;
    }

    if (
      !inlineSession.relPath ||
      !activeTabPath ||
      !isSameNormalizedPath(inlineSession.relPath, activeTabPath)
    ) {
      inlineDecorationsRef.current?.clear();
      setInlinePortalEl(null);
      return;
    }

    const domNode = document.createElement("div");
    domNode.style.zIndex = "50";
    setInlinePortalEl(domNode);

    const widget: Monaco.editor.IContentWidget = {
      getId: () => "picode.inlineEdit.widget",
      getDomNode: () => domNode,
      getPosition: () => ({
        position: {
          lineNumber: inlineSession.slice.endLine,
          column: 1,
        },
        preference: [
          monaco.editor.ContentWidgetPositionPreference.BELOW,
          monaco.editor.ContentWidgetPositionPreference.ABOVE,
        ],
      }),
    };

    editor.addContentWidget(widget);
    if (!inlineDecorationsRef.current) {
      inlineDecorationsRef.current = editor.createDecorationsCollection();
    }
    inlineDecorationsRef.current.set([
      {
        range: new monaco.Range(inlineSession.slice.startLine, 1, inlineSession.slice.endLine, 1),
        options: {
          isWholeLine: true,
          className: "pc-inline-edit-target",
        },
      },
    ]);

    return () => {
      editor.removeContentWidget(widget);
      inlineDecorationsRef.current?.clear();
    };
  }, [activeTabPath, inlineSession]);

  useEffect(() => {
    if (!inlineSession) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeInlineEditSession();
      } else if (
        e.key === "Tab" &&
        inlineSession.replacementText !== null &&
        !inlineSession.loading
      ) {
        e.preventDefault();
        handleAcceptInlineEdit();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [closeInlineEditSession, handleAcceptInlineEdit, inlineSession]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !pendingReveal || !activeTabPath) return;
    if (!isSameNormalizedPath(activeTabPath, pendingReveal.relPath)) return;

    const model = editor.getModel();
    if (!model || model.isDisposed()) return;

    const lineNumber = Math.max(1, Math.min(pendingReveal.line, model.getLineCount()));
    const column = Math.max(1, Math.min(pendingReveal.column, model.getLineMaxColumn(lineNumber)));

    editor.setPosition({ lineNumber, column });
    editor.revealPositionInCenter({ lineNumber, column });
    editor.focus();
    useWorkspaceStore.getState().setCursorPos(lineNumber, column);
    clearPendingReveal();
  }, [pendingReveal, activeTabPath, clearPendingReveal]);

  const showNotice = Boolean(activeTab && (activeTab.isBinary || activeTab.tooLarge));

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[var(--pc-bg-editor)]">
      <EditorTabs />

      {activeTab && !activeDiffEntry && (
        <div className="flex h-6 items-center justify-between border-b border-[var(--pc-border)] bg-[var(--pc-bg-editor)] px-3 text-[11px] text-[var(--pc-text-muted)]">
          <div className="flex items-center gap-1.5 truncate font-mono">
            {activeTab.relPath.split("/").map((part, idx, arr) => (
              <span key={arr.slice(0, idx + 1).join("/")} className="flex items-center gap-1.5">
                {idx > 0 && <span className="text-[var(--pc-text-muted)]">/</span>}
                <span
                  className={
                    idx === arr.length - 1 ? "text-[var(--pc-text)]" : "text-[var(--pc-text-muted)]"
                  }
                >
                  {part}
                </span>
              </span>
            ))}
            {activeTab.deletedExternally && (
              <span className="ml-2 rounded-[2px] bg-[var(--pc-danger-bg)] px-1.5 py-0.5 text-[10px] text-[var(--pc-danger-text)]">
                {t.editor.deletedOnDisk}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-testid="inline-edit-trigger-btn"
              onClick={openInlineEditSession}
              className="rounded-[2px] border border-[var(--pc-border-strong)] px-2 py-0.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
            >
              {t.editor.inlineEditShortcut}
            </button>
            <button
              type="button"
              data-testid="save-tab-btn"
              disabled={
                (!activeTab.isDirty && !activeTab.deletedExternally) ||
                activeTab.isSaving ||
                showNotice
              }
              onClick={() => void saveTab(activeTab.relPath)}
              className="rounded-[2px] bg-[var(--pc-accent)] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:cursor-not-allowed disabled:bg-transparent disabled:text-[var(--pc-text-muted)]"
            >
              {activeTab.isSaving
                ? t.editor.saving
                : activeTab.isDirty || activeTab.deletedExternally
                  ? `${t.editor.save} (Ctrl+S)`
                  : t.editor.saved}
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          {activeDiffEntry && <DiffReviewPane entry={activeDiffEntry} />}

          <div
            ref={containerRef}
            data-active-markers={activeMarkerCount}
            className={`h-full w-full ${
              activeDiffEntry || !activeTab || showNotice ? "hidden" : "block"
            }`}
          />

          {!activeDiffEntry && !activeTab && (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <p className="text-sm font-medium text-[var(--pc-text-bright)]">
                {workspace
                  ? `${t.editor.welcomeWorkspacePrefix} ${workspace.name}`
                  : t.editor.welcomeTitle}
              </p>
              <p className="max-w-md text-xs text-[var(--pc-text-muted)]">
                {workspace
                  ? t.editor.welcomeSubtitleHasWorkspace
                  : t.editor.welcomeSubtitleNoWorkspace}
              </p>
              {!workspace && (
                <button
                  type="button"
                  onClick={() => void openWorkspaceDialog()}
                  className="mt-1 rounded-[2px] bg-[var(--pc-accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--pc-accent-hover)]"
                >
                  {t.explorer.openFolderButton}
                </button>
              )}
            </div>
          )}

          {!activeDiffEntry && showNotice && activeTab && (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-[var(--pc-text-muted)]">
              <p className="text-sm font-medium text-[var(--pc-text)]">{activeTab.relPath}</p>
              <p>
                {activeTab.tooLarge
                  ? t.editor.tooLargeNotice((activeTab.size / 1024 / 1024).toFixed(2))
                  : t.editor.binaryNotice}
              </p>
            </div>
          )}
        </div>

        {previewOpen && (
          <div className="flex min-h-0 w-[46%] min-w-[320px] max-w-[65%] shrink-0">
            <PreviewPane />
          </div>
        )}
      </div>
      {inlinePortalEl &&
        inlineSession &&
        createPortal(
          <InlineEditWidget
            relPath={inlineSession.relPath}
            startLine={inlineSession.slice.startLine}
            endLine={inlineSession.slice.endLine}
            originalText={inlineSession.slice.selectionText}
            replacementText={inlineSession.replacementText}
            loading={inlineSession.loading}
            errorMessage={inlineSession.errorMessage}
            onGenerate={(inst) => void handleGenerateInlineEdit(inst)}
            onAccept={handleAcceptInlineEdit}
            onCancel={closeInlineEditSession}
          />,
          inlinePortalEl,
        )}
    </div>
  );
}
