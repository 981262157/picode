import type { FsEntry, FsEntryKind } from "@picode/protocol";
import {
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { useWorkspaceStore } from "../../stores/workspace-store";

type InlinePromptState =
  | { mode: "create"; parentRelPath: string; kind: FsEntryKind }
  | { mode: "rename"; relPath: string; initialValue: string }
  | null;

const EMPTY_ENTRIES: FsEntry[] = [];

function renderFileIcon(name: string) {
  const lower = name.toLowerCase();
  if (
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx") ||
    lower.endsWith(".js") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".json")
  ) {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#519aba]" />;
  }
  if (lower.endsWith(".md") || lower.endsWith(".txt")) {
    return <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />;
  }
  return <File className="h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />;
}

interface InlineInputRowProps {
  depth: number;
  initialValue?: string;
  placeholder: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

function InlineInputRow({
  depth,
  initialValue = "",
  placeholder,
  onSubmit,
  onCancel,
}: InlineInputRowProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) {
      onSubmit(value.trim());
    } else {
      onCancel();
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex items-center py-0.5 pr-2"
      style={{ paddingLeft: `${depth * 14 + 12}px` }}
    >
      <input
        ref={inputRef}
        value={value}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onBlur={onCancel}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
        className="w-full rounded-[2px] border border-[var(--pc-accent)] bg-[var(--pc-bg-input)] px-1.5 py-0.5 text-xs text-[var(--pc-text-bright)] outline-none"
      />
    </form>
  );
}

interface TreeNodeListProps {
  parentRelPath: string;
  depth: number;
  promptState: InlinePromptState;
  setPromptState: (next: InlinePromptState) => void;
}

