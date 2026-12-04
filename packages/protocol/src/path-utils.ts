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
  const encodePath = (p: string) => encodeURI(p).replace(/#/g, "%23").replace(/\?/g, "%3F");
  // Windows drive path e.g. D:/vscode/picode -> file:///d:/vscode/picode
  if (/^[a-zA-Z]:\//.test(normalized)) {
    const drive = normalized[0]?.toLowerCase() ?? "c";
    return encodePath(`file:///${drive}${normalized.slice(1)}`);
  }
  const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return encodePath(`file://${prefixed}`);
}

/**
 * Convert a `file://` URI (including Windows `file:///d:/...` or encoded `file:///D%3A/...`)
 * into a POSIX-slash local filesystem path, or return null for non-file URIs.
 */
export function fileUriToPath(uri: string): string | null {
  if (!/^file:\/\//i.test(uri)) {
    return null;
  }
  const withoutScheme = uri.slice("file://".length);
  const qIdx = withoutScheme.indexOf("?");
  const hIdx = withoutScheme.indexOf("#");
  const cutIdx = qIdx === -1 ? hIdx : hIdx === -1 ? qIdx : Math.min(qIdx, hIdx);
  const body = cutIdx === -1 ? withoutScheme : withoutScheme.slice(0, cutIdx);

  let rawPath: string;
  if (body.startsWith("/")) {
    rawPath = body;
  } else {
    const slashIdx = body.indexOf("/");
    if (slashIdx === -1) {
      return null;
    }
    const host = body.slice(0, slashIdx);
    const rest = body.slice(slashIdx);
    if (host.toLowerCase() === "localhost") {
      rawPath = rest;
    } else {
      try {
        return normalizePathSlashes(`//${host}${decodeURIComponent(rest)}`);
      } catch {
        return null;
      }
    }
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return null;
  }

  if (/^\/[a-zA-Z]:\//.test(decodedPath)) {
    return normalizePathSlashes(decodedPath.slice(1));
  }
  if (/^\/[a-zA-Z]:$/.test(decodedPath)) {
    return normalizePathSlashes(`${decodedPath.slice(1)}/`);
  }
  return normalizePathSlashes(decodedPath);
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
