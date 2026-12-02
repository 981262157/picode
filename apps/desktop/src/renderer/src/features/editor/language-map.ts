const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonl: "json",
  jsonc: "json",
  md: "markdown",
  mdx: "markdown",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "xml",
  py: "python",
  rs: "rust",
  go: "go",
  java: "java",
  yaml: "yaml",
  yml: "yaml",
  sh: "shell",
  bash: "shell",
  ps1: "powershell",
  sql: "sql",
};

/** Infer a Monaco language identifier from a workspace-relative file path. */
export function inferMonacoLanguage(relPath: string): string {
  const lower = relPath.toLowerCase();
  const base = lower.split("/").pop() ?? lower;
  if (base === "dockerfile") return "dockerfile";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx === -1) return "plaintext";
  const ext = base.slice(dotIdx + 1);
  return EXTENSION_LANGUAGE_MAP[ext] ?? "plaintext";
}
