import type { SessionTreeSnapshot } from "@picode/protocol";
import { CornerDownRight, GitBranch, RefreshCw, Split, X } from "lucide-react";
import { useI18n } from "../../i18n";

interface SessionTreeDrawerProps {
  tree: SessionTreeSnapshot | null;
  disabled: boolean;
  onRefresh: () => void;
  onClose: () => void;
  onSwitch: (targetId: string) => void;
  onFork: (entryId: string) => void;
}

export function SessionTreeDrawer({
  tree,
  disabled,
  onRefresh,
  onClose,
  onSwitch,
  onFork,
}: SessionTreeDrawerProps) {
  const t = useI18n();
  const nodes = tree?.nodes ?? [];

  return (
    <div
      data-testid="session-tree-drawer"
      className="flex max-h-64 shrink-0 flex-col border-b border-[var(--pc-border)] bg-[var(--pc-bg-panel)] text-xs"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--pc-border)] px-3">
        <div className="flex items-center gap-1.5 font-medium text-[var(--pc-text-bright)]">
          <GitBranch className="h-3.5 w-3.5 text-[var(--pc-accent)]" />
          <span>{t.sessionTree.title}</span>
          {tree && (
            <span
              data-testid="session-branch-count"
              className="rounded-full bg-[var(--pc-bg-hover)] px-1.5 py-0 text-[10px] text-[var(--pc-text-muted)]"
            >
              {tree.branchCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title={t.sessionTree.refresh}
            onClick={onRefresh}
            className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
          <button
            type="button"
            data-testid="session-tree-close-btn"
            title={t.app.dismiss}
            onClick={onClose}
            className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {nodes.length === 0 ? (
          <div className="py-4 text-center text-[11px] text-[var(--pc-text-muted)]">
            {t.sessionTree.empty}
          </div>
        ) : (
          <div className="space-y-1">
            {nodes.map((node) => {
              const isCurrentLeaf = tree?.leafId === node.id;
              return (
                <div
                  key={node.id}
                  data-testid="session-tree-node"
                  data-entry-id={node.id}
                  data-role={node.role ?? node.entryType}
                  data-active={node.isOnActiveBranch ? "true" : "false"}
                  data-current-leaf={isCurrentLeaf ? "true" : "false"}
                  style={{ paddingLeft: `${Math.min(node.depth, 6) * 12 + 6}px` }}
                  className={`group flex items-center justify-between gap-2 rounded-[3px] border py-1 pr-1.5 text-[11px] ${
                    node.isOnActiveBranch
                      ? "border-[var(--pc-accent)]/50 bg-[var(--pc-accent)]/10 text-[var(--pc-text-bright)]"
                      : "border-[var(--pc-border)] bg-[var(--pc-bg-surface)] text-[var(--pc-text)]"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <CornerDownRight className="h-3 w-3 shrink-0 text-[var(--pc-text-muted)]" />
                    <span
                      className={`shrink-0 rounded-[2px] px-1 py-0 font-mono text-[9px] uppercase ${
                        node.role === "user"
                          ? "bg-[var(--pc-accent)]/20 text-[var(--pc-accent)]"
                          : "bg-[var(--pc-bg-hover)] text-[var(--pc-text-muted)]"
                      }`}
                    >
                      {node.role === "user"
                        ? "U"
                        : node.role === "assistant"
                          ? "AI"
                          : node.entryType}
                    </span>
                    <span className="truncate">{node.preview}</span>
                    {node.childCount > 1 && (
                      <span className="shrink-0 rounded bg-[var(--pc-warn-bg)] px-1 text-[9px] text-[var(--pc-warn-text)]">
                        {node.childCount}
                      </span>
                    )}
                    {isCurrentLeaf && (
                      <span className="shrink-0 rounded bg-[var(--pc-success)]/20 px-1 text-[9px] text-[var(--pc-success)]">
                        {t.sessionTree.activeLeaf}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {!isCurrentLeaf && (
                      <button
                        type="button"
                        data-testid="tree-switch-btn"
                        disabled={disabled}
                        onClick={() => onSwitch(node.id)}
                        className="rounded-[2px] border border-[var(--pc-border)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--pc-bg-hover)] disabled:opacity-40"
                      >
                        {t.sessionTree.switchBranch}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="tree-fork-btn"
                      title={t.sessionTree.forkTooltip}
                      disabled={disabled}
                      onClick={() => onFork(node.id)}
                      className="flex items-center gap-0.5 rounded-[2px] border border-[var(--pc-border)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--pc-bg-hover)] disabled:opacity-40"
                    >
                      <Split className="h-2.5 w-2.5" />
                      <span>{t.sessionTree.forkAction}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
