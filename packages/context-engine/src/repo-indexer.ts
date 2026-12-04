import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { promisify } from "node:util";
import { type IndexedSymbol, type IndexedSymbolKind, normalizePathSlashes } from "@picode/protocol";

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set([
  ".git",
  ".next",
  ".turbo",
  ".vscode",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "out",
]);

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".md",
]);

const MAX_FILE_BYTES = 256 * 1024;
const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "what",
  "how",
  "when",
  "where",
  "why",
  "are",
  "was",
  "were",
  "can",
  "could",
  "should",
  "would",
  "please",
  "file",
  "code",
]);

export interface RetrievedSnippet {
  relPath: string;
  title: string;
  content: string;
  score: number;
  line: number;
}

const TS_DECLARATION_PATTERNS: ReadonlyArray<{ kind: IndexedSymbolKind; pattern: RegExp }> = [
  {
    kind: "function",
    pattern: /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
  },
  {
    kind: "class",
    pattern: /^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
  },
  {
    kind: "interface",
    pattern: /^(?:export\s+)?interface\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
  },
  {
    kind: "type",
    pattern: /^(?:export\s+)?type\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>]+>)?\s*=/,
  },
  {
    kind: "enum",
    pattern: /^(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
  },
  {
    kind: "const",
    pattern:
      /^(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|[A-Za-z0-9_]+\s*=>)/,
  },
];

/**
 * Extract structured declaration symbols and signatures from TS/JS, Python, or Markdown files.
 */
export function extractSymbolsFromSource(relPath: string, content: string): IndexedSymbol[] {
  const normalizedRel = normalizePathSlashes(relPath);
  const ext = extname(normalizedRel).toLowerCase();
  const lines = content.split(/\r?\n/);
  const symbols: IndexedSymbol[] = [];

  if (ext === ".md") {
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i] ?? "";
      const headingMatch = lineText.match(/^(#{1,3})\s+(.+?)\s*$/);
      if (headingMatch?.[2]) {
        symbols.push({
          relPath: normalizedRel,
          name: headingMatch[2].trim(),
          kind: "heading",
          line: i + 1,
          signature: lineText.trim(),
        });
      }
    }
    return symbols;
  }

  if (ext === ".py") {
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i] ?? "";
      const defMatch = lineText.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^)]*\)/);
      if (defMatch?.[1]) {
        symbols.push({
          relPath: normalizedRel,
          name: defMatch[1],
          kind: "function",
          line: i + 1,
          signature: lineText.trim(),
        });
        continue;
      }
      const classMatch = lineText.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (classMatch?.[1]) {
        symbols.push({
          relPath: normalizedRel,
          name: classMatch[1],
          kind: "class",
          line: i + 1,
          signature: lineText.trim(),
        });
      }
    }
    return symbols;
  }

  // TS/JS AST-inspired lexical signature extraction skipping block comments.
  let inBlockComment = false;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (inBlockComment) {
      if (trimmed.includes("*/")) {
        inBlockComment = false;
      }
      continue;
    }
    if (trimmed.startsWith("/*")) {
      if (!trimmed.includes("*/")) {
        inBlockComment = true;
      }
      continue;
    }
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

    const cleanSig = trimmed.replace(/\{[\s\S]*$/, "").trim();
    for (const entry of TS_DECLARATION_PATTERNS) {
      const match = trimmed.match(entry.pattern);
      if (match?.[1]) {
        symbols.push({
          relPath: normalizedRel,
          name: match[1],
          kind: entry.kind,
          line: i + 1,
          signature: cleanSig || trimmed,
        });
        break;
      }
    }
  }

  return symbols;
}

/**
 * Collect searchable source files in deterministic order while skipping large/ignored paths.
 */
export function collectWorkspaceFiles(workspaceRoot: string, maxFiles = 600): string[] {
  if (!existsSync(workspaceRoot)) return [];
  const results: string[] = [];
  const queue: string[] = [workspaceRoot];

  while (queue.length > 0 && results.length < maxFiles) {
    const current = queue.shift();
    if (!current) break;

    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          queue.push(fullPath);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (!CODE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      try {
        if (statSync(fullPath).size <= MAX_FILE_BYTES) {
          results.push(normalizePathSlashes(relative(workspaceRoot, fullPath)));
        }
      } catch {
        // Ignore transiently unreadable files
      }
    }
  }

  return results;
}

/**
 * Build an in-memory symbol index for the workspace root.
 */
