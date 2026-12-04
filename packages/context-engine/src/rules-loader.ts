import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";
import {
  normalizePathSlashes,
  type ProjectRule,
  type RuleMode,
  type RuleSource,
} from "@picode/protocol";

export interface LoadProjectRulesOptions {
  workspaceRoot: string;
  agentDir?: string;
}

export interface SelectRulesInput {
  targetPaths?: readonly string[];
  manualRuleNames?: readonly string[];
  queryText?: string;
}

export interface SelectRulesOutput {
  activeRules: ProjectRule[];
  intelligentIndexRules: ProjectRule[];
}

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseGlobListValue(rawValue: string): string[] {
  const trimmed = rawValue.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner
      .split(",")
      .map((item) => stripQuotes(item))
      .map((item) => normalizePathSlashes(item))
      .filter(Boolean);
  }
  return trimmed
    .split(",")
    .map((item) => stripQuotes(item))
    .map((item) => normalizePathSlashes(item))
    .filter(Boolean);
}

function normalizeRuleMode(raw: string | undefined, hasGlobs: boolean): RuleMode {
  const cleaned = stripQuotes(raw ?? "").toLowerCase();
  if (
    cleaned === "always" ||
    cleaned === "glob" ||
    cleaned === "intelligent" ||
    cleaned === "manual"
  ) {
    return cleaned;
  }
  return hasGlobs ? "glob" : "always";
}

/**
 * Parse a markdown rule file with optional YAML frontmatter (`description`, `mode`, `globs`).
 */
export function parseRuleMarkdown(
  raw: string,
  meta: {
    name: string;
    source: RuleSource;
    relPath: string;
  },
): ProjectRule {
  const frontmatterMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  let description = meta.name;
  let explicitMode: string | undefined;
  const globs: string[] = [];
  let body = raw.trim();

  if (frontmatterMatch) {
    const yamlBlock = frontmatterMatch[1] ?? "";
    body = (frontmatterMatch[2] ?? "").trim();

    let readingGlobsList = false;
    for (const line of yamlBlock.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;

      if (readingGlobsList) {
        const listItemMatch = trimmed.match(/^-\s+(.+)$/);
        if (listItemMatch?.[1]) {
          globs.push(...parseGlobListValue(listItemMatch[1]));
          continue;
        }
        readingGlobsList = false;
      }

      const keyVal = trimmed.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!keyVal?.[1]) continue;
      const key = keyVal[1].toLowerCase();
      const val = keyVal[2] ?? "";

      if (key === "description") {
        description = stripQuotes(val) || meta.name;
      } else if (key === "mode") {
        explicitMode = val;
      } else if (key === "globs" || key === "glob") {
        if (!val.trim()) {
          readingGlobsList = true;
        } else {
          globs.push(...parseGlobListValue(val));
        }
      }
    }
  }

  const mode = normalizeRuleMode(explicitMode, globs.length > 0);
  const id = `${meta.source}:${meta.name}`;
  return {
    id,
    name: meta.name,
    source: meta.source,
    relPath: normalizePathSlashes(meta.relPath),
    description,
    mode,
    globs,
    body,
    estimatedTokens: estimateTextTokens(body),
  };
}

function escapeRegExpChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Convert a glob pattern (`*`, `**`, `?`, `{a,b}`) into a cross-platform RegExp.
 */
export function globToRegExp(globPattern: string): RegExp {
  const cleaned = normalizePathSlashes(globPattern.trim()).replace(/^\.\//, "");
  let regex = "^";
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i] ?? "";
    if (ch === "*" && cleaned[i + 1] === "*") {
      if (cleaned[i + 2] === "/") {
        regex += "(?:.*/)?";
        i += 3;
      } else {
        regex += ".*";
        i += 2;
      }
      continue;
    }
    if (ch === "*") {
      regex += "[^/]*";
      i += 1;
      continue;
    }
    if (ch === "?") {
      regex += "[^/]";
      i += 1;
      continue;
    }
    if (ch === "{") {
      const closeIdx = cleaned.indexOf("}", i + 1);
      if (closeIdx > i + 1) {
        const alts = cleaned
          .slice(i + 1, closeIdx)
          .split(",")
          .map((alt) => Array.from(alt).map(escapeRegExpChar).join(""));
        regex += `(?:${alts.join("|")})`;
        i = closeIdx + 1;
        continue;
      }
    }
    regex += escapeRegExpChar(ch);
    i += 1;
  }

  regex += "$";
  const flags = process.platform === "win32" ? "i" : "";
  return new RegExp(regex, flags);
}

/**
 * Match a workspace-relative path against a glob pattern safely across Windows/POSIX slashes.
 */
