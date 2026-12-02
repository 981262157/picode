import { Check, Copy } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useI18n } from "../../i18n";

interface TextLineItem {
  id: string;
  raw: string;
}

interface MarkdownBlock {
  id: string;
  kind: "code" | "text";
  lang: string;
  content: string;
  lines: TextLineItem[];
}

function splitMarkdownBlocks(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const rawLines = source.split("\n");
  let inCode = false;
  let codeLang = "";
  let codeLines: string[] = [];
  let textLines: string[] = [];
  let blockSeq = 0;

  const pushTextBlock = () => {
    if (textLines.length === 0) return;
    const prefix = `blk-${blockSeq++}`;
    blocks.push({
      id: prefix,
      kind: "text",
      lang: "",
      content: textLines.join("\n"),
      lines: textLines.map((raw, idx) => ({ id: `${prefix}-line-${idx}`, raw })),
    });
    textLines = [];
  };

  for (const line of rawLines) {
    const trimmed = line.trimStart();
    if (!inCode && trimmed.startsWith("```")) {
      pushTextBlock();
      inCode = true;
      codeLang = trimmed.slice(3).trim();
      codeLines = [];
    } else if (inCode && trimmed.startsWith("```")) {
      blocks.push({
        id: `blk-${blockSeq++}`,
        kind: "code",
        lang: codeLang,
        content: codeLines.join("\n"),
        lines: [],
      });
      inCode = false;
      codeLang = "";
      codeLines = [];
    } else if (inCode) {
      codeLines.push(line);
    } else {
      textLines.push(line);
    }
  }

  if (inCode && codeLines.length > 0) {
    blocks.push({
      id: `blk-${blockSeq++}`,
      kind: "code",
      lang: codeLang,
      content: codeLines.join("\n"),
      lines: [],
    });
  }
  pushTextBlock();

  return blocks;
}

function renderInlineSegments(line: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIdx = 0;
  let keyIdx = 0;

  for (const match of line.matchAll(tokenRegex)) {
    const start = match.index ?? 0;
    if (start > lastIdx) {
      nodes.push(line.slice(lastIdx, start));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`c-${keyIdx++}`}
          className="rounded bg-[var(--pc-bg-surface)] px-1 py-0.5 font-mono text-[11px] text-[var(--pc-text-bright)]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-[var(--pc-text-bright)]">
          {token.slice(2, -2)}
        </strong>,
      );
    }
    lastIdx = start + token.length;
  }

  if (lastIdx < line.length) {
    nodes.push(line.slice(lastIdx));
  }
  return nodes;
}

function CodeFenceBlock({ lang, content }: { lang: string; content: string }) {
  const t = useI18n();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="my-2 overflow-hidden rounded-[4px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-sidebar)]">
      <div className="flex items-center justify-between border-b border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-2.5 py-1 text-[10px] text-[var(--pc-text-muted)]">
        <span className="font-mono uppercase">{lang || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
        >
          {copied ? (
            <Check className="h-3 w-3 text-[var(--pc-success)]" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
          <span>{copied ? t.chat.copiedCode : t.chat.copyCode}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-[var(--pc-text-bright)]">
        <code>{content}</code>
      </pre>
    </div>
  );
}

export function MarkdownView({ content }: { content: string }) {
  const blocks = useMemo(() => splitMarkdownBlocks(content), [content]);

  return (
    <div className="space-y-1.5 text-xs leading-relaxed break-words">
      {blocks.map((block) => {
        if (block.kind === "code") {
          return <CodeFenceBlock key={block.id} lang={block.lang} content={block.content} />;
        }

        return (
          <div key={block.id} className="space-y-1">
            {block.lines.map(({ id, raw }) => {
              const trimmed = raw.trim();
              if (!trimmed) {
                return <div key={id} className="h-1" />;
              }
              if (trimmed.startsWith("### ")) {
                return (
                  <h4 key={id} className="pt-1 text-xs font-semibold text-[var(--pc-text-bright)]">
                    {renderInlineSegments(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith("## ") || trimmed.startsWith("# ")) {
                const headingText = trimmed.startsWith("## ") ? trimmed.slice(3) : trimmed.slice(2);
                return (
                  <h3
                    key={id}
                    className="pt-1 text-[13px] font-semibold text-[var(--pc-text-bright)]"
                  >
                    {renderInlineSegments(headingText)}
                  </h3>
                );
              }
              if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
                return (
                  <div key={id} className="flex gap-1.5 pl-1">
                    <span className="text-[var(--pc-text-muted)]">•</span>
                    <span className="min-w-0 flex-1">{renderInlineSegments(trimmed.slice(2))}</span>
                  </div>
                );
              }
              return <p key={id}>{renderInlineSegments(raw)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}
