import type { ListContextMentionsResponse } from "@picode/protocol";
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  FileDiff,
  FileText,
  GitBranch,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../i18n";
import { useChangeSetStore } from "../../stores/changeset-store";
import { type ChatMessage, useChatStore } from "../../stores/chat-store";
import { useSettingsStore } from "../../stores/settings-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import {
  AttachmentParseError,
  CHAT_FILE_ACCEPT,
  MAX_IMAGE_ATTACHMENTS,
  MAX_TEXT_ATTACHMENTS,
  parseBrowserFileAttachment,
  type StagedImageItem,
  type StagedTextItem,
} from "./attachment-utils";
import { BuilderPlanCard } from "./BuilderPlanCard";
import { ComposerToolbar } from "./ComposerToolbar";
import { MarkdownView } from "./MarkdownView";
import { SessionTreeDrawer } from "./SessionTreeDrawer";
import { ToolCallCard } from "./ToolCallCard";

function AssistantMessageBlock({ message }: { message: ChatMessage }) {
  const t = useI18n();
  const [showThinking, setShowThinking] = useState(false);

  return (
    <div data-testid="chat-assistant-msg" className="space-y-2">
      {message.thinking && (
        <div className="rounded-[4px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)]">
          <button
            type="button"
            onClick={() => setShowThinking((prev) => !prev)}
            className="flex w-full items-center gap-1.5 px-2.5 py-1 text-left text-[11px] text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
          >
            {showThinking ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            <span>{t.chat.thinkingLabel}</span>
          </button>
          {showThinking && (
            <div className="border-t border-[var(--pc-border)] px-2.5 py-1.5 font-mono text-[11px] whitespace-pre-wrap text-[var(--pc-text-muted)]">
              {message.thinking}
            </div>
          )}
        </div>
      )}

      {message.toolCalls.length > 0 && (
        <div className="space-y-1.5">
          {message.toolCalls.map((tool) => (
            <ToolCallCard key={tool.id} tool={tool} />
          ))}
        </div>
      )}

      {message.text && <MarkdownView content={message.text} />}

      {message.status === "streaming" && !message.text && message.toolCalls.length === 0 && (
        <div className="flex items-center gap-1.5 text-xs text-[var(--pc-text-muted)]">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--pc-accent)]" />
          <span>...</span>
        </div>
      )}

      {message.status === "aborted" && (
        <div className="text-[11px] italic text-[var(--pc-text-muted)]">{t.chat.abortedLabel}</div>
      )}

      {message.errorMessage && (
        <div className="rounded-[4px] border border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] px-2.5 py-1.5 text-xs text-[var(--pc-danger-text)]">
          {message.errorMessage}
        </div>
      )}
    </div>
  );
}

