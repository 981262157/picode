/** Normalize backslashes to POSIX forward slashes for cross-platform path consistency. */
export function normalizePathSlashes(fsPath: string): string {
  return fsPath.replace(/\\/g, "/");
}

/**
 * Convert an absolute local filesystem path to a canonical `file://` URI,
 * normalizing Windows drive letters to lowercase for LSP and Monaco alignment.
 */
export function pathToFileUri(fsPath: string): string {
  const normalized = normalizePathSlashes(fsPath);
  // Windows drive path e.g. D:/vscode/picode -> file:///d:/vscode/picode
  if (/^[a-zA-Z]:\//.test(normalized)) {
    const drive = normalized[0]?.toLowerCase() ?? "c";
    return encodeURI(`file:///${drive}${normalized.slice(1)}`);
  }
  const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return encodeURI(`file://${prefixed}`);
}

/**
 * Compare two filesystem paths. Uses case-insensitive comparison when `platform === "win32"`
 * or when both paths carry Windows drive prefixes; pure and browser-safe with no `process` global.
 */
export function isSameNormalizedPath(a: string, b: string, platform?: string): boolean {
  const normA = normalizePathSlashes(a);
  const normB = normalizePathSlashes(b);
  const isWindows =
    platform === "win32" ||
    (platform === undefined && /^[a-zA-Z]:\//.test(normA) && /^[a-zA-Z]:\//.test(normB));
  if (isWindows) {
    return normA.toLowerCase() === normB.toLowerCase();
  }
  return normA === normB;
}
