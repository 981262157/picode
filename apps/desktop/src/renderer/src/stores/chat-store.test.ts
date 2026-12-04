import type { PicodeBridge, ThinkingLevel } from "@picode/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "./chat-store";

describe("useChatStore (Slice 1.5)", () => {
  beforeEach(() => {
    const mockBridge: Partial<PicodeBridge> = {
      getAgentState: vi.fn(async () => ({
        sessionId: "sess-1",
        cwd: "D:/mock-ws",
        isStreaming: false,
        activeModel: {
          provider: "openai",
          id: "gpt-4.1-mini",
          name: "GPT-4.1 mini",
          supportsImageInput: true,
          supportedThinkingLevels: ["off"] as ThinkingLevel[],
        },
        thinkingLevel: "off" as const,
        permissionMode: "ask" as const,
        activeTools: ["read", "bash", "edit", "write"],
        pendingSteering: [],
        pendingFollowUp: [],
        contextUsage: null,
      })),
      sendAgentPrompt: vi.fn(async () => ({
        sessionId: "sess-1",
        disposition: "started" as const,
      })),
      abortAgent: vi.fn(async () => {}),
      newAgentSession: vi.fn(async () => ({
        sessionId: "sess-2",
        cwd: "D:/mock-ws",
        isStreaming: false,
        activeModel: {
          provider: "openai",
          id: "gpt-4.1-mini",
          name: "GPT-4.1 mini",
          supportsImageInput: true,
          supportedThinkingLevels: ["off"] as ThinkingLevel[],
        },
        thinkingLevel: "off" as const,
        permissionMode: "ask" as const,
        activeTools: ["read", "bash", "edit", "write"],
        pendingSteering: [],
        pendingFollowUp: [],
        contextUsage: null,
      })),
      resolveAgentApproval: vi.fn(async () => {}),
      updateAgentConfig: vi.fn(async (req) => ({
        sessionId: "sess-1",
        cwd: "D:/mock-ws",
        isStreaming: false,
        activeModel:
          req.provider && req.modelId
            ? {
                provider: req.provider,
                id: req.modelId,
                name: req.modelId,
                supportsImageInput: true,
                supportedThinkingLevels: [
                  "off",
                  "minimal",
                  "low",
                  "medium",
                  "high",
                ] as ThinkingLevel[],
              }
            : {
                provider: "openai",
                id: "gpt-4.1-mini",
                name: "GPT-4.1 mini",
                supportsImageInput: true,
                supportedThinkingLevels: [
                  "off",
                  "minimal",
                  "low",
                  "medium",
                  "high",
                ] as ThinkingLevel[],
              },
        thinkingLevel: req.thinkingLevel ?? ("medium" as const),
        permissionMode: req.permissionMode ?? ("ask" as const),
        activeTools: ["read", "bash", "edit", "write"],
        pendingSteering: [],
        pendingFollowUp: [],
        contextUsage: null,
      })),
      getBuilderState: vi.fn(async () => ({
        taskId: null,
        active: false,
        goal: "",
        status: "idle" as const,
        iteration: 0,
        maxIterations: 4,
        modifiedFiles: [],
        remainingErrorCount: 0,
        planSteps: [],
      })),
      startBuilderTask: vi.fn(async (req) => ({
        taskId: "b-1",
        active: true,
        goal: req.prompt,
        status: "planning" as const,
        iteration: 1,
        maxIterations: 4,
        modifiedFiles: [],
        remainingErrorCount: 0,
        planSteps: [],
      })),
      stopBuilderTask: vi.fn(async () => ({
        taskId: "b-1",
        active: false,
        goal: "fix",
        status: "stopped" as const,
        iteration: 1,
        maxIterations: 4,
        modifiedFiles: [],
        remainingErrorCount: 0,
        planSteps: [],
      })),
    };

    vi.stubGlobal("window", { picodeBridge: mockBridge });
    useChatStore.setState({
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
    });
  });

  it("accumulates streaming text, tool cards, queues, and session reset cleanly", async () => {
    await useChatStore.getState().hydrateAgentState();
    expect(useChatStore.getState().agentState?.sessionId).toBe("sess-1");

    await useChatStore.getState().sendPrompt("Inspect a.ts");
    expect(useChatStore.getState().isStreaming).toBe(true);
    expect(useChatStore.getState().messages).toHaveLength(2);

    const handle = useChatStore.getState().handleAgentEvent;
    handle({ type: "run_start", sessionId: "sess-1" });
    handle({ type: "thinking_delta", sessionId: "sess-1", delta: "Checking files..." });
    handle({
      type: "tool_start",
      sessionId: "sess-1",
      toolCallId: "tc-1",
      toolName: "read",
      argsPreview: '{"path":"a.ts"}',
    });
    handle({
      type: "tool_end",
      sessionId: "sess-1",
      toolCallId: "tc-1",
      toolName: "read",
      isError: false,
      outputPreview: "export const a = 1;",
      durationMs: 7,
    });
    handle({
      type: "tool_blocked",
      sessionId: "sess-1",
      toolCallId: "tc-2",
      toolName: "bash",
      reason: "Blocked destructive shell command",
    });
    handle({ type: "text_delta", sessionId: "sess-1", delta: "Looks " });
    handle({ type: "text_delta", sessionId: "sess-1", delta: "good!" });
    handle({
      type: "queue_update",
      sessionId: "sess-1",
      steering: ["Also check b.ts"],
      followUp: [],
    });
    expect(useChatStore.getState().pendingSteering).toEqual(["Also check b.ts"]);

    handle({ type: "run_end", sessionId: "sess-1", aborted: false });

    const state = useChatStore.getState();
    expect(state.isStreaming).toBe(false);
    const assistant = state.messages[1];
    expect(assistant?.text).toBe("Looks good!");
    expect(assistant?.thinking).toBe("Checking files...");
    expect(assistant?.toolCalls).toHaveLength(2);
    expect(assistant?.toolCalls[0]?.status).toBe("done");
    expect(assistant?.toolCalls[1]?.status).toBe("blocked");

    await useChatStore.getState().newSession();
    expect(useChatStore.getState().messages).toEqual([]);
    expect(useChatStore.getState().agentState?.sessionId).toBe("sess-2");

    await useChatStore.getState().sendPrompt("", "prompt", {
      images: [{ name: "shot.png", mimeType: "image/png", data: "AAAA" }],
      attachments: [{ name: "err.log", content: "boom" }],
      fallbackText: "Inspect screenshot",
    });
    const sentUser = useChatStore.getState().messages[0];
    expect(sentUser?.text).toBe("Inspect screenshot");
    expect(sentUser?.images).toHaveLength(1);
    expect(sentUser?.attachments).toHaveLength(1);
    expect(window.picodeBridge.sendAgentPrompt).toHaveBeenLastCalledWith({
      text: "Inspect screenshot",
      mode: "prompt",
      images: [{ name: "shot.png", mimeType: "image/png", data: "AAAA" }],
      attachments: [{ name: "err.log", content: "boom" }],
    });
  });

  it("tracks pending command approvals and resolves them via picodeBridge", async () => {
    const handle = useChatStore.getState().handleAgentEvent;
    handle({
      type: "approval_requested",
      sessionId: "sess-1",
      approval: {
        approvalId: "appr-99",
        sessionId: "sess-1",
        toolCallId: "tc-99",
        toolName: "bash",
        riskLevel: "confirm",
        reason: "Shell command requires confirmation",
        command: "npm run build",
        createdAt: 1700000000,
      },
    });
    expect(useChatStore.getState().pendingApprovals).toHaveLength(1);

    await useChatStore.getState().resolveApproval("appr-99", true);
    expect(window.picodeBridge.resolveAgentApproval).toHaveBeenCalledWith({
      approvalId: "appr-99",
      approved: true,
    });
    expect(useChatStore.getState().pendingApprovals).toHaveLength(0);

    await useChatStore.getState().updateAgentConfig({
      permissionMode: "auto",
      thinkingLevel: "high",
    });
    expect(useChatStore.getState().agentState?.permissionMode).toBe("auto");
    expect(useChatStore.getState().agentState?.thinkingLevel).toBe("high");

    useChatStore.getState().setWorkbenchMode("builder");
    await useChatStore.getState().startBuilderTask("Build feature X");
    expect(useChatStore.getState().builderState?.status).toBe("planning");
    await useChatStore.getState().stopBuilderTask();
    expect(useChatStore.getState().builderState?.status).toBe("stopped");
  });
});
