import type {
  AgentImageAttachment,
  AgentPromptMode,
  AgentStateSnapshot,
  AgentStreamEvent,
  AgentTextAttachment,
  PendingApproval,
  UpdateAgentConfigRequest,
} from "@picode/protocol";
import { create } from "zustand";
import { useSettingsStore } from "./settings-store";

export interface ChatToolCall {
  id: string;
  name: string;
  status: "running" | "done" | "error" | "blocked";
  argsPreview?: string;
  outputPreview?: string;
  durationMs?: number;
  blockReason?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  thinking: string;
  toolCalls: ChatToolCall[];
  images?: AgentImageAttachment[];
  attachments?: AgentTextAttachment[];
  status: "streaming" | "done" | "error" | "aborted";
  mode?: AgentPromptMode;
  errorMessage?: string;
}

export interface SendPromptOptions {
  images?: AgentImageAttachment[];
  attachments?: AgentTextAttachment[];
  fallbackText?: string;
}

interface ChatStoreState {
  messages: ChatMessage[];
  activeAssistantId: string | null;
  isStreaming: boolean;
  agentState: AgentStateSnapshot | null;
  pendingSteering: string[];
  pendingFollowUp: string[];
  pendingApprovals: PendingApproval[];
  panelVisible: boolean;
  panelWidth: number;
  errorMessage: string | null;

  clearError: () => void;
  togglePanel: () => void;
  setPanelVisible: (visible: boolean) => void;
  setPanelWidth: (width: number) => void;
  hydrateAgentState: () => Promise<void>;
  updateAgentConfig: (req: UpdateAgentConfigRequest) => Promise<void>;
  sendPrompt: (text: string, mode?: AgentPromptMode, options?: SendPromptOptions) => Promise<void>;
  resolveApproval: (approvalId: string, approved: boolean) => Promise<void>;
  abortRun: () => Promise<void>;
  newSession: () => Promise<void>;
  handleAgentEvent: (event: AgentStreamEvent) => void;
}

let msgSeq = 1;
function nextMessageId(prefix: string): string {
  return `${prefix}-${msgSeq++}`;
}

function createAssistantMessage(): ChatMessage {
  return {
    id: nextMessageId("assistant"),
    role: "assistant",
    text: "",
    thinking: "",
    toolCalls: [],
    status: "streaming",
  };
}

function updateAssistantById(
  messages: ChatMessage[],
  targetId: string | null,
  updater: (msg: ChatMessage) => ChatMessage,
): { messages: ChatMessage[]; assistantId: string } {
  if (targetId) {
    const idx = messages.findIndex((m) => m.id === targetId);
    const existing = idx >= 0 ? messages[idx] : undefined;
    if (existing) {
      const next = [...messages];
      next[idx] = updater(existing);
      return { messages: next, assistantId: targetId };
    }
  }

  const created = updater(createAssistantMessage());
  return {
    messages: [...messages, created],
    assistantId: created.id,
  };
}

