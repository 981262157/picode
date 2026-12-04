import type {
  AgentImageAttachment,
  AgentPromptMode,
  AgentStateSnapshot,
  AgentStreamEvent,
  AgentTextAttachment,
  BuilderStateSnapshot,
  ForkSessionRequest,
  PendingApproval,
  SessionTreeSnapshot,
  UpdateAgentConfigRequest,
} from "@picode/protocol";
import { create } from "zustand";
import { useSettingsStore } from "./settings-store";

export type WorkbenchAiMode = "chat" | "builder";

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
  workbenchMode: WorkbenchAiMode;
  builderState: BuilderStateSnapshot | null;
  pendingSteering: string[];
  pendingFollowUp: string[];
  pendingApprovals: PendingApproval[];
  panelVisible: boolean;
  panelWidth: number;
  treeDrawerOpen: boolean;
  sessionTree: SessionTreeSnapshot | null;
  errorMessage: string | null;

  clearError: () => void;
  setWorkbenchMode: (mode: WorkbenchAiMode) => void;
  togglePanel: () => void;
  setPanelVisible: (visible: boolean) => void;
  setPanelWidth: (width: number) => void;
  hydrateAgentState: () => Promise<void>;
  hydrateBuilderState: () => Promise<void>;
  updateAgentConfig: (req: UpdateAgentConfigRequest) => Promise<void>;
  sendPrompt: (text: string, mode?: AgentPromptMode, options?: SendPromptOptions) => Promise<void>;
  startBuilderTask: (prompt: string, options?: SendPromptOptions) => Promise<void>;
  stopBuilderTask: () => Promise<void>;
  resolveApproval: (approvalId: string, approved: boolean) => Promise<void>;
  abortRun: () => Promise<void>;
  newSession: () => Promise<void>;
  toggleTreeDrawer: () => void;
  setTreeDrawerOpen: (open: boolean) => void;
  hydrateSessionTree: () => Promise<void>;
  navigateSessionBranch: (targetId: string) => Promise<string | undefined>;
  forkFromEntry: (
    entryId: string,
    position?: ForkSessionRequest["position"],
  ) => Promise<string | undefined>;
  handleAgentEvent: (event: AgentStreamEvent) => void;
  handleBuilderStateUpdated: (snapshot: BuilderStateSnapshot) => void;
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
  workbenchMode: "chat",
  builderState: null,
  pendingSteering: [],
  pendingFollowUp: [],
  pendingApprovals: [],
  panelVisible: true,
  panelWidth: 380,
  treeDrawerOpen: false,
  sessionTree: null,
  errorMessage: null,

  clearError: () => set({ errorMessage: null }),
  setWorkbenchMode: (mode) => set({ workbenchMode: mode }),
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

  hydrateBuilderState: async () => {
    try {
      const snapshot = await window.picodeBridge.getBuilderState();
      set({ builderState: snapshot });
    } catch {
      // Optional during initial boot before preload exposes builder bridge in tests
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

  startBuilderTask: async (prompt, options) => {
    const trimmed = prompt.trim();
    const images = options?.images;
    const attachments = options?.attachments;
    const hasAttachments = Boolean(
      (images && images.length > 0) || (attachments && attachments.length > 0),
    );
    const effectiveText =
      trimmed ||
      (hasAttachments ? options?.fallbackText || "Complete the attached workspace task." : "");
    if (!effectiveText) return;

    const userMsg: ChatMessage = {
      id: nextMessageId("user"),
      role: "user",
      text: effectiveText,
      thinking: "",
      toolCalls: [],
      ...(images && images.length > 0 ? { images } : {}),
      ...(attachments && attachments.length > 0 ? { attachments } : {}),
      status: "done",
      mode: "prompt",
    };

    const assistant = createAssistantMessage();
    set((state) => ({
      messages: [...state.messages, userMsg, assistant],
      activeAssistantId: assistant.id,
      isStreaming: true,
      errorMessage: null,
    }));

    try {
      const snapshot = await window.picodeBridge.startBuilderTask({
        prompt: effectiveText,
        maxIterations: 4,
        ...(images && images.length > 0 ? { images } : {}),
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
      });
      set({ builderState: snapshot });
    } catch (err) {
      set((state) => ({
        isStreaming: false,
        activeAssistantId: null,
        errorMessage: err instanceof Error ? err.message : String(err),
        messages: state.messages.map((m) =>
          m.id === assistant.id
            ? {
                ...m,
                status: "error",
                errorMessage: err instanceof Error ? err.message : String(err),
              }
            : m,
        ),
      }));
    }
  },

  stopBuilderTask: async () => {
    try {
      const snapshot = await window.picodeBridge.stopBuilderTask();
      set({ builderState: snapshot, isStreaming: false, pendingApprovals: [] });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  handleBuilderStateUpdated: (snapshot) => {
    set({ builderState: snapshot });
  },

  newSession: async () => {
    set({ errorMessage: null });
    try {
      await window.picodeBridge.stopBuilderTask?.().catch(() => undefined);
      const snapshot = await window.picodeBridge.newAgentSession();
      const sessionTree = await window.picodeBridge.getSessionTree?.().catch(() => null);
      set({
        messages: [],
        activeAssistantId: null,
        isStreaming: false,
        agentState: snapshot,
        sessionTree,
        builderState: null,
        pendingSteering: [],
        pendingFollowUp: [],
        pendingApprovals: [],
      });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  toggleTreeDrawer: () => {
    const next = !get().treeDrawerOpen;
    set({ treeDrawerOpen: next });
    if (next) {
      void get().hydrateSessionTree();
    }
  },

  setTreeDrawerOpen: (open) => {
    set({ treeDrawerOpen: open });
    if (open) {
      void get().hydrateSessionTree();
    }
  },

  hydrateSessionTree: async () => {
    try {
      const sessionTree = await window.picodeBridge.getSessionTree?.();
      if (sessionTree) {
        set({ sessionTree });
      }
    } catch {
      // ignore if session tree is unavailable in mock environments
    }
  },

  navigateSessionBranch: async (targetId) => {
    set({ errorMessage: null });
    try {
      const tree = await window.picodeBridge.navigateSessionTree({ targetId });
      const agentState = await window.picodeBridge.getAgentState?.().catch(() => null);
      const rebuilt: ChatMessage[] = tree.activeMessages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        text: msg.text,
        thinking: "",
        toolCalls: [],
        status: "done",
      }));
      set((state) => ({
        messages: rebuilt,
        activeAssistantId: null,
        isStreaming: false,
        sessionTree: tree,
        agentState: agentState ?? state.agentState,
        pendingSteering: [],
        pendingFollowUp: [],
        pendingApprovals: [],
      }));
      return tree.editorText;
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      return undefined;
    }
  },

  forkFromEntry: async (entryId, position = "at") => {
    set({ errorMessage: null });
    try {
      const tree = await window.picodeBridge.forkSession({ entryId, position });
      const agentState = await window.picodeBridge.getAgentState?.().catch(() => null);
      const rebuilt: ChatMessage[] = tree.activeMessages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        text: msg.text,
        thinking: "",
        toolCalls: [],
        status: "done",
      }));
      set((state) => ({
        messages: rebuilt,
        activeAssistantId: null,
        isStreaming: false,
        sessionTree: tree,
        agentState: agentState ?? state.agentState,
        pendingSteering: [],
        pendingFollowUp: [],
        pendingApprovals: [],
      }));
      return tree.editorText;
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      return undefined;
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
      void window.picodeBridge
        ?.getSessionTree?.()
        .then((sessionTree) => {
          set({ sessionTree });
        })
        .catch(() => undefined);
    }
  },
}));
