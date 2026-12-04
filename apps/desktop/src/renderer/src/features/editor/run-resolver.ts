import type { AppMessages } from "../../i18n";
import type { EditorTabState } from "../../stores/workspace-store";

export const DIRECT_RUNNABLE_EXTENSIONS = new Set([
  ".ts",
  ".mts",
  ".cts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".py",
  ".ps1",
  ".sh",
]);

export interface TabRunEligibility {
  runnable: boolean;
  ext: string;
  reason?: string;
}

export function getFileExtension(relPath: string): string {
  const slashIdx = relPath.lastIndexOf("/");
  const fileName = slashIdx === -1 ? relPath : relPath.slice(slashIdx + 1);
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0) return "";
  return fileName.slice(dotIdx).toLowerCase();
}

export function evaluateTabRunEligibility(
  tab: Pick<EditorTabState, "relPath" | "isBinary" | "tooLarge"> | null,
  messages: AppMessages,
): TabRunEligibility {
  if (!tab) {
    return { runnable: false, ext: "", reason: messages.runner.noActiveFile };
  }

  const ext = getFileExtension(tab.relPath);
  if (tab.isBinary) {
    return { runnable: false, ext, reason: messages.runner.binaryDisabled };
  }
  if (tab.tooLarge) {
    return { runnable: false, ext, reason: messages.runner.tooLargeDisabled };
  }
  if (!DIRECT_RUNNABLE_EXTENSIONS.has(ext)) {
    return {
      runnable: false,
      ext,
      reason: messages.runner.unsupportedExtension(ext),
    };
  }

  return { runnable: true, ext };
}
