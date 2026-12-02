import type {
  AgentImageAttachment,
  AgentTextAttachment,
  AllowedImageMimeType,
} from "@picode/protocol";

export const MAX_IMAGE_ATTACHMENTS = 5;
export const MAX_TEXT_ATTACHMENTS = 5;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_TEXT_BYTES = 256 * 1024;

export interface StagedImageItem extends AgentImageAttachment {
  id: string;
}

export interface StagedTextItem extends AgentTextAttachment {
  id: string;
  sizeBytes: number;
}

export type ParsedAttachmentResult =
  | { kind: "image"; item: StagedImageItem }
  | { kind: "text"; item: StagedTextItem };

export class AttachmentParseError extends Error {
  readonly reason: "too_large" | "unsupported";
  readonly fileName: string;

  constructor(reason: "too_large" | "unsupported", fileName: string, message: string) {
    super(message);
    this.name = "AttachmentParseError";
    this.reason = reason;
    this.fileName = fileName;
  }
}

const SUPPORTED_IMAGE_MIMES = new Set<AllowedImageMimeType>([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "log",
  "json",
  "jsonc",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "rs",
  "go",
  "java",
  "kt",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "css",
  "scss",
  "less",
  "html",
  "htm",
  "xml",
  "svg",
  "yaml",
  "yml",
  "toml",
  "ini",
  "conf",
  "cfg",
  "csv",
  "sql",
  "sh",
  "bash",
  "ps1",
  "bat",
  "cmd",
]);

export function isSupportedImageMime(mime: string): mime is AllowedImageMimeType {
  return SUPPORTED_IMAGE_MIMES.has(mime.toLowerCase() as AllowedImageMimeType);
}

export function isLikelyTextFile(file: Pick<File, "name" | "type">): boolean {
  const mime = file.type.toLowerCase();
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/javascript" ||
    mime === "application/typescript" ||
    mime === "application/x-yaml"
  ) {
    return true;
  }
  const dotIdx = file.name.lastIndexOf(".");
  if (dotIdx === -1) return false;
  const ext = file.name.slice(dotIdx + 1).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Unexpected FileReader result"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

let attachSeq = 1;
function nextAttachId(prefix: string): string {
  return `${prefix}-${attachSeq++}`;
}

export async function parseBrowserFileAttachment(file: File): Promise<ParsedAttachmentResult> {
  const normalizedMime = file.type.toLowerCase();
  if (isSupportedImageMime(normalizedMime)) {
    if (file.size > MAX_IMAGE_BYTES) {
      throw new AttachmentParseError("too_large", file.name, `Image exceeds 5MB: ${file.name}`);
    }
    const dataUrl = await readFileAsDataUrl(file);
    const commaIdx = dataUrl.indexOf(",");
    const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    return {
      kind: "image",
      item: {
        id: nextAttachId("img"),
        name: file.name || "screenshot.png",
        mimeType: normalizedMime,
        data: base64Data,
      },
    };
  }

  if (isLikelyTextFile(file)) {
    if (file.size > MAX_TEXT_BYTES) {
      throw new AttachmentParseError(
        "too_large",
        file.name,
        `Text file exceeds 256KB: ${file.name}`,
      );
    }
    const content = await file.text();
    if (content.includes("\0")) {
      throw new AttachmentParseError(
        "unsupported",
        file.name,
        `Binary content detected: ${file.name}`,
      );
    }
    return {
      kind: "text",
      item: {
        id: nextAttachId("txt"),
        name: file.name || "attachment.txt",
        content,
        ...(file.type ? { mimeType: file.type } : {}),
        sizeBytes: file.size,
      },
    };
  }

  throw new AttachmentParseError("unsupported", file.name, `Unsupported file: ${file.name}`);
}

export const CHAT_FILE_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,.txt,.md,.log,.json,.ts,.tsx,.js,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.css,.html,.xml,.yaml,.yml,.toml,.csv,.sql,.sh,.ps1";
