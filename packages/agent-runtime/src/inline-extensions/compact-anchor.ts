import {
  type CompactionResult,
  compact,
  type ExtensionAPI,
  type ExtensionContext,
  type FileOperations,
  type InlineExtension,
  type SessionBeforeCompactEvent,
  type SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import { normalizePathSlashes } from "@picode/protocol";

export interface CompactAnchorOptions {
  workspaceRoot: string;
  /** Returns extra workspace decisions / pending ChangeSet / active file notes to keep post-compact. */
  getWorkspaceAnchors?: () => readonly string[];
}

function toStringHeaderMap(headers: unknown): Record<string, string> | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (typeof v === "string") {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Format touched files and workspace anchors into a concise durable block preserved across compaction.
 */
export function buildWorkspaceAnchorsSection(input: {
  fileOps: FileOperations;
  workspaceRoot?: string;
  extraAnchors?: readonly string[];
}): string {
  const modifiedSet = new Set<string>([
    ...Array.from(input.fileOps.written).map(normalizePathSlashes),
    ...Array.from(input.fileOps.edited).map(normalizePathSlashes),
  ]);
  const modifiedFiles = [...modifiedSet].sort();
  const readFiles = Array.from(input.fileOps.read)
    .map(normalizePathSlashes)
    .filter((f) => !modifiedSet.has(f))
    .sort();
  const lines: string[] = [];

  if (input.workspaceRoot) {
    lines.push(`Workspace root: ${normalizePathSlashes(input.workspaceRoot)}`);
  }
  if (modifiedFiles.length > 0) {
    lines.push(
      `Modified files (${modifiedFiles.length}): ${modifiedFiles.slice(0, 20).join(", ")}`,
    );
  }
  if (readFiles.length > 0) {
    lines.push(`Read files (${readFiles.length}): ${readFiles.slice(0, 20).join(", ")}`);
  }

  for (const anchor of input.extraAnchors ?? []) {
    const clean = anchor.trim();
    if (clean) lines.push(`- ${clean}`);
  }

  if (lines.length === 0) return "";
  return `<workspace_anchors>\n${lines.join("\n")}\n</workspace_anchors>`;
}

/**
 * Create an inline Pi extension hooking `session_before_compact` so modified files and
 * key workspace decisions remain anchored in compacted session summaries.
 */
export function createCompactAnchorExtension(options: CompactAnchorOptions): InlineExtension {
  return {
    name: "picode-compact-anchor",
    factory: (pi: ExtensionAPI) => {
      pi.on(
        "session_before_compact",
        async (
          event: SessionBeforeCompactEvent,
          ctx: ExtensionContext,
        ): Promise<SessionBeforeCompactResult | undefined> => {
          const anchorSection = buildWorkspaceAnchorsSection({
            fileOps: event.preparation.fileOps,
            workspaceRoot: options.workspaceRoot,
            extraAnchors: options.getWorkspaceAnchors?.(),
          });

          if (!anchorSection) {
            return undefined;
          }

          if (!ctx.model || !ctx.modelRegistry) {
            return undefined;
          }

          try {
            const auth = await ctx.modelRegistry.getApiKeyAndHeaders(ctx.model);
            if (!auth.ok) {
              return undefined;
            }

            const mergedInstructions = [
              event.customInstructions?.trim(),
              "Preserve all modified file paths, active rules, and architectural decisions listed in workspace anchors.",
            ]
              .filter(Boolean)
              .join("\n\n");

            const baseResult: CompactionResult = await compact(
              event.preparation,
              ctx.model,
              auth.apiKey,
              toStringHeaderMap(auth.headers),
              mergedInstructions,
              event.signal,
              ctx.thinkingLevel,
            );

            return {
              compaction: {
                ...baseResult,
                summary: `${baseResult.summary.trim()}\n\n${anchorSection}`,
              },
            };
          } catch {
            // If LLM compaction fails or aborts under custom offline scenarios, let Pi handle cleanly.
            return undefined;
          }
        },
      );
    },
  };
}
