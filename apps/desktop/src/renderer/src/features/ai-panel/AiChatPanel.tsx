import {
  Bot,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  ListPlus,
  Plus,
  Send,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { type ChatMessage, useChatStore } from "../../stores/chat-store";
import { useSettingsStore } from "../../stores/settings-store";
import { MarkdownView } from "./MarkdownView";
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
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const messages = useChatStore((s) => s.messages);
  const isStreaming = useChatStore((s) => s.isStreaming);
  const agentState = useChatStore((s) => s.agentState);
  const pendingSteering = useChatStore((s) => s.pendingSteering);
  const pendingFollowUp = useChatStore((s) => s.pendingFollowUp);
  const panelWidth = useChatStore((s) => s.panelWidth);
  const errorMessage = useChatStore((s) => s.errorMessage);
  const clearError = useChatStore((s) => s.clearError);
  const togglePanel = useChatStore((s) => s.togglePanel);
  const setPanelWidth = useChatStore((s) => s.setPanelWidth);
  const sendPrompt = useChatStore((s) => s.sendPrompt);
  const abortRun = useChatStore((s) => s.abortRun);
  const newSession = useChatStore((s) => s.newSession);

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
    if (!draft.trim()) return;
    const text = draft;
    setDraft("");
    void sendPrompt(text, isStreaming ? "steer" : "prompt");
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!draft.trim()) return;
      const text = draft;
      setDraft("");
      void sendPrompt(text, isStreaming ? "steer" : "prompt");
    }
  };

  const activeModelLabel = agentState?.activeModel
    ? `${agentState.activeModel.provider}/${agentState.activeModel.id}`
    : settings?.defaultProvider && settings?.defaultModel
      ? `${settings.defaultProvider}/${settings.defaultModel}`
      : t.chat.noModelConfigured;

  return (
    <aside
      data-testid="ai-panel"
      style={{ width: `${panelWidth}px` }}
      className="relative flex h-full shrink-0 border-l border-[var(--pc-border)] bg-[var(--pc-bg-sidebar)]"
    >
      <hr
        aria-orientation="vertical"
        aria-valuenow={panelWidth}
        aria-valuemin={280}
        aria-valuemax={640}
        onMouseDown={startResize}
        className="m-0 h-full w-1 shrink-0 cursor-ew-resize border-0 bg-transparent transition-colors hover:bg-[var(--pc-accent)]"
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-[35px] shrink-0 items-center justify-between border-b border-[var(--pc-border)] px-3 select-none">
          <div className="flex min-w-0 items-center gap-2">
            <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
            <span className="truncate text-[11px] font-medium tracking-wider text-[var(--pc-text-bright)] uppercase">
              {t.chat.title}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => openSettings(agentState?.activeModel ? "models" : "providers")}
              className="max-w-[140px] truncate rounded bg-[var(--pc-bg-hover)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-active)]"
              title={activeModelLabel}
            >
              {activeModelLabel}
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

        {errorMessage && (
          <div className="flex items-center justify-between border-b border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] px-3 py-1.5 text-[11px] text-[var(--pc-danger-text)]">
            <span className="truncate">{errorMessage}</span>
            <button
              type="button"
              onClick={clearError}
              className="ml-2 shrink-0 rounded px-1 py-0.5 hover:bg-[var(--pc-bg-hover)]"
            >
              {t.app.dismiss}
            </button>
          </div>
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
                  <div className="max-w-[90%] rounded-[6px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-active)] px-3 py-2 text-xs whitespace-pre-wrap text-[var(--pc-text-bright)]">
                    {msg.mode && msg.mode !== "prompt" && (
                      <span className="mb-1 inline-block rounded bg-[var(--pc-bg-surface)] px-1.5 py-0.5 text-[10px] font-medium uppercase text-[var(--pc-accent)]">
                        {msg.mode}
                      </span>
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

        <form onSubmit={handleSubmit} className="shrink-0 border-t border-[var(--pc-border)] p-2.5">
          <div className="rounded-[5px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] p-2 focus-within:border-[var(--pc-accent)]">
            <textarea
              data-testid="chat-input"
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={isStreaming ? t.chat.streamingPlaceholder : t.chat.inputPlaceholder}
              className="w-full resize-none bg-transparent text-xs text-[var(--pc-text-bright)] outline-none placeholder:text-[var(--pc-text-muted)]"
            />

            <div className="mt-1.5 flex items-center justify-end gap-1.5">
              {isStreaming ? (
                <>
                  <button
                    type="button"
                    data-testid="chat-steer-btn"
                    disabled={!draft.trim()}
                    onClick={() => {
                      const text = draft;
                      setDraft("");
                      void sendPrompt(text, "steer");
                    }}
                    className="flex items-center gap-1 rounded-[3px] border border-[var(--pc-border-strong)] px-2 py-1 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] disabled:opacity-40"
                  >
                    <CornerDownRight className="h-3 w-3" />
                    <span>{t.chat.steer}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="chat-followup-btn"
                    disabled={!draft.trim()}
                    onClick={() => {
                      const text = draft;
                      setDraft("");
                      void sendPrompt(text, "followUp");
                    }}
                    className="flex items-center gap-1 rounded-[3px] border border-[var(--pc-border-strong)] px-2 py-1 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] disabled:opacity-40"
                  >
                    <ListPlus className="h-3 w-3" />
                    <span>{t.chat.followUp}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="chat-abort-btn"
                    onClick={() => void abortRun()}
                    className="flex items-center gap-1 rounded-[3px] bg-[var(--pc-danger-btn)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--pc-danger-btn-hover)]"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>{t.chat.stop}</span>
                  </button>
                </>
              ) : (
                <button
                  type="submit"
                  data-testid="chat-send-btn"
                  disabled={!draft.trim()}
                  className="flex items-center gap-1 rounded-[3px] bg-[var(--pc-accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:opacity-40"
                >
                  <Send className="h-3 w-3" />
                  <span>{t.chat.send}</span>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </aside>
  );
}