export const useChatStore = create<ChatStoreState>((set, get) => ({
  messages: [],
  activeAssistantId: null,
  isStreaming: false,
  agentState: null,
  pendingSteering: [],
  pendingFollowUp: [],
  pendingApprovals: [],
  panelVisible: true,
  panelWidth: 380,
  errorMessage: null,

  clearError: () => set({ errorMessage: null }),
  togglePanel: () => set((state) => ({ panelVisible: !state.panelVisible })),
  setPanelVisible: (visible) => set({ panelVisible: visible }),
  setPanelWidth: (width) => set({ panelWidth: Math.max(280, Math.min(640, Math.round(width))) }),

  hydrateAgentState: async () => {
    try {
      const snapshot = await window.picodeBridge.getAgentState();
      set({
        agentState: snapshot,
        isStreaming: snapshot.isStreaming,
        pendingSteering: snapshot.pendingSteering,
        pendingFollowUp: snapshot.pendingFollowUp,
      });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  updateAgentConfig: async (req) => {
    set({ errorMessage: null });
    try {
      const snapshot = await window.picodeBridge.updateAgentConfig(req);
      set({
        agentState: snapshot,
        isStreaming: snapshot.isStreaming,
        pendingSteering: snapshot.pendingSteering,
        pendingFollowUp: snapshot.pendingFollowUp,
      });
      if (
        req.provider !== undefined ||
        req.modelId !== undefined ||
        req.thinkingLevel !== undefined
      ) {
        const settingsState = useSettingsStore.getState();
        if (settingsState.settings) {
          useSettingsStore.setState({
            settings: {
              ...settingsState.settings,
              ...(req.provider !== undefined ? { defaultProvider: req.provider } : {}),
              ...(req.modelId !== undefined ? { defaultModel: req.modelId } : {}),
              ...(req.thinkingLevel !== undefined
                ? { defaultThinkingLevel: req.thinkingLevel }
                : {}),
            },
          });
        }
        if (typeof window.picodeBridge.getSettingsState === "function") {
          await settingsState.hydrateSettings();
        }
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  sendPrompt: async (text, mode, options) => {
    const trimmed = text.trim();
    const images = options?.images;
    const attachments = options?.attachments;
    const hasAttachments = Boolean(
      (images && images.length > 0) || (attachments && attachments.length > 0),
    );
    const effectiveText =
      trimmed ||
      (hasAttachments ? options?.fallbackText || "Please inspect the attached content." : "");
    if (!effectiveText) return;

    const effectiveMode: AgentPromptMode = mode ?? (get().isStreaming ? "steer" : "prompt");
    const userMsg: ChatMessage = {
      id: nextMessageId("user"),
      role: "user",
      text: effectiveText,
      thinking: "",
      toolCalls: [],
      ...(images && images.length > 0 ? { images } : {}),
      ...(attachments && attachments.length > 0 ? { attachments } : {}),
      status: "done",
      mode: effectiveMode,
    };

    set((state) => ({
      messages: [...state.messages, userMsg],
      errorMessage: null,
    }));

    try {
      const res = await window.picodeBridge.sendAgentPrompt({
        text: effectiveText,
        mode: effectiveMode,
        ...(images && images.length > 0 ? { images } : {}),
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
      });
      if (res.disposition === "started") {
        set((state) => {
          if (state.activeAssistantId) {
            return { isStreaming: true };
          }
          const assistant = createAssistantMessage();
          return {
            isStreaming: true,
            activeAssistantId: assistant.id,
            messages: [...state.messages, assistant],
          };
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({
        errorMessage: message,
        isStreaming: false,
        activeAssistantId: null,
      });
    }
  },

  resolveApproval: async (approvalId, approved) => {
    try {
      await window.picodeBridge.resolveAgentApproval({ approvalId, approved });
      set((state) => ({
        pendingApprovals: state.pendingApprovals.filter((item) => item.approvalId !== approvalId),
      }));
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  abortRun: async () => {
    try {
      await window.picodeBridge.abortAgent();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  newSession: async () => {
    set({ errorMessage: null });
    try {
      const snapshot = await window.picodeBridge.newAgentSession();
      set({
        messages: [],
        activeAssistantId: null,
        isStreaming: false,
        agentState: snapshot,
        pendingSteering: [],
        pendingFollowUp: [],
        pendingApprovals: [],
      });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  handleAgentEvent: (event) => {
    set((state) => {
      switch (event.type) {
        case "run_start": {
          const updated = updateAssistantById(state.messages, state.activeAssistantId, (m) => ({
            ...m,
            status: "streaming",
          }));
          return {
            isStreaming: true,
            activeAssistantId: updated.assistantId,
            messages: updated.messages,
          };
        }

        case "text_delta": {
          const updated = updateAssistantById(state.messages, state.activeAssistantId, (m) => ({
            ...m,
            text: `${m.text}${event.delta}`,
          }));
          return {
            activeAssistantId: updated.assistantId,
            messages: updated.messages,
          };
        }

        case "thinking_delta": {
          const updated = updateAssistantById(state.messages, state.activeAssistantId, (m) => ({
            ...m,
            thinking: `${m.thinking}${event.delta}`,
          }));
          return {
            activeAssistantId: updated.assistantId,
            messages: updated.messages,
          };
        }

        case "tool_start": {
          const updated = updateAssistantById(state.messages, state.activeAssistantId, (m) => {
            const exists = m.toolCalls.some((tc) => tc.id === event.toolCallId);
            const toolCalls = exists
              ? m.toolCalls.map((tc) =>
                  tc.id === event.toolCallId
                    ? { ...tc, status: "running" as const, argsPreview: event.argsPreview }
                    : tc,
                )
              : [
                  ...m.toolCalls,
                  {
                    id: event.toolCallId,
                    name: event.toolName,
                    status: "running" as const,
                    argsPreview: event.argsPreview,
                  },
                ];
            return { ...m, toolCalls };
          });
          return {
            activeAssistantId: updated.assistantId,
            messages: updated.messages,
          };
        }

        case "tool_blocked": {
          const updated = updateAssistantById(state.messages, state.activeAssistantId, (m) => {
            const exists = m.toolCalls.some((tc) => tc.id === event.toolCallId);
            const toolCalls = exists
              ? m.toolCalls.map((tc) =>
                  tc.id === event.toolCallId
                    ? { ...tc, status: "blocked" as const, blockReason: event.reason }
                    : tc,
                )
              : [
                  ...m.toolCalls,
                  {
                    id: event.toolCallId,
                    name: event.toolName,
                    status: "blocked" as const,
                    blockReason: event.reason,
                  },
                ];
            return { ...m, toolCalls };
          });
          return {
            activeAssistantId: updated.assistantId,
            messages: updated.messages,
          };
        }

        case "tool_end": {
          const updated = updateAssistantById(state.messages, state.activeAssistantId, (m) => {
            const exists = m.toolCalls.some((tc) => tc.id === event.toolCallId);
            const toolCalls = exists
              ? m.toolCalls.map((tc) =>
                  tc.id === event.toolCallId
                    ? {
                        ...tc,
                        status:
                          tc.status === "blocked"
                            ? ("blocked" as const)
                            : event.isError
                              ? ("error" as const)
                              : ("done" as const),
                        outputPreview: event.outputPreview ?? tc.outputPreview,
                        durationMs: event.durationMs ?? tc.durationMs,
                      }
                    : tc,
                )
              : [
                  ...m.toolCalls,
                  {
                    id: event.toolCallId,
                    name: event.toolName,
                    status: event.isError ? ("error" as const) : ("done" as const),
                    outputPreview: event.outputPreview,
                    durationMs: event.durationMs,
                  },
                ];
            return { ...m, toolCalls };
          });
          return {
            activeAssistantId: updated.assistantId,
            messages: updated.messages,
          };
        }

        case "queue_update":
          return {
            pendingSteering: event.steering,
            pendingFollowUp: event.followUp,
          };

        case "approval_requested":
          return {
            pendingApprovals: state.pendingApprovals.some(
              (item) => item.approvalId === event.approval.approvalId,
            )
              ? state.pendingApprovals
              : [...state.pendingApprovals, event.approval],
          };

        case "approval_resolved":
          return {
            pendingApprovals: state.pendingApprovals.filter(
              (item) => item.approvalId !== event.approvalId,
            ),
          };

        case "error": {
          const updated = updateAssistantById(state.messages, state.activeAssistantId, (m) => ({
            ...m,
            status: "error",
            errorMessage: event.message,
          }));
          return {
            isStreaming: false,
            errorMessage: event.message,
            activeAssistantId: null,
            pendingApprovals: [],
            messages: updated.messages,
          };
        }

        case "run_end": {
          const activeId = state.activeAssistantId;
          if (!activeId) {
            return {
              isStreaming: false,
              pendingSteering: [],
              pendingFollowUp: [],
              pendingApprovals: [],
            };
          }
          const messages = state.messages.map((m) =>
            m.id === activeId
              ? {
                  ...m,
                  status:
                    m.status === "error"
                      ? ("error" as const)
                      : event.aborted
                        ? ("aborted" as const)
                        : ("done" as const),
                }
              : m,
          );
          return {
            isStreaming: false,
            activeAssistantId: null,
            pendingSteering: [],
            pendingFollowUp: [],
            pendingApprovals: [],
            messages,
          };
        }

        default:
          return state;
      }
    });
    if (event.type === "run_end") {
      void window.picodeBridge
        ?.getAgentState?.()
        .then((snapshot) => {
          set((s) => (s.agentState ? { agentState: snapshot } : s));
        })
        .catch(() => undefined);
    }
  },
}));
