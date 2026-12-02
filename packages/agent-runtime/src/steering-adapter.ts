import type { AgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { AgentPromptMode, AgentPromptResponse } from "@picode/protocol";

export interface DispatchPromptOptions {
  session: AgentSession;
  modelRuntime: ModelRuntime;
  text: string;
  mode?: AgentPromptMode;
  onBackgroundError: (sessionId: string, error: unknown) => void;
}

/**
 * Thin wrapper around Pi SDK's native `prompt()`, `steer()`, `followUp()`, and `abort()`
 * so the desktop UI never re-implements its own turn scheduler.
 */
export async function dispatchSessionInput(
  options: DispatchPromptOptions,
): Promise<{ response: AgentPromptResponse; runPromise?: Promise<void> }> {
  const trimmed = options.text.trim();
  if (!trimmed) {
    throw new Error("Prompt text must not be empty");
  }

  const { session, modelRuntime, mode = "prompt", onBackgroundError } = options;

  if (session.isStreaming) {
    if (mode === "followUp") {
      const disposition = await session.followUp(trimmed);
      return {
        response: {
          sessionId: session.sessionId,
          disposition: disposition === "queued" ? "queued" : "handled",
        },
      };
    }

    const disposition = await session.steer(trimmed);
    return {
      response: {
        sessionId: session.sessionId,
        disposition: disposition === "queued" ? "queued" : "handled",
      },
    };
  }

  if (!session.model) {
    throw new Error(
      "No AI model is selected. Open Settings -> Models & Compaction (or configure an API key) first.",
    );
  }

  if (!modelRuntime.hasConfiguredAuth(session.model.provider)) {
    throw new Error(
      `No API key configured for provider "${session.model.provider}". Open Settings -> Providers & Keys to add one.`,
    );
  }

  const runPromise = session.prompt(trimmed).catch((err: unknown) => {
    onBackgroundError(session.sessionId, err);
  });

  return {
    response: {
      sessionId: session.sessionId,
      disposition: "started",
    },
    runPromise,
  };
}

export async function abortSessionRun(session: AgentSession): Promise<void> {
  session.clearQueue();
  await session.abort();
}