function TreeNodeList({ parentRelPath, depth, promptState, setPromptState }: TreeNodeListProps) {
  const t = useI18n();
  const entries = useWorkspaceStore((s) => s.entriesByDir[parentRelPath] ?? EMPTY_ENTRIES);
  const expandedDirs = useWorkspaceStore((s) => s.expandedDirs);
  const activeRelPath = useWorkspaceStore((s) => s.activeTabPath);
  const toggleDir = useWorkspaceStore((s) => s.toggleDir);
  const openFile = useWorkspaceStore((s) => s.openFile);
  const createEntry = useWorkspaceStore((s) => s.createEntry);
  const renameEntry = useWorkspaceStore((s) => s.renameEntry);
  const deleteEntry = useWorkspaceStore((s) => s.deleteEntry);

  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const handleEntryClick = (entry: FsEntry) => {
    if (entry.kind === "directory") {
      void toggleDir(entry.relPath);
    } else {
      void openFile(entry.relPath);
    }
  };

  return (
    <div>
      {promptState?.mode === "create" && promptState.parentRelPath === parentRelPath && (
        <InlineInputRow
          depth={depth}
          placeholder={
            promptState.kind === "directory"
              ? t.explorer.newFolderPlaceholder
              : t.explorer.newFilePlaceholder
          }
          onSubmit={(name) => {
            setPromptState(null);
            void createEntry(parentRelPath, name, promptState.kind);
          }}
          onCancel={() => setPromptState(null)}
        />
      )}

      {entries.map((entry) => {
        const isDir = entry.kind === "directory";
        const isExpanded = Boolean(expandedDirs[entry.relPath]);
        const isSelected = activeRelPath === entry.relPath;
        const isRenaming = promptState?.mode === "rename" && promptState.relPath === entry.relPath;

        if (isRenaming) {
          return (
            <InlineInputRow
              key={entry.relPath}
              depth={depth}
              initialValue={entry.name}
              placeholder={t.explorer.renamePlaceholder}
              onSubmit={(newName) => {
                setPromptState(null);
                void renameEntry(entry.relPath, newName);
              }}
              onCancel={() => setPromptState(null)}
            />
          );
        }

        return (
          <div key={entry.relPath}>
            <div
              data-testid="file-tree-item"
              data-relpath={entry.relPath}
              className={`group flex items-center justify-between pr-2 text-xs select-none ${
                isSelected
                  ? "bg-[var(--pc-bg-selection)] text-[var(--pc-text-bright)]"
                  : entry.ignored
                    ? "text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)]"
                    : "text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
              }`}
              style={{ paddingLeft: `${depth * 14 + 8}px` }}
            >
              <button
                type="button"
                onClick={() => handleEntryClick(entry)}
                className="flex min-w-0 flex-1 items-center gap-1.5 py-[3px] text-left"
              >
                {isDir ? (
                  isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />
                  )
                ) : (
                  <span className="w-3.5 shrink-0" />
                )}

                {isDir ? (
                  isExpanded ? (
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#dcb67a]" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[#dcb67a]" />
                  )
                ) : (
                  renderFileIcon(entry.name)
                )}

                <span className="truncate">{entry.name}</span>
              </button>

              <div className="hidden items-center gap-0.5 group-hover:flex">
                {isDir && (
                  <>
                    <button
                      type="button"
                      title={t.explorer.newFileInside}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isExpanded) void toggleDir(entry.relPath);
                        setPromptState({
                          mode: "create",
                          parentRelPath: entry.relPath,
                          kind: "file",
                        });
                      }}
                      className="rounded p-0.5 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-active)] hover:text-[var(--pc-text-bright)]"
                    >
                      <FilePlus className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title={t.explorer.newFolderInside}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isExpanded) void toggleDir(entry.relPath);
                        setPromptState({
                          mode: "create",
                          parentRelPath: entry.relPath,
                          kind: "directory",
                        });
                      }}
                      className="rounded p-0.5 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-active)] hover:text-[var(--pc-text-bright)]"
                    >
                      <FolderPlus className="h-3 w-3" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  title={t.explorer.rename}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPromptState({
                      mode: "rename",
                      relPath: entry.relPath,
                      initialValue: entry.name,
                    });
                  }}
                  className="rounded p-0.5 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-active)] hover:text-[var(--pc-text-bright)]"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                {pendingDelete === entry.relPath ? (
                  <button
                    type="button"
                    title={t.explorer.confirmDeleteTitle}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDelete(null);
                      void deleteEntry(entry.relPath);
                    }}
                    onMouseLeave={() => setPendingDelete(null)}
                    className="rounded bg-[var(--pc-danger-btn)] px-1 py-0.5 text-[10px] text-white hover:bg-[var(--pc-danger-btn-hover)]"
                  >
                    {t.explorer.confirmDeleteLabel}
                  </button>
                ) : (
                  <button
                    type="button"
                    title={t.explorer.delete}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDelete(entry.relPath);
                    }}
                    className="rounded p-0.5 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-active)] hover:text-[var(--pc-danger)]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {isDir && isExpanded && (
              <TreeNodeList
                parentRelPath={entry.relPath}
                depth={depth + 1}
                promptState={promptState}
                setPromptState={setPromptState}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function FileTree() {
  const t = useI18n();
  const workspace = useWorkspaceStore((s) => s.workspace);
  const openWorkspaceDialog = useWorkspaceStore((s) => s.openWorkspaceDialog);
  const refreshDir = useWorkspaceStore((s) => s.refreshDir);
  const [promptState, setPromptState] = useState<InlinePromptState>(null);

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-[var(--pc-border)] bg-[var(--pc-bg-sidebar)]">
      <div className="flex h-[35px] items-center justify-between border-b border-[var(--pc-border)] px-3">
        <span className="truncate text-[11px] font-medium tracking-wider text-[var(--pc-text-muted)] uppercase">
          {workspace ? workspace.name : t.explorer.title}
        </span>
        {workspace && (
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              title={t.explorer.newFile}
              onClick={() => setPromptState({ mode: "create", parentRelPath: "", kind: "file" })}
              className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
            >
              <FilePlus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={t.explorer.newFolder}
              onClick={() =>
                setPromptState({ mode: "create", parentRelPath: "", kind: "directory" })
              }
              className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={t.explorer.refresh}
              onClick={() => void refreshDir("")}
              className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {workspace ? (
          <TreeNodeList
            parentRelPath=""
            depth={0}
            promptState={promptState}
            setPromptState={setPromptState}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
            <p className="text-xs text-[var(--pc-text-muted)]">{t.explorer.emptyTitle}</p>
            <button
              type="button"
              onClick={() => void openWorkspaceDialog()}
              className="rounded-[2px] bg-[var(--pc-bg-hover)] px-3 py-1.5 text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-active)] hover:text-[var(--pc-text-bright)]"
            >
              {t.explorer.openFolderButton}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
