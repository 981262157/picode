import type { AgentContextUsage, ProviderStatusInfo, ThinkingLevel } from "@picode/protocol";
import { Check, ChevronRight, ExternalLink, Lock, Sparkles } from "lucide-react";
import { useI18n } from "../../i18n";

const THINKING_LEVEL_OPTIONS: ReadonlyArray<{ value: ThinkingLevel; label: string }> = [
  { value: "off", label: "Off" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Med" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "XHigh" },
];

interface ModelPickerPopoverProps {
  providers: ProviderStatusInfo[];
  activeProviderId: string | null;
  activeModelId: string | null;
  thinkingLevel: ThinkingLevel;
  effectiveThinkingLevel?: ThinkingLevel;
  contextUsage: AgentContextUsage | null | undefined;
  onSelectModel: (providerId: string, modelId: string) => void;
  onSelectThinking: (level: ThinkingLevel) => void;
  onOpenSettings: (tab: "providers" | "models") => void;
  onClose: () => void;
}

function ContextUsageRing({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = 5.5;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 -rotate-90" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="text-[var(--pc-border-strong)]"
      />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        strokeLinecap="round"
        className="text-[var(--pc-accent)]"
      />
    </svg>
  );
}

export function ModelPickerPopover({
  providers,
  activeProviderId,
  activeModelId,
  thinkingLevel,
  effectiveThinkingLevel,
  contextUsage,
  onSelectModel,
  onSelectThinking,
  onOpenSettings,
  onClose,
}: ModelPickerPopoverProps) {
  const t = useI18n();
  const readyProviders = providers.filter((p) => p.hasKey && p.models.length > 0);
  const unconfiguredProviders = providers.filter((p) => !p.hasKey);
  const currentModelInfo = readyProviders
    .flatMap((p) => p.models.map((m) => ({ provider: p.id, model: m })))
    .find((item) => item.provider === activeProviderId && item.model.id === activeModelId);
  const modelIsNonReasoning = Boolean(currentModelInfo && !currentModelInfo.model.reasoning);
  const effectiveDiffersFromSelected =
    Boolean(effectiveThinkingLevel) &&
    effectiveThinkingLevel !== thinkingLevel &&
    !modelIsNonReasoning;

  return (
    <div
      data-testid="chat-model-popover"
      className="absolute right-0 bottom-full z-40 mb-2 w-[min(320px,calc(100vw-24px))] overflow-hidden rounded-[8px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-sidebar)] shadow-2xl"
    >
      <div className="border-b border-[var(--pc-border)] px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[var(--pc-text-muted)]">
            {t.chat.modelsPopoverTitle}
          </span>
          {activeProviderId && (
            <span className="truncate font-mono text-[10px] text-[var(--pc-text-muted)]">
              {activeProviderId}
            </span>
          )}
        </div>

        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
          <span className="shrink-0 whitespace-nowrap text-[10px] text-[var(--pc-text-muted)]">
            {t.chat.thinkingEffortLabel}
          </span>
          <div className="flex shrink-0 items-center gap-0.5 rounded-[4px] bg-[var(--pc-bg-input)] p-0.5">
            {THINKING_LEVEL_OPTIONS.map((opt) => {
              const active =
                thinkingLevel === opt.value || (thinkingLevel === "minimal" && opt.value === "low");
              return (
                <button
                  key={opt.value}
                  type="button"
                  data-testid={`thinking-chip-${opt.value}`}
                  aria-pressed={active}
                  onClick={() => onSelectThinking(opt.value)}
                  className={`cursor-pointer whitespace-nowrap rounded-[3px] px-1.5 py-0.5 text-[10px] transition-colors select-none ${
                    active
                      ? "bg-[var(--pc-accent)] font-medium text-white shadow-sm"
                      : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {modelIsNonReasoning && thinkingLevel !== "off" && (
          <p className="mt-1 text-[10px] leading-snug text-[var(--pc-text-muted)]">
            {t.chat.thinkingNonReasoningHint}
          </p>
        )}
        {effectiveDiffersFromSelected && effectiveThinkingLevel && (
          <p className="mt-1 text-[10px] leading-snug text-[var(--pc-text-muted)]">
            {t.chat.thinkingClampedHint(effectiveThinkingLevel)}
          </p>
        )}
      </div>

      <div className="max-h-60 overflow-y-auto py-1">
        {readyProviders.length === 0 ? (
          <div className="px-3 py-3 text-center">
            <p className="text-[11px] leading-relaxed text-[var(--pc-text-muted)]">
              {t.chat.noConfiguredModelsHint}
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings("providers");
              }}
              className="mt-2 rounded-[4px] bg-[var(--pc-accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--pc-accent-hover)]"
            >
              {t.chat.noModelConfigured}
            </button>
          </div>
        ) : (
          readyProviders.map((provider) => (
            <div key={provider.id} className="mb-1 last:mb-0">
              <div className="flex items-center justify-between px-3 py-1 text-[10px] font-medium tracking-wide text-[var(--pc-text-muted)] uppercase">
                <span className="truncate">{provider.name}</span>
                {provider.maskedKey && (
                  <span className="font-mono text-[9px] opacity-75">{provider.maskedKey}</span>
                )}
              </div>
              {provider.models.map((model) => {
                const isSelected = activeProviderId === provider.id && activeModelId === model.id;
                const ctxLabel = `${Math.max(1, Math.round(model.contextWindow / 1000))}k`;
                return (
                  <button
                    key={`${provider.id}:${model.id}`}
                    type="button"
                    data-testid="model-picker-item"
                    data-provider={provider.id}
                    data-model={model.id}
                    data-active={isSelected ? "true" : "false"}
                    onClick={() => {
                      onSelectModel(provider.id, model.id);
                      onClose();
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                      isSelected
                        ? "bg-[var(--pc-bg-selection)] text-[var(--pc-text-bright)]"
                        : "text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <Sparkles
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected ? "text-[var(--pc-accent)]" : "text-[var(--pc-text-muted)]"
                        }`}
                      />
                      <span className="truncate font-medium">{model.name || model.id}</span>
                      {model.reasoning && (
                        <span className="shrink-0 rounded-[3px] bg-[var(--pc-bg-surface)] px-1 py-0 text-[9px] text-[var(--pc-text-muted)]">
                          {t.chat.reasoningBadge}
                        </span>
                      )}
                      <span className="shrink-0 font-mono text-[10px] text-[var(--pc-text-muted)]">
                        {ctxLabel}
                      </span>
                    </span>
                    {isSelected && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
                    )}
                  </button>
                );
              })}
            </div>
          ))
        )}

        {unconfiguredProviders.length > 0 && (
          <div className="mt-1 border-t border-[var(--pc-border)] pt-1">
            <div className="px-3 py-1 text-[10px] font-medium text-[var(--pc-text-muted)]">
              {t.chat.unconfiguredProvidersSection}
            </div>
            {unconfiguredProviders.slice(0, 5).map((provider) => (
              <button
                key={provider.id}
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings("providers");
                }}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-[var(--pc-text-muted)] opacity-80 hover:bg-[var(--pc-bg-hover)] hover:opacity-100"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span className="truncate">{provider.name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-[10px]">
                  <span>{t.chat.addKeyAction}</span>
                  <ExternalLink className="h-2.5 w-2.5" />
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-3 py-1.5">
        {contextUsage?.percent != null ? (
          <div
            data-testid="model-picker-context-usage"
            className="flex items-center gap-1.5 text-[11px] text-[var(--pc-text-muted)]"
          >
            <ContextUsageRing percent={contextUsage.percent} />
            <span>{t.chat.contextUsageLabel(contextUsage.percent.toFixed(1))}</span>
          </div>
        ) : (
          <span className="text-[10px] text-[var(--pc-text-muted)]">Pi Runtime</span>
        )}

        <button
          type="button"
          data-testid="model-picker-manage-btn"
          onClick={() => {
            onClose();
            onOpenSettings(readyProviders.length > 0 ? "models" : "providers");
          }}
          className="flex items-center gap-0.5 text-[11px] font-medium text-[var(--pc-text)] hover:text-[var(--pc-text-bright)]"
        >
          <span>{t.chat.manageModelsAction}</span>
          <ChevronRight className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