export async function indexWorkspaceSymbols(
  workspaceRoot: string,
  options: { maxFiles?: number } = {},
): Promise<IndexedSymbol[]> {
  const relPaths = collectWorkspaceFiles(workspaceRoot, options.maxFiles ?? 600);
  const allSymbols: IndexedSymbol[] = [];

  for (const relPath of relPaths) {
    try {
      const content = readFileSync(join(workspaceRoot, relPath), "utf8");
      allSymbols.push(...extractSymbolsFromSource(relPath, content));
    } catch {
      // Skip unreadable file
    }
  }

  return allSymbols;
}

function extractQueryTerms(query: string): string[] {
  const rawTerms = query
    .replace(/@[^\s]+/g, " ")
    .split(/[^A-Za-z0-9_$\u4e00-\u9fa5]+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 2 && !STOP_WORDS.has(term.toLowerCase()));
  return Array.from(new Set(rawTerms));
}

async function tryRipgrepHitPaths(
  workspaceRoot: string,
  terms: readonly string[],
): Promise<Set<string>> {
  const hitPaths = new Set<string>();
  if (terms.length === 0) return hitPaths;

  const pattern = terms
    .slice(0, 6)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  try {
    const { stdout } = await execFileAsync(
      "rg",
      ["-l", "--ignore-case", "--max-count=1", pattern, "."],
      {
        cwd: workspaceRoot,
        timeout: 1500,
        maxBuffer: 256 * 1024,
      },
    );
    for (const line of stdout.split(/\r?\n/)) {
      const cleaned = normalizePathSlashes(line.trim()).replace(/^\.\//, "");
      if (cleaned) hitPaths.add(cleaned);
    }
  } catch {
    // rg binary unavailable or exited non-zero on no matches; pure Node fallback remains authoritative.
  }
  return hitPaths;
}

/**
 * Retrieve concise symbol signatures & local code windows relevant to `query` without whole-file dumps.
 */
export async function searchRelevantSnippets(options: {
  workspaceRoot: string;
  query: string;
  symbols?: readonly IndexedSymbol[];
  excludePaths?: readonly string[];
  maxSnippets?: number;
}): Promise<RetrievedSnippet[]> {
  const terms = extractQueryTerms(options.query);
  if (terms.length === 0) return [];

  const lowerTerms = terms.map((t) => t.toLowerCase());
  const excludeSet = new Set(
    (options.excludePaths ?? []).map((p) => normalizePathSlashes(p).toLowerCase()),
  );
  const maxSnippets = options.maxSnippets ?? 6;
  const symbols = options.symbols ?? (await indexWorkspaceSymbols(options.workspaceRoot));
  const rgHits = await tryRipgrepHitPaths(options.workspaceRoot, terms);

  const scoredSymbols: Array<{ symbol: IndexedSymbol; score: number }> = [];
  for (const sym of symbols) {
    if (excludeSet.has(sym.relPath.toLowerCase())) continue;

    const nameLower = sym.name.toLowerCase();
    const sigLower = sym.signature.toLowerCase();
    const pathLower = sym.relPath.toLowerCase();
    let score = rgHits.has(sym.relPath) ? 2 : 0;

    for (const term of lowerTerms) {
      if (nameLower === term) {
        score += 12;
      } else if (nameLower.includes(term)) {
        score += 7;
      } else if (sigLower.includes(term)) {
        score += 4;
      } else if (pathLower.includes(term)) {
        score += 3;
      }
    }

    if (score >= 4) {
      scoredSymbols.push({ symbol: sym, score });
    }
  }

  scoredSymbols.sort((a, b) => b.score - a.score || a.symbol.line - b.symbol.line);

  const snippets: RetrievedSnippet[] = [];
  const seenKeys = new Set<string>();
  const fileCache = new Map<string, string[]>();

  for (const item of scoredSymbols) {
    if (snippets.length >= maxSnippets) break;
    const { symbol, score } = item;
    const dedupKey = `${symbol.relPath}:${Math.floor(symbol.line / 12)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    let lines = fileCache.get(symbol.relPath);
    if (!lines) {
      try {
        lines = readFileSync(join(options.workspaceRoot, symbol.relPath), "utf8").split(/\r?\n/);
        fileCache.set(symbol.relPath, lines);
      } catch {
        continue;
      }
    }

    const startLine = Math.max(1, symbol.line - 1);
    const endLine = Math.min(lines.length, symbol.line + 9);
    const windowBody = lines
      .slice(startLine - 1, endLine)
      .map((lineText, idx) => `${startLine + idx}: ${lineText}`)
      .join("\n");

    snippets.push({
      relPath: symbol.relPath,
      title: `${symbol.relPath}:${symbol.line} (${symbol.kind} ${symbol.name})`,
      content: `${symbol.signature}\n${windowBody}`,
      score,
      line: symbol.line,
    });
  }

  return snippets;
}