export function matchGlob(globPattern: string, targetRelPath: string): boolean {
  const normalizedTarget = normalizePathSlashes(targetRelPath).replace(/^\.\//, "");
  if (!normalizedTarget) return false;
  const matcher = globToRegExp(globPattern);
  if (matcher.test(normalizedTarget)) return true;

  // Support filename-only patterns such as "*.tsx" against nested paths.
  if (!globPattern.includes("/")) {
    const base = normalizedTarget.split("/").pop() ?? "";
    return matcher.test(base);
  }
  return false;
}

function collectMarkdownFiles(dirPath: string): string[] {
  if (!existsSync(dirPath)) return [];
  const results: string[] = [];
  const stack = [dirPath];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        results.push(fullPath);
      }
    }
  }

  return results.sort((a, b) => a.localeCompare(b));
}

/**
 * Load root `AGENTS.md`, project `.picode/rules/*.md`, and optional global `<agentDir>/rules/*.md`.
 */
export function loadProjectRules(options: LoadProjectRulesOptions): ProjectRule[] {
  const rules: ProjectRule[] = [];
  const workspaceRoot = options.workspaceRoot;

  if (options.agentDir) {
    const globalRulesDir = join(options.agentDir, "rules");
    for (const filePath of collectMarkdownFiles(globalRulesDir)) {
      const rel = normalizePathSlashes(relative(globalRulesDir, filePath));
      const name = basename(filePath, extname(filePath));
      const raw = readFileSync(filePath, "utf8");
      rules.push(
        parseRuleMarkdown(raw, {
          name,
          source: "global-rule",
          relPath: `.picode-global/rules/${rel}`,
        }),
      );
    }
  }

  const agentsPath = join(workspaceRoot, "AGENTS.md");
  if (existsSync(agentsPath)) {
    const raw = readFileSync(agentsPath, "utf8").trim();
    if (raw) {
      rules.push({
        id: "agents-md:root",
        name: "AGENTS.md",
        source: "agents-md",
        relPath: "AGENTS.md",
        description: "Repository-wide agent guide (AGENTS.md)",
        mode: "always",
        globs: [],
        body: raw,
        estimatedTokens: estimateTextTokens(raw),
      });
    }
  }

  const projectRulesDir = join(workspaceRoot, ".picode", "rules");
  for (const filePath of collectMarkdownFiles(projectRulesDir)) {
    const rel = normalizePathSlashes(relative(workspaceRoot, filePath));
    const name = basename(filePath, extname(filePath));
    const raw = readFileSync(filePath, "utf8");
    rules.push(
      parseRuleMarkdown(raw, {
        name,
        source: "project-rule",
        relPath: rel,
      }),
    );
  }

  return rules;
}

function extractManualRuleRefs(queryText: string | undefined): Set<string> {
  const refs = new Set<string>();
  if (!queryText) return refs;
  const regex = /(?:^|\s)@(?:rule:)?([A-Za-z0-9._-]+)/g;
  for (const match of queryText.matchAll(regex)) {
    if (match[1]) {
      refs.add(match[1].toLowerCase());
    }
  }
  return refs;
}

function tokenizeKeywords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_\u4e00-\u9fa5]+/)
    .filter((token) => token.length >= 3);
}

/**
 * Resolve which loaded rules should inject their full body (`activeRules`)
 * versus appear as compact metadata descriptions (`intelligentIndexRules`).
 */
export function selectRulesForContext(
  rules: readonly ProjectRule[],
  input: SelectRulesInput = {},
): SelectRulesOutput {
  const targetPaths = (input.targetPaths ?? [])
    .map((p) => normalizePathSlashes(p).replace(/^\.\//, ""))
    .filter(Boolean);
  const manualRefs = extractManualRuleRefs(input.queryText);
  for (const explicit of input.manualRuleNames ?? []) {
    if (explicit.trim()) manualRefs.add(explicit.trim().toLowerCase());
  }

  const queryKeywords = new Set(tokenizeKeywords(input.queryText ?? ""));
  const activeRules: ProjectRule[] = [];
  const intelligentIndexRules: ProjectRule[] = [];

  for (const rule of rules) {
    if (rule.mode === "always") {
      activeRules.push(rule);
      continue;
    }

    if (rule.mode === "glob") {
      const hit =
        targetPaths.length > 0 &&
        rule.globs.some((glob) => targetPaths.some((target) => matchGlob(glob, target)));
      if (hit) {
        activeRules.push(rule);
      }
      continue;
    }

    if (rule.mode === "manual") {
      if (manualRefs.has(rule.name.toLowerCase())) {
        activeRules.push(rule);
      }
      continue;
    }

    // mode === "intelligent": always include compact index entry; auto-promote on strong relevance.
    intelligentIndexRules.push(rule);
    if (manualRefs.has(rule.name.toLowerCase())) {
      activeRules.push(rule);
      continue;
    }
    if (queryKeywords.size > 0) {
      const descKeywords = tokenizeKeywords(`${rule.name} ${rule.description}`);
      let overlap = 0;
      for (const kw of descKeywords) {
        if (queryKeywords.has(kw)) overlap += 1;
      }
      if (overlap >= 2) {
        activeRules.push(rule);
      }
    }
  }

  return { activeRules, intelligentIndexRules };
}
