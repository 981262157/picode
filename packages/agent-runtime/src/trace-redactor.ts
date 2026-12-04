const PATTERN_REDACTIONS: Array<[RegExp, string]> = [
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]"],
  [/\b(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, "$1[REDACTED]"],
  [/\b(sk-(?:proj-|ant-|live-|test-)?)[A-Za-z0-9_-]{8,}/g, "$1[REDACTED]"],
  [/\b(ghp_|github_pat_|glpat-)[A-Za-z0-9_-]{8,}/g, "$1[REDACTED]"],
  [/\b(xox[baprs]-)[A-Za-z0-9-]{8,}/g, "$1[REDACTED]"],
  [/\b(AIza)[0-9A-Za-z_-]{12,}/g, "$1[REDACTED]"],
  [/\b(AKIA)[0-9A-Z]{16}\b/g, "$1[REDACTED]"],
  [
    /((?:api[_-]?key|apikey|secret|password|passwd|authorization|x-api-key)\s*[:=]\s*["']?)([^\s"';,&\n]{6,})(["']?)/gi,
    "$1[REDACTED]$3",
  ],
  [/(https?:\/\/)([^:\s/@]+):([^@\s/@]+)@/gi, "$1[REDACTED]:[REDACTED]@"],
];

/**
 * Strip API keys, bearer tokens, basic-auth URLs, and registered runtime secrets
 * before persisting telemetry traces to SQLite or rendering in Insights UI.
 */
export function redactTraceText(
  input: string,
  extraSecrets: ReadonlyArray<string> = [],
  maxLength = 400,
): string {
  if (!input) return "";
  let output = input;

  for (const secret of extraSecrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 6 && output.includes(trimmed)) {
      output = output.split(trimmed).join("[REDACTED]");
    }
  }

  for (const [pattern, replacement] of PATTERN_REDACTIONS) {
    output = output.replace(pattern, replacement);
  }

  if (output.length > maxLength) {
    return `${output.slice(0, maxLength - 3)}...`;
  }
  return output;
}