export function AiChatPanel() {
  const t = useI18n();
  const [draft, setDraft] = useState("");
  const [stagedImages, setStagedImages] = useState<StagedImageItem[]>([]);
  const [stagedTexts, setStagedTexts] = useState<StagedTextItem[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [mentionCatalog, setMentionCatalog] = useState<ListContextMentionsResponse | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const messages = useChatStore((s) => s.messages);
  const isStreaming = useChatStore((s) => s.isStreaming);
  const agentState = useChatStore((s) => s.agentState);
  const workbenchMode = useChatStore((s) => s.workbenchMode);
  const setWorkbenchMode = useChatStore((s) => s.setWorkbenchMode);
  const builderState = useChatStore((s) => s.builderState);
  const startBuilderTask = useChatStore((s) => s.startBuilderTask);
  const stopBuilderTask = useChatStore((s) => s.stopBuilderTask);
  const activeSelectionText = useWorkspaceStore((s) => s.activeSelectionText);
  const activeSelectionRange = useWorkspaceStore((s) => s.activeSelectionRange);
  const pendingSteering = useChatStore((s) => s.pendingSteering);
  const pendingFollowUp = useChatStore((s) => s.pendingFollowUp);
  const pendingApprovals = useChatStore((s) => s.pendingApprovals);
  const panelWidth = useChatStore((s) => s.panelWidth);
  const errorMessage = useChatStore((s) => s.errorMessage);
  const clearError = useChatStore((s) => s.clearError);
  const togglePanel = useChatStore((s) => s.togglePanel);
  const setPanelWidth = useChatStore((s) => s.setPanelWidth);
  const sendPrompt = useChatStore((s) => s.sendPrompt);
  const resolveApproval = useChatStore((s) => s.resolveApproval);
  const updateAgentConfig = useChatStore((s) => s.updateAgentConfig);
  const abortRun = useChatStore((s) => s.abortRun);
  const newSession = useChatStore((s) => s.newSession);
  const treeDrawerOpen = useChatStore((s) => s.treeDrawerOpen);
  const sessionTree = useChatStore((s) => s.sessionTree);
  const toggleTreeDrawer = useChatStore((s) => s.toggleTreeDrawer);
  const setTreeDrawerOpen = useChatStore((s) => s.setTreeDrawerOpen);
  const hydrateSessionTree = useChatStore((s) => s.hydrateSessionTree);
  const navigateSessionBranch = useChatStore((s) => s.navigateSessionBranch);
  const forkFromEntry = useChatStore((s) => s.forkFromEntry);

  const changeSet = useChangeSetStore((s) => s.snapshot);
  const changeSetBusy = useChangeSetStore((s) => s.busy);
  const activeDiffRelPath = useChangeSetStore((s) => s.activeDiffRelPath);
  const openDiffReview = useChangeSetStore((s) => s.openDiffReview);
  const acceptFileChange = useChangeSetStore((s) => s.acceptFile);
  const rejectFileChange = useChangeSetStore((s) => s.rejectFile);
  const acceptAllChanges = useChangeSetStore((s) => s.acceptAll);
  const rollbackAllChanges = useChangeSetStore((s) => s.rollbackAll);

  const settings = useSettingsStore((s) => s.settings);
  const openSettings = useSettingsStore((s) => s.openSettings);

  const lastMsg = messages[messages.length - 1];
  const scrollTrigger = `${messages.length}:${lastMsg?.text.length ?? 0}:${lastMsg?.toolCalls.length ?? 0}:${pendingSteering.length}:${pendingFollowUp.length}`;

  useEffect(() => {
    void scrollTrigger;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [scrollTrigger]);

  const stageFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setAttachmentError(null);

    let imgCount = stagedImages.length;
    let txtCount = stagedTexts.length;
    const addedImages: StagedImageItem[] = [];
    const addedTexts: StagedTextItem[] = [];

    for (const file of files) {
      try {
        const parsed = await parseBrowserFileAttachment(file);
        if (parsed.kind === "image") {
          if (imgCount >= MAX_IMAGE_ATTACHMENTS) {
            setAttachmentError(t.chat.tooManyAttachments(MAX_IMAGE_ATTACHMENTS));
            continue;
          }
          imgCount++;
          addedImages.push(parsed.item);
        } else {
          if (txtCount >= MAX_TEXT_ATTACHMENTS) {
            setAttachmentError(t.chat.tooManyAttachments(MAX_TEXT_ATTACHMENTS));
            continue;
          }
          txtCount++;
          addedTexts.push(parsed.item);
        }
      } catch (err) {
        if (err instanceof AttachmentParseError) {
          setAttachmentError(
            err.reason === "too_large"
              ? t.chat.fileTooLarge(err.fileName)
              : t.chat.unsupportedFileType(err.fileName),
          );
        } else {
          setAttachmentError(err instanceof Error ? err.message : String(err));
        }
      }
    }

    if (addedImages.length > 0) {
      setStagedImages((prev) => [...prev, ...addedImages]);
    }
    if (addedTexts.length > 0) {
      setStagedTexts((prev) => [...prev, ...addedTexts]);
    }
  };

  const hasContentToSend =
    draft.trim().length > 0 || stagedImages.length > 0 || stagedTexts.length > 0;
  const showVisionWarning =
    stagedImages.length > 0 &&
    Boolean(agentState?.activeModel && !agentState.activeModel.supportsImageInput);

  const dispatchMessage = (mode: "prompt" | "steer" | "followUp") => {
    if (!hasContentToSend) return;
    const textToSend = draft;
    const imagesToSend = stagedImages.map(({ name, mimeType, data }) => ({
      name,
      mimeType,
      data,
    }));
    const textsToSend = stagedTexts.map(({ name, content, mimeType }) => ({
      name,
      content,
      mimeType,
    }));
    if (
      /(?:^|\s)@selection(?:\s|$)/i.test(textToSend) &&
      activeSelectionText &&
      activeSelectionRange
    ) {
      textsToSend.push({
        name: `selection:${activeSelectionRange.relPath}#L${activeSelectionRange.startLine}-${activeSelectionRange.endLine}`,
        content: activeSelectionText,
        mimeType: "text/plain",
      });
    }
    setDraft("");
    setStagedImages([]);
    setStagedTexts([]);
    setAttachmentError(null);
    if (workbenchMode === "builder" && mode === "prompt") {
      void startBuilderTask(textToSend, {
        images: imagesToSend,
        attachments: textsToSend,
        fallbackText: t.chat.defaultAttachedPrompt,
      });
      return;
    }
    void sendPrompt(textToSend, mode, {
      images: imagesToSend,
      attachments: textsToSend,
      fallbackText: t.chat.defaultAttachedPrompt,
    });
  };

  const activeMentionMatch = draft.match(/(?:^|\s)@([A-Za-z0-9_./:-]*)$/);
  const mentionQuery = activeMentionMatch ? (activeMentionMatch[1] ?? "").toLowerCase() : null;

  useEffect(() => {
    if (mentionQuery === null) return;
    let cancelled = false;
    void window.picodeBridge
      .listContextMentions()
      .then((res) => {
        if (!cancelled) setMentionCatalog(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mentionQuery]);

  const mentionOptions =
    mentionQuery !== null
      ? [
          {
            key: "problems",
            insert: "@problems ",
            label: t.chat.mentionProblemsLabel,
            desc: t.chat.mentionProblemsDesc(mentionCatalog?.problemCount ?? 0),
          },
          {
            key: "selection",
            insert: "@selection ",
            label: t.chat.mentionSelectionLabel,
            desc: activeSelectionRange
              ? `${activeSelectionRange.relPath}:${activeSelectionRange.startLine}-${activeSelectionRange.endLine}`
              : t.chat.mentionSelectionDesc,
          },
          ...(mentionCatalog?.rules ?? []).map((rule) => ({
            key: `rule:${rule.name}`,
            insert: `@rule:${rule.name} `,
            label: `@rule:${rule.name}`,
            desc: `${rule.mode} · ${rule.description}`,
          })),
          ...(mentionCatalog?.files ?? []).map((rel) => ({
            key: `file:${rel}`,
            insert: `@${rel} `,
            label: `@${rel}`,
            desc: rel,
          })),
        ]
          .filter(
            (opt) =>
              !mentionQuery ||
              opt.label.toLowerCase().includes(mentionQuery) ||
              opt.desc.toLowerCase().includes(mentionQuery),
          )
          .slice(0, 8)
      : [];

  const insertMentionToken = (token: string) => {
    setDraft((prev) => prev.replace(/@([A-Za-z0-9_./:-]*)$/, token));
    textareaRef.current?.focus();
  };

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = panelWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = startX - moveEvent.clientX;
      setPanelWidth(startWidth + delta);
    };

    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    dispatchMessage(isStreaming ? "steer" : "prompt");
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      dispatchMessage(isStreaming ? "steer" : "prompt");
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedFiles: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void stageFiles(pastedFiles);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDraggingOver(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (e.dataTransfer.files.length > 0) {
      void stageFiles(Array.from(e.dataTransfer.files));
    }
  };

  return (
    <aside
      data-testid="ai-panel"
      style={{ width: `${panelWidth}px` }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex h-full shrink-0 border-l bg-[var(--pc-bg-sidebar)] ${
        isDraggingOver ? "border-[var(--pc-accent)]" : "border-[var(--pc-border)]"
      }`}
    >
      <hr
        aria-orientation="vertical"
        aria-valuenow={panelWidth}
        aria-valuemin={280}
        aria-valuemax={640}
        onMouseDown={startResize}
        className="m-0 h-full w-1 shrink-0 cursor-ew-resize border-0 bg-transparent transition-colors hover:bg-[var(--pc-accent)]"
      />

      {isDraggingOver && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/35">
          <div className="rounded-[6px] border border-[var(--pc-accent)] bg-[var(--pc-bg-editor)] px-4 py-2 text-xs font-medium text-[var(--pc-text-bright)] shadow-lg">
            {t.chat.dropHint}
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-[35px] shrink-0 items-center justify-between border-b border-[var(--pc-border)] px-3 select-none">
          <div className="flex min-w-0 items-center gap-2">
            {workbenchMode === "builder" ? (
              <Wrench className="h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
            ) : (
              <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
            )}
            <span className="truncate text-[11px] font-medium tracking-wider text-[var(--pc-text-bright)] uppercase">
              {t.chat.title}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <div className="mr-1 flex items-center rounded-[4px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] p-0.5">
              <button
                type="button"
                data-testid="mode-chat-pill"
                aria-pressed={workbenchMode === "chat"}
                onClick={() => setWorkbenchMode("chat")}
                className={`rounded-[3px] px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  workbenchMode === "chat"
                    ? "bg-[var(--pc-accent)] text-white"
                    : "text-[var(--pc-text-muted)] hover:text-[var(--pc-text-bright)]"
                }`}
              >
                {t.builder.modeChat}
              </button>
              <button
                type="button"
                data-testid="mode-builder-pill"
                aria-pressed={workbenchMode === "builder"}
                onClick={() => setWorkbenchMode("builder")}
                className={`rounded-[3px] px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  workbenchMode === "builder"
                    ? "bg-[var(--pc-accent)] text-white"
                    : "text-[var(--pc-text-muted)] hover:text-[var(--pc-text-bright)]"
                }`}
              >
                {t.builder.modeSolo}
              </button>
            </div>
            <button
              type="button"
              data-testid="chat-branches-btn"
              aria-pressed={treeDrawerOpen}
              title={t.sessionTree.toggleTooltip}
              onClick={toggleTreeDrawer}
              className={`flex items-center gap-0.5 rounded p-1 transition-colors ${
                treeDrawerOpen
                  ? "bg-[var(--pc-accent)]/20 text-[var(--pc-accent)]"
                  : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              {(sessionTree?.branchCount ?? 0) > 1 && (
                <span className="text-[10px] font-medium">{sessionTree?.branchCount}</span>
              )}
            </button>
            <button
              type="button"
              data-testid="chat-new-btn"
              title={t.chat.newChat}
              onClick={() => void newSession()}
              className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={`${t.chat.closePanel} (Ctrl+L)`}
              onClick={togglePanel}
              className="rounded p-1 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {(errorMessage || attachmentError) && (
          <div className="flex items-center justify-between border-b border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] px-3 py-1.5 text-[11px] text-[var(--pc-danger-text)]">
            <span className="truncate">{attachmentError ?? errorMessage}</span>
            <button
              type="button"
              onClick={() => {
                clearError();
                setAttachmentError(null);
              }}
              className="ml-2 shrink-0 rounded px-1 py-0.5 hover:bg-[var(--pc-bg-hover)]"
            >
              {t.app.dismiss}
            </button>
          </div>
        )}

        {treeDrawerOpen && (
          <SessionTreeDrawer
            tree={sessionTree}
            disabled={isStreaming}
            onRefresh={() => void hydrateSessionTree()}
            onClose={() => setTreeDrawerOpen(false)}
            onSwitch={(targetId) => {
              void navigateSessionBranch(targetId).then((editorText) => {
                if (editorText) {
                  setDraft(editorText);
                }
              });
            }}
            onFork={(entryId) => {
              void forkFromEntry(entryId, "at");
            }}
          />
        )}

        {builderState && (
          <BuilderPlanCard builderState={builderState} onStop={() => void stopBuilderTask()} />
        )}

        <div
          ref={scrollRef}
          data-testid="chat-messages"
          className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3"
        >
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-2 text-center">
              <Sparkles className="h-5 w-5 text-[var(--pc-accent)] opacity-80" />
              <div className="space-y-1">
                <p className="text-xs font-medium text-[var(--pc-text-bright)]">
                  {t.chat.emptyTitle}
                </p>
                <p className="text-[11px] leading-relaxed text-[var(--pc-text-muted)]">
                  {t.chat.emptySubtitle}
                </p>
              </div>
              <div className="mt-1 flex w-full flex-col gap-1.5">
                {[t.chat.quickPromptExplain, t.chat.quickPromptReview].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendPrompt(prompt, "prompt")}
                    className="rounded-[4px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] px-2.5 py-1.5 text-left text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) =>
              msg.role === "user" ? (
                <div key={msg.id} data-testid="chat-user-msg" className="flex justify-end">
                  <div className="max-w-[90%] space-y-1.5 rounded-[6px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-active)] px-3 py-2 text-xs whitespace-pre-wrap text-[var(--pc-text-bright)]">
                    {msg.mode && msg.mode !== "prompt" && (
                      <span className="inline-block rounded bg-[var(--pc-bg-surface)] px-1.5 py-0.5 text-[10px] font-medium uppercase text-[var(--pc-accent)]">
                        {msg.mode}
                      </span>
                    )}
                    {msg.images && msg.images.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {msg.images.map((img) => (
                          <img
                            key={`sent-img-${img.name ?? "img"}-${img.data.slice(0, 16)}`}
                            data-testid="sent-image-thumb"
                            src={`data:${img.mimeType};base64,${img.data}`}
                            alt={img.name || "attachment"}
                            className="h-14 w-14 rounded border border-[var(--pc-border-strong)] object-cover"
                          />
                        ))}
                      </div>
                    )}
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {msg.attachments.map((att) => (
                          <span
                            key={`sent-txt-${att.name}`}
                            data-testid="sent-text-chip"
                            className="inline-flex items-center gap-1 rounded bg-[var(--pc-bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--pc-text)]"
                          >
                            <FileText className="h-3 w-3 shrink-0" />
                            <span>{att.name}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    <div>{msg.text}</div>
                  </div>
                </div>
              ) : (
                <AssistantMessageBlock key={msg.id} message={msg} />
              ),
            )
          )}
        </div>

        {(pendingSteering.length > 0 || pendingFollowUp.length > 0) && (
          <div className="space-y-1 border-t border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-3 py-1.5 text-[11px]">
            {pendingSteering.map((item) => (
              <div key={`steer-${item}`} className="truncate text-[var(--pc-accent)]">
                {t.chat.queuedSteerLabel} {item}
              </div>
            ))}
            {pendingFollowUp.map((item) => (
              <div key={`follow-${item}`} className="truncate text-[var(--pc-text-muted)]">
                {t.chat.queuedFollowUpLabel} {item}
              </div>
            ))}
          </div>
        )}

        {pendingApprovals.length > 0 && (
          <div className="space-y-2 border-t border-[var(--pc-warn-border)] bg-[var(--pc-warn-bg)] px-3 py-2">
            {pendingApprovals.map((approval) => (
              <div
                key={approval.approvalId}
                data-testid="approval-card"
                data-approvalid={approval.approvalId}
                data-toolcallid={approval.toolCallId}
                className="space-y-1.5 rounded-[4px] border border-[var(--pc-warn-border)] bg-[var(--pc-bg-editor)] p-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium text-[var(--pc-warn-text)]">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.chat.approvalTitle}</span>
                  </div>
                  <span className="rounded bg-[var(--pc-bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--pc-text-muted)]">
                    {approval.toolName}
                  </span>
                </div>
                {approval.command ? (
                  <pre className="max-h-20 overflow-auto rounded bg-[var(--pc-bg-sidebar)] px-2 py-1 font-mono text-[11px] text-[var(--pc-text-bright)]">
                    {approval.command}
                  </pre>
                ) : (
                  <p className="text-[11px] text-[var(--pc-text-muted)]">{approval.reason}</p>
                )}
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    data-testid="approval-reject-btn"
                    onClick={() => void resolveApproval(approval.approvalId, false)}
                    className="rounded-[3px] border border-[var(--pc-border-strong)] px-2.5 py-1 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
                  >
                    {t.chat.approvalReject}
                  </button>
                  <button
                    type="button"
                    data-testid="approval-allow-btn"
                    onClick={() => void resolveApproval(approval.approvalId, true)}
                    className="rounded-[3px] bg-[var(--pc-accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--pc-accent-hover)]"
                  >
                    {t.chat.approvalAllow}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {changeSet.files.length > 0 && (
          <div
            data-testid="changeset-panel"
            data-checkpointid={changeSet.checkpointId ?? ""}
            className="border-t border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-2.5 py-2 text-xs"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <FileDiff className="h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
                <span className="truncate text-[11px] font-medium text-[var(--pc-text-bright)]">
                  {t.changeset.filesChanged(changeSet.files.length)}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {changeSet.pendingCount > 0 && (
                  <button
                    type="button"
                    data-testid="changeset-accept-all-btn"
                    disabled={changeSetBusy}
                    onClick={() => void acceptAllChanges()}
                    className="rounded-[3px] border border-[var(--pc-border-strong)] px-2 py-0.5 text-[10px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] disabled:opacity-40"
                  >
                    {t.changeset.acceptAll}
                  </button>
                )}
                {changeSet.files.some((f) => f.status !== "rejected") && (
                  <button
                    type="button"
                    data-testid="changeset-rollback-btn"
                    disabled={changeSetBusy}
                    onClick={() => void rollbackAllChanges()}
                    className="flex items-center gap-1 rounded-[3px] bg-[var(--pc-danger-btn)] px-2 py-0.5 text-[10px] font-medium text-white hover:bg-[var(--pc-danger-btn-hover)] disabled:opacity-40"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    <span>{t.changeset.rollbackAll}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-32 space-y-1 overflow-y-auto">
              {changeSet.files.map((file) => {
                const isViewing = activeDiffRelPath === file.relPath;
                const statusLabel =
                  file.status === "accepted"
                    ? t.changeset.acceptedBadge
                    : file.status === "rejected"
                      ? t.changeset.rejectedBadge
                      : t.changeset.pendingBadge;
                return (
                  <div
                    key={file.relPath}
                    data-testid="changeset-file-item"
                    data-relpath={file.relPath}
                    data-status={file.status}
                    className={`flex items-center justify-between gap-1.5 rounded-[3px] px-1.5 py-1 ${
                      isViewing ? "bg-[var(--pc-bg-active)]" : "hover:bg-[var(--pc-bg-hover)]"
                    }`}
                  >
                    <button
                      type="button"
                      data-testid="changeset-open-diff-btn"
                      onClick={() => openDiffReview(file.relPath)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      title={file.relPath}
                    >
                      <span
                        className={`shrink-0 rounded px-1 py-0 text-[9px] font-semibold uppercase ${
                          file.changeKind === "created"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-sky-500/15 text-sky-400"
                        }`}
                      >
                        {file.changeKind === "created" ? "A" : "M"}
                      </span>
                      <span className="truncate font-mono text-[11px] text-[var(--pc-text)]">
                        {file.relPath}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <span className="text-[10px] text-[var(--pc-text-muted)]">{statusLabel}</span>
                      {file.status === "pending" && (
                        <>
                          <button
                            type="button"
                            disabled={changeSetBusy}
                            title={t.changeset.acceptFile}
                            onClick={() => void acceptFileChange(file.relPath)}
                            className="rounded p-0.5 text-[var(--pc-success)] hover:bg-[var(--pc-bg-active)]"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={changeSetBusy}
                            title={t.changeset.rejectFile}
                            onClick={() => void rejectFileChange(file.relPath)}
                            className="rounded p-0.5 text-[var(--pc-danger-text)] hover:bg-[var(--pc-bg-active)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="shrink-0 border-t border-[var(--pc-border)] p-2.5">
          {showVisionWarning && (
            <div
              data-testid="vision-warning"
              className="mb-1.5 flex items-center gap-1.5 rounded-[4px] border border-[var(--pc-warn-border)] bg-[var(--pc-warn-bg)] px-2 py-1 text-[11px] text-[var(--pc-warn-text)]"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{t.chat.visionUnsupportedWarning}</span>
            </div>
          )}

          {(stagedImages.length > 0 || stagedTexts.length > 0) && (
            <div
              data-testid="chat-staged-attachments"
              className="mb-1.5 flex flex-wrap gap-1.5 rounded-[4px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)] p-1.5"
            >
              {stagedImages.map((img) => (
                <div
                  key={img.id}
                  data-testid="staged-image-item"
                  className="group relative h-12 w-12 overflow-hidden rounded border border-[var(--pc-border-strong)]"
                >
                  <img
                    src={`data:${img.mimeType};base64,${img.data}`}
                    alt={img.name || "staged"}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    data-testid="remove-staged-image"
                    title={t.chat.removeAttachment}
                    onClick={() =>
                      setStagedImages((prev) => prev.filter((item) => item.id !== img.id))
                    }
                    className="absolute top-0.5 right-0.5 rounded bg-black/75 p-0.5 text-white hover:bg-black"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
              {stagedTexts.map((txt) => (
                <div
                  key={txt.id}
                  data-testid="staged-text-item"
                  className="flex items-center gap-1 rounded border border-[var(--pc-border-strong)] bg-[var(--pc-bg-editor)] px-2 py-1 text-[11px] text-[var(--pc-text)]"
                >
                  <FileText className="h-3 w-3 shrink-0 text-[var(--pc-accent)]" />
                  <span className="max-w-[120px] truncate font-mono">{txt.name}</span>
                  <button
                    type="button"
                    data-testid="remove-staged-text"
                    title={t.chat.removeAttachment}
                    onClick={() =>
                      setStagedTexts((prev) => prev.filter((item) => item.id !== txt.id))
                    }
                    className="ml-0.5 rounded p-0.5 text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={CHAT_FILE_ACCEPT}
            data-testid="chat-file-input"
            className="hidden"
            onChange={(e) => {
              const selected = e.target.files ? Array.from(e.target.files) : [];
              e.target.value = "";
              void stageFiles(selected);
            }}
          />

          <div className="relative rounded-[6px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] p-2 focus-within:border-[var(--pc-accent)]">
            {mentionQuery !== null && mentionOptions.length > 0 && (
              <div
                data-testid="chat-mention-popover"
                className="absolute right-0 bottom-full left-0 z-40 mb-1.5 max-h-48 overflow-y-auto rounded-[6px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-sidebar)] py-1 shadow-2xl"
              >
                <div className="border-b border-[var(--pc-border)] px-2.5 py-1 text-[10px] font-medium uppercase text-[var(--pc-text-muted)]">
                  {t.chat.mentionTitle}
                </div>
                {mentionOptions.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    data-testid={`mention-option-${item.key}`}
                    onClick={() => insertMentionToken(item.insert)}
                    className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-[var(--pc-bg-hover)]"
                  >
                    <span className="truncate font-mono text-[11px] font-medium text-[var(--pc-text-bright)]">
                      {item.label}
                    </span>
                    <span className="max-w-[55%] truncate text-[10px] text-[var(--pc-text-muted)]">
                      {item.desc}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <textarea
              ref={textareaRef}
              data-testid="chat-input"
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                isStreaming
                  ? t.chat.streamingPlaceholder
                  : workbenchMode === "builder"
                    ? t.builder.inputPlaceholder
                    : t.chat.inputPlaceholder
              }
              className="w-full resize-none bg-transparent text-xs text-[var(--pc-text-bright)] outline-none placeholder:text-[var(--pc-text-muted)]"
            />

            <ComposerToolbar
              agentState={agentState}
              settings={settings}
              isStreaming={isStreaming}
              hasContentToSend={hasContentToSend}
              onAttachClick={() => fileInputRef.current?.click()}
              onDispatchMessage={dispatchMessage}
              onAbortRun={() => void abortRun()}
              onUpdateConfig={updateAgentConfig}
              onOpenSettings={(tab) => openSettings(tab)}
            />
          </div>
        </form>
      </div>
    </aside>
  );
}
