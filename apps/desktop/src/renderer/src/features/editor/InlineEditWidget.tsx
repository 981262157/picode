import { Check, Loader2, Sparkles, X } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { computeInlineDiffLines } from "./inline-edit";

interface InlineEditWidgetProps {
  relPath: string;
  startLine: number;
  endLine: number;
  originalText: string;
  replacementText: string | null;
  loading: boolean;
  errorMessage: string | null;
  onGenerate: (instruction: string) => void;
  onAccept: () => void;
  onCancel: () => void;
}

export function InlineEditWidget({
  relPath,
  startLine,
  endLine,
  originalText,
  replacementText,
  loading,
  errorMessage,
  onGenerate,
  onAccept,
  onCancel,
}: InlineEditWidgetProps) {
  const t = useI18n();
  const [instruction, setInstruction] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = instruction.trim();
    if (!trimmed || loading) return;
    onGenerate(trimmed);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key === "Tab" && replacementText !== null && !loading) {
      e.preventDefault();
      e.stopPropagation();
      onAccept();
    }
  };

  const diffLines =
    replacementText !== null ? computeInlineDiffLines(originalText, replacementText) : [];

  return (
    <div
      data-testid="inline-edit-widget"
      className="w-[460px] max-w-[85vw] rounded-[6px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-sidebar)] p-2.5 text-xs shadow-2xl"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] text-[var(--pc-text-muted)]">
        <span className="flex items-center gap-1 font-medium text-[var(--pc-text-bright)]">
          <Sparkles className="h-3 w-3 text-[var(--pc-accent)]" />
          <span>{t.editor.inlineEditTitle}</span>
        </span>
        <span className="truncate font-mono">
          {relPath}:{startLine === endLine ? startLine : `${startLine}-${endLine}`}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          type="text"
          data-testid="inline-edit-input"
          value={instruction}
          disabled={loading}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t.editor.inlineEditPlaceholder}
          className="min-w-0 flex-1 rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
        />
        <button
          type="submit"
          data-testid="inline-edit-generate-btn"
          disabled={loading || !instruction.trim()}
          className="flex shrink-0 items-center gap-1 rounded-[3px] bg-[var(--pc-accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:opacity-40"
        >
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
          <span>{loading ? t.editor.inlineEditGenerating : t.editor.inlineEditGenerate}</span>
        </button>
        <button
          type="button"
          data-testid="inline-edit-cancel-btn"
          title={t.editor.inlineEditDiscard}
          onClick={onCancel}
          className="rounded-[3px] border border-[var(--pc-border-strong)] p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </form>

      {errorMessage && (
        <div className="mt-1.5 rounded-[3px] border border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] px-2 py-1 text-[11px] text-[var(--pc-danger-text)]">
          {errorMessage}
        </div>
      )}

      {replacementText !== null && !loading && (
        <div data-testid="inline-edit-preview" className="mt-2 space-y-2">
          <div className="max-h-48 overflow-auto rounded-[4px] border border-[var(--pc-border)] bg-[var(--pc-bg-editor)] py-1 font-mono text-[11px] leading-relaxed">
            {diffLines.map((line) => (
              <div
                key={line.id}
                className={`px-2 whitespace-pre ${
                  line.kind === "del"
                    ? "bg-red-500/15 text-red-300"
                    : line.kind === "add"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "text-[var(--pc-text-muted)]"
                }`}
              >
                <span className="mr-2 inline-block w-2 select-none opacity-75">
                  {line.kind === "del" ? "-" : line.kind === "add" ? "+" : " "}
                </span>
                {line.text || " "}
              </div>
            ))}
          </div>

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-[3px] border border-[var(--pc-border-strong)] px-2 py-0.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
            >
              {t.editor.inlineEditDiscard}
            </button>
            <button
              type="button"
              data-testid="inline-edit-accept-btn"
              onClick={onAccept}
              className="flex items-center gap-1 rounded-[3px] bg-[var(--pc-accent)] px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-[var(--pc-accent-hover)]"
            >
              <Check className="h-3 w-3" />
              <span>{t.editor.inlineEditAccept}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
