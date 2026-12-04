import type {
  AgentConversationMode,
  AgentPermissionMode,
  AgentStateSnapshot,
  SettingsState,
  ThinkingLevel,
  UpdateAgentConfigRequest,
} from "@picode/protocol";
import {
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  CornerDownRight,
  ListPlus,
  MessageSquare,
  Plus,
  Shield,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  Wrench,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import type { SettingsTab } from "../../stores/settings-store";
import { ModelPickerPopover } from "./ModelPickerPopover";

type OpenToolbarMenu = "permission" | "mode" | "model" | null;

interface ComposerToolbarProps {
  agentState: AgentStateSnapshot | null;
  settings: SettingsState | null;
  isStreaming: boolean;
  hasContentToSend: boolean;
  onAttachClick: () => void;
  onDispatchMessage: (mode: "prompt" | "steer" | "followUp") => void;
  onAbortRun: () => void;
  onUpdateConfig: (req: UpdateAgentConfigRequest) => Promise<void>;
  onOpenSettings: (tab?: SettingsTab) => void;
}

export function ComposerToolbar({
  agentState,
  settings,
  isStreaming,
  hasContentToSend,
  onAttachClick,
  onDispatchMessage,
  onAbortRun,
  onUpdateConfig,
  onOpenSettings,
}: ComposerToolbarProps) {
  const t = useI18n();
  const [openMenu, setOpenMenu] = useState<OpenToolbarMenu>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return undefined;
    const onMouseDown = (event: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  const permissionMode: AgentPermissionMode = agentState?.permissionMode ?? "ask";
  const conversationMode: AgentConversationMode = agentState?.conversationMode ?? "agent";
  const activeProviderId = agentState?.activeModel?.provider ?? settings?.defaultProvider ?? null;
  const activeModelId = agentState?.activeModel?.id ?? settings?.defaultModel ?? null;
  const thinkingLevel: ThinkingLevel =
    agentState?.thinkingLevel ?? settings?.defaultThinkingLevel ?? "medium";

  const activeModelDisplay =
    agentState?.activeModel?.name ||
    agentState?.activeModel?.id ||
    settings?.defaultModel ||
    t.chat.selectModel;

  const permissionLabel =
    permissionMode === "auto"
      ? t.chat.permissionAutoLabel
      : permissionMode === "readOnly"
        ? t.chat.permissionReadOnlyLabel
        : t.chat.permissionAskLabel;

  const permissionOptions: ReadonlyArray<{
    value: AgentPermissionMode;
    label: string;
    desc: string;
    icon: typeof Shield;
    tintClass: string;
  }> = [
    {
      value: "ask",
      label: t.chat.permissionAskLabel,
      desc: t.chat.permissionAskDesc,
      icon: Shield,
      tintClass: "text-[var(--pc-text)]",
    },
    {
      value: "auto",
      label: t.chat.permissionAutoLabel,
      desc: t.chat.permissionAutoDesc,
      icon: ShieldCheck,
      tintClass: "text-[var(--pc-success)]",
    },
    {
      value: "readOnly",
      label: t.chat.permissionReadOnlyLabel,
      desc: t.chat.permissionReadOnlyDesc,
      icon: ShieldOff,
      tintClass: "text-[var(--pc-warn-text)]",
    },
  ];

  const PermissionIcon =
    permissionMode === "auto" ? ShieldCheck : permissionMode === "readOnly" ? ShieldOff : Shield;

  return (
    <div ref={toolbarRef} className="relative mt-1.5 flex items-center justify-between gap-1">
      <div className="flex min-w-0 flex-1 items-center gap-0.5">
        <button
          type="button"
          data-testid="chat-attach-btn"
          title={t.chat.attachFiles}
          onClick={onAttachClick}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          data-testid="chat-permission-btn"
          data-permission={permissionMode}
          aria-expanded={openMenu === "permission"}
          title={`${t.chat.permissionMenuTitle}: ${permissionLabel}`}
          onClick={() => setOpenMenu((prev) => (prev === "permission" ? null : "permission"))}
          className="flex h-6 shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
        >
          <PermissionIcon
            className={`h-3.5 w-3.5 shrink-0 ${
              permissionMode === "auto"
                ? "text-[var(--pc-success)]"
                : permissionMode === "readOnly"
                  ? "text-[var(--pc-warn-text)]"
                  : "text-[var(--pc-text-muted)]"
            }`}
          />
          <span className="truncate">{permissionLabel}</span>
          <ChevronDown className="h-2.5 w-2.5 shrink-0 opacity-70" />
        </button>

        <button
          type="button"
          data-testid="chat-mode-btn"
          data-mode={conversationMode}
          aria-expanded={openMenu === "mode"}
          title={t.chat.modeMenuTitle}
          onClick={() => setOpenMenu((prev) => (prev === "mode" ? null : "mode"))}
          className="flex h-6 shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
        >
          {conversationMode === "ask" ? (
            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />
          ) : (
            <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
          )}
          <span>{conversationMode === "ask" ? t.chat.modeAskLabel : t.chat.modeAgentLabel}</span>
          <ChevronDown className="h-2.5 w-2.5 shrink-0 opacity-70" />
        </button>

        <button
          type="button"
          data-testid="chat-model-picker-btn"
          aria-expanded={openMenu === "model"}
          title={
            activeProviderId && activeModelId
              ? `${activeProviderId}/${activeModelId} (${thinkingLevel})`
              : activeModelDisplay
          }
          onClick={() => setOpenMenu((prev) => (prev === "model" ? null : "model"))}
          className="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-[4px] px-1.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
        >
          <Sparkles className="h-3 w-3 shrink-0 text-[var(--pc-accent)]" />
          <span className="truncate">{activeModelDisplay}</span>
          <ChevronDown className="h-2.5 w-2.5 shrink-0 opacity-70" />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {isStreaming ? (
          <>
            <button
              type="button"
              data-testid="chat-steer-btn"
              disabled={!hasContentToSend}
              onClick={() => onDispatchMessage("steer")}
              className="flex h-6 items-center gap-1 rounded-[4px] border border-[var(--pc-border-strong)] px-1.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] disabled:opacity-40"
            >
              <CornerDownRight className="h-3 w-3" />
              <span>{t.chat.steer}</span>
            </button>
            <button
              type="button"
              data-testid="chat-followup-btn"
              disabled={!hasContentToSend}
              onClick={() => onDispatchMessage("followUp")}
              className="flex h-6 items-center gap-1 rounded-[4px] border border-[var(--pc-border-strong)] px-1.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)] disabled:opacity-40"
            >
              <ListPlus className="h-3 w-3" />
              <span>{t.chat.followUp}</span>
            </button>
            <button
              type="button"
              data-testid="chat-abort-btn"
              title={t.chat.stop}
              onClick={onAbortRun}
              className="flex h-6 w-7 items-center justify-center rounded-[5px] bg-[var(--pc-danger-btn)] text-white hover:bg-[var(--pc-danger-btn-hover)]"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          </>
        ) : (
          <button
            type="submit"
            data-testid="chat-send-btn"
            aria-label={t.chat.send}
            title={t.chat.send}
            disabled={!hasContentToSend}
            className="flex h-6 w-7 items-center justify-center rounded-[5px] bg-[#226243] text-white hover:bg-[#2a7a53] disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {openMenu === "permission" && (
        <div
          data-testid="chat-permission-popover"
          className="absolute bottom-full left-0 z-40 mb-2 w-64 max-w-full overflow-hidden rounded-[8px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-sidebar)] py-1 shadow-2xl"
        >
          <div className="border-b border-[var(--pc-border)] px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-[var(--pc-text-muted)]">
            {t.chat.permissionMenuTitle}
          </div>
          {permissionOptions.map((item) => {
            const Icon = item.icon;
            const selected = permissionMode === item.value;
            return (
              <button
                key={item.value}
                type="button"
                data-testid="permission-option"
                data-mode={item.value}
                onClick={() => {
                  setOpenMenu(null);
                  void onUpdateConfig({ permissionMode: item.value });
                }}
                className={`flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors ${
                  selected ? "bg-[var(--pc-bg-selection)]" : "hover:bg-[var(--pc-bg-hover)]"
                }`}
              >
                <span className="flex min-w-0 items-start gap-2">
                  <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${item.tintClass}`} />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-[var(--pc-text-bright)]">
                      {item.label}
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-snug text-[var(--pc-text-muted)]">
                      {item.desc}
                    </span>
                  </span>
                </span>
                {selected && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {openMenu === "mode" && (
        <div
          data-testid="chat-mode-popover"
          className="absolute bottom-full left-4 z-40 mb-2 w-64 max-w-full overflow-hidden rounded-[8px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-sidebar)] py-1 shadow-2xl"
        >
          <div className="border-b border-[var(--pc-border)] px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-[var(--pc-text-muted)]">
            {t.chat.modeMenuTitle}
          </div>

          <button
            type="button"
            data-testid="mode-option-agent"
            onClick={() => {
              setOpenMenu(null);
              void onUpdateConfig({ conversationMode: "agent" });
            }}
            className={`flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors ${
              conversationMode === "agent"
                ? "bg-[var(--pc-bg-selection)]"
                : "hover:bg-[var(--pc-bg-hover)]"
            }`}
          >
            <span className="flex min-w-0 items-start gap-2">
              <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
              <span>
                <span className="block text-xs font-medium text-[var(--pc-text-bright)]">
                  {t.chat.modeAgentLabel}
                </span>
                <span className="mt-0.5 block text-[10px] leading-snug text-[var(--pc-text-muted)]">
                  {t.chat.modeAgentDesc}
                </span>
              </span>
            </span>
            {conversationMode === "agent" && (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
            )}
          </button>

          <button
            type="button"
            data-testid="mode-option-ask"
            onClick={() => {
              setOpenMenu(null);
              void onUpdateConfig({ conversationMode: "ask" });
            }}
            className={`flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors ${
              conversationMode === "ask"
                ? "bg-[var(--pc-bg-selection)]"
                : "hover:bg-[var(--pc-bg-hover)]"
            }`}
          >
            <span className="flex min-w-0 items-start gap-2">
              <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />
              <span>
                <span className="block text-xs font-medium text-[var(--pc-text-bright)]">
                  {t.chat.modeAskLabel}
                </span>
                <span className="mt-0.5 block text-[10px] leading-snug text-[var(--pc-text-muted)]">
                  {t.chat.modeAskDesc}
                </span>
              </span>
            </span>
            {conversationMode === "ask" && (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
            )}
          </button>

          <div className="flex w-full cursor-not-allowed items-start justify-between gap-2 border-t border-[var(--pc-border)] px-3 py-2 opacity-55">
            <span className="flex min-w-0 items-start gap-2">
              <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--pc-text-muted)]" />
              <span>
                <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--pc-text)]">
                  <span>{t.chat.modeBuilderLabel}</span>
                  <span className="rounded bg-[var(--pc-bg-surface)] px-1 py-0 text-[9px] text-[var(--pc-text-muted)]">
                    {t.chat.phase3Badge}
                  </span>
                </span>
                <span className="mt-0.5 block text-[10px] leading-snug text-[var(--pc-text-muted)]">
                  {t.chat.modeBuilderDesc}
                </span>
              </span>
            </span>
          </div>
        </div>
      )}

      {openMenu === "model" && (
        <ModelPickerPopover
          providers={settings?.providers ?? []}
          activeProviderId={activeProviderId}
          activeModelId={activeModelId}
          thinkingLevel={thinkingLevel}
          contextUsage={agentState?.contextUsage}
          onSelectModel={(provider, modelId) => void onUpdateConfig({ provider, modelId })}
          onSelectThinking={(level) => void onUpdateConfig({ thinkingLevel: level })}
          onOpenSettings={(tab) => onOpenSettings(tab)}
          onClose={() => setOpenMenu(null)}
        />
      )}
    </div>
  );
}
