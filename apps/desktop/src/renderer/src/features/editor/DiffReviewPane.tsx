import type { FileChangeEntry } from "@picode/protocol";
import { Check, RotateCcw, X } from "lucide-react";
import type * as Monaco from "monaco-editor";
import { useEffect, useRef } from "react";
import { useI18n } from "../../i18n";
import { ensureMonacoSetup } from "../../monaco-setup";
import { useChangeSetStore } from "../../stores/changeset-store";
import { useSettingsStore } from "../../stores/settings-store";
import { inferMonacoLanguage } from "./language-map";

interface DiffReviewPaneProps {
  entry: FileChangeEntry;
}

export function DiffReviewPane({ entry }: DiffReviewPaneProps) {
  const t = useI18n();
  const theme = useSettingsStore((s) => s.theme);
  const busy = useChangeSetStore((s) => s.busy);
  const files = useChangeSetStore((s) => s.snapshot.files);
  const acceptFile = useChangeSetStore((s) => s.acceptFile);
  const rejectFile = useChangeSetStore((s) => s.rejectFile);
  const rollbackAll = useChangeSetStore((s) => s.rollbackAll);
  const closeDiffReview = useChangeSetStore((s) => s.closeDiffReview);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const diffEditorRef = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const modelsRef = useRef<{
    original: Monaco.editor.ITextModel;
    modified: Monaco.editor.ITextModel;
  } | null>(null);
  const modelSeqRef = useRef(0);

  useEffect(() => {
    const monaco = ensureMonacoSetup();
    monacoRef.current = monaco;
    const el = containerRef.current;
    if (!el) return;

    const diffEditor = monaco.editor.createDiffEditor(el, {
      theme: useSettingsStore.getState().theme === "light" ? "picode-light" : "picode-dark",
      readOnly: true,
      renderSideBySide: true,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      scrollBeyondLastLine: false,
    });
    diffEditorRef.current = diffEditor;

    return () => {
      const pair = modelsRef.current;
      modelsRef.current = null;
      diffEditor.setModel(null);
      diffEditor.dispose();
      diffEditorRef.current = null;
      pair?.original.dispose();
      pair?.modified.dispose();
    };
  }, []);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (monaco) {
      monaco.editor.setTheme(theme === "light" ? "picode-light" : "picode-dark");
    }
  }, [theme]);

  useEffect(() => {
    const monaco = monacoRef.current;
    const diffEditor = diffEditorRef.current;
    if (!monaco || !diffEditor) return;

    const prevPair = modelsRef.current;
    const lang = inferMonacoLanguage(entry.relPath);
    const seq = ++modelSeqRef.current;
    const encodedPath = encodeURI(entry.relPath);

    const original = monaco.editor.createModel(
      entry.beforeContent ?? "",
      lang,
      monaco.Uri.parse(`inmemory://picode-diff/original/${seq}/${encodedPath}`),
    );
    const modified = monaco.editor.createModel(
      entry.afterContent ?? "",
      lang,
      monaco.Uri.parse(`inmemory://picode-diff/modified/${seq}/${encodedPath}`),
    );

    modelsRef.current = { original, modified };
    diffEditor.setModel({ original, modified });

    if (prevPair) {
      prevPair.original.dispose();
      prevPair.modified.dispose();
    }
  }, [entry.relPath, entry.beforeContent, entry.afterContent]);

  const kindLabel =
    entry.changeKind === "created"
      ? t.changeset.createdKind
      : entry.changeKind === "deleted"
        ? t.changeset.deletedKind
        : t.changeset.modifiedKind;

  const statusLabel =
    entry.status === "accepted"
      ? t.changeset.acceptedBadge
      : entry.status === "rejected"
        ? t.changeset.rejectedBadge
        : t.changeset.pendingBadge;

  const canRollbackAny = files.some((f) => f.status !== "rejected");

  return (
    <div data-testid="diff-review-pane" className="flex h-full min-h-0 flex-1 flex-col">
      <div
        data-testid="diff-review-header"
        className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--pc-border)] bg-[var(--pc-bg-titlebar)] px-3 text-xs"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="rounded bg-[var(--pc-bg-active)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--pc-accent)]">
            {t.changeset.diffReviewTitle}
          </span>
          <span className="rounded bg-[var(--pc-bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--pc-text-muted)]">
            {kindLabel}
          </span>
          <span className="truncate font-mono text-[11px] text-[var(--pc-text-bright)]">
            {entry.relPath}
          </span>
          <span className="text-[10px] text-[var(--pc-text-muted)]">({statusLabel})</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {entry.status === "pending" && (
            <>
              <button
                type="button"
                data-testid="diff-accept-btn"
                disabled={busy}
                onClick={() => void acceptFile(entry.relPath)}
                className="flex items-center gap-1 rounded-[2px] bg-[var(--pc-accent)] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:opacity-40"
              >
                <Check className="h-3 w-3" />
                <span>{t.changeset.acceptFile}</span>
              </button>
              <button
                type="button"
                data-testid="diff-reject-btn"
                disabled={busy}
                onClick={() => void rejectFile(entry.relPath)}
                className="flex items-center gap-1 rounded-[2px] border border-[var(--pc-border-strong)] px-2 py-0.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] disabled:opacity-40"
              >
                <X className="h-3 w-3" />
                <span>{t.changeset.rejectFile}</span>
              </button>
            </>
          )}

          {canRollbackAny && (
            <button
              type="button"
              data-testid="diff-rollback-btn"
              disabled={busy}
              onClick={() => void rollbackAll()}
              className="flex items-center gap-1 rounded-[2px] bg-[var(--pc-danger-btn)] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[var(--pc-danger-btn-hover)] disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{t.changeset.rollbackAll}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="diff-close-btn"
            title={t.changeset.backToEditor}
            onClick={closeDiffReview}
            className="rounded-[2px] p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div ref={containerRef} data-testid="monaco-diff-editor" className="min-h-0 flex-1" />
    </div>
  );
}
