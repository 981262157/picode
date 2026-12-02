import type { ImageContent } from "@earendil-works/pi-ai";
import type { AgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import type {
  AgentImageAttachment,
  AgentPromptMode,
  AgentPromptResponse,
  AgentTextAttachment,
} from "@picode/protocol";

export interface DispatchPromptOptions {
  session: AgentSession;
  modelRuntime: ModelRuntime;
  text: string;
  mode?: AgentPromptMode;
  images?: AgentImageAttachment[];
  attachments?: AgentTextAttachment[];
  onBackgroundError: (sessionId: string, error: unknown) => void;
}

function sanitizeAttachmentAttr(name: string): string {
  return name.replace(/["<>]/g, "_").trim() || "file.txt";
}

function formatTextWithAttachments(
  promptText: string,
  attachments?: AgentTextAttachment[],
): string {
  if (!attachments || attachments.length === 0) {
    return promptText;
  }

  const formattedFiles = attachments
    .map(
      (file) =>
        `<attached_file name="${sanitizeAttachmentAttr(file.name)}">\n${file.content}\n</attached_file>`,
    )
    .join("\n\n");

  return `${formattedFiles}\n\n${promptText}`;
}

function toPiImages(images?: AgentImageAttachment[]): ImageContent[] {
  if (!images || images.length === 0) return [];
  return images.map((img) => ({
    type: "image" as const,
    data: img.data,
    mimeType: img.mimeType,
  }));
}

/**
 * Thin wrapper around Pi SDK's native `prompt()`, `steer()`, `followUp()`, and `abort()`
 * supporting multimodal `ImageContent[]` and external text file context blocks.
 */
export async function dispatchSessionInput(
  options: DispatchPromptOptions,
): Promise<{ response: AgentPromptResponse; runPromise?: Promise<void> }> {
  const trimmed = options.text.trim();
  const hasImages = Boolean(options.images && options.images.length > 0);
  const hasAttachments = Boolean(options.attachments && options.attachments.length > 0);

  if (!trimmed && !hasImages && !hasAttachments) {
    throw new Error("Prompt text must not be empty");
  }

  const { session, modelRuntime, mode = "prompt", onBackgroundError } = options;
  const fullText = formatTextWithAttachments(
    trimmed || "Please analyze the attached content.",
    options.attachments,
  );
  const piImages = toPiImages(options.images);

  if (hasImages && session.model && !session.model.input?.includes("image")) {
    throw new Error(
      `Model "${session.model.provider}/${session.model.id}" does not support image inputs. Switch to a vision-capable model in Settings.`,
    );
  }

  if (session.isStreaming) {
    if (mode === "followUp") {
      const disposition = await session.followUp(
        fullText,
        piImages.length > 0 ? piImages : undefined,
      );
      return {
        response: {
          sessionId: session.sessionId,
          disposition: disposition === "queued" ? "queued" : "handled",
        },
      };
    }

    const disposition = await session.steer(fullText, piImages.length > 0 ? piImages : undefined);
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

  const runPromise = session
    .prompt(fullText, piImages.length > 0 ? { images: piImages } : undefined)
    .catch((err: unknown) => {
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
