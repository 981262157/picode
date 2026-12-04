import {
  type ContextItemKind,
  type ContextPackItem,
  type ContextPackResult,
  type ContextPriorityTier,
  normalizePathSlashes,
  type ProjectRule,
} from "@picode/protocol";
import { estimateTextTokens } from "./rules-loader.js";

export interface RawContextCandidate {
  id: string;
  tier: ContextPriorityTier;
  kind: ContextItemKind;
  title: string;
  relPath?: string;
  content: string;
}

export interface PackContextOptions {
  budgetTokens?: number;
  systemInstructions?: string;
  activeRules?: readonly ProjectRule[];
  intelligentIndexRules?: readonly ProjectRule[];
  candidates?: readonly RawContextCandidate[];
}

export interface ExtractedMentions {
  fileRefs: string[];
  ruleRefs: string[];
  hasProblemsRef: boolean;
  hasSelectionRef: boolean;
}

const DEFAULT_CONTEXT_BUDGET_TOKENS = 4000;
const TIER_ORDER: readonly ContextPriorityTier[] = ["P0", "P1", "P2", "P3"];

/**
 * Extract explicit `@file`, `@rule`, `@problems`, and `@selection` references from prompt text.
 */
export function extractContextMentions(promptText: string): ExtractedMentions {
  const fileRefs = new Set<string>();
  const ruleRefs = new Set<string>();
  let hasProblemsRef = false;
  let hasSelectionRef = false;

  const quotedFileRegex = /(?:^|\s)@(?:file:)?"([^"]+)"/g;
  for (const match of promptText.matchAll(quotedFileRegex)) {
    if (match[1]) fileRefs.add(normalizePathSlashes(match[1]));
  }

  const tokenRegex = /(?:^|\s)@([A-Za-z0-9_./:-]+)/g;
  for (const match of promptText.matchAll(tokenRegex)) {
    const token = match[1];
    if (!token) continue;
    const lower = token.toLowerCase();
    if (lower === "problems") {
      hasProblemsRef = true;
      continue;
    }
    if (lower === "selection") {
      hasSelectionRef = true;
      continue;
    }
    if (lower.startsWith("rule:")) {
      const ruleName = token.slice(5).trim();
      if (ruleName) ruleRefs.add(ruleName);
      continue;
    }
    if (lower.startsWith("file:")) {
      const filePath = token.slice(5).trim();
      if (filePath) fileRefs.add(normalizePathSlashes(filePath));
      continue;
    }
    if (token.includes("/") || /\.[A-Za-z0-9]+$/.test(token)) {
      fileRefs.add(normalizePathSlashes(token));
    }
  }

  return {
    fileRefs: [...fileRefs],
    ruleRefs: [...ruleRefs],
    hasProblemsRef,
    hasSelectionRef,
  };
}

function formatRuleCandidate(rule: ProjectRule): RawContextCandidate {
  const header = `[Rule: ${rule.name} | mode=${rule.mode} | source=${rule.relPath}]`;
  return {
    id: `rule:${rule.id}`,
    tier: "P0",
    kind: "rule",
    title: rule.name,
    relPath: rule.relPath,
    content: `${header}\n${rule.body}`.trim(),
  };
}

function formatIntelligentIndex(rules: readonly ProjectRule[]): RawContextCandidate | null {
  if (rules.length === 0) return null;
  const lines = rules.map((r) => `- @rule:${r.name} (${r.relPath}): ${r.description}`);
  return {
    id: "rule-index:intelligent",
    tier: "P0",
    kind: "rule_index",
    title: "Available Intelligent Project Rules",
    content: `Available contextual rules (read file or cite @rule:<name> if needed):\n${lines.join("\n")}`,
  };
}

function truncateContentToTokens(content: string, maxTokens: number): string {
  const maxChars = Math.max(64, maxTokens * 4 - 24);
  if (content.length <= maxChars) return content;
  return `${content.slice(0, maxChars)}\n...[truncated to fit context budget]`;
}

/**
 * Pack rules, explicit mentions, retrieved AST/Ripgrep snippets, and anchors strictly
 * by P0 -> P1 -> P2 -> P3 tier priority within `budgetTokens`, deduplicating overlapping paths.
 */
export function packContext(options: PackContextOptions): ContextPackResult {
  const budgetTokens = Math.max(64, options.budgetTokens ?? DEFAULT_CONTEXT_BUDGET_TOKENS);
  const allCandidates: RawContextCandidate[] = [];

  if (options.systemInstructions?.trim()) {
    allCandidates.push({
      id: "p0:system-instructions",
      tier: "P0",
      kind: "rule",
      title: "System Instructions",
      content: options.systemInstructions.trim(),
    });
  }

  for (const rule of options.activeRules ?? []) {
    allCandidates.push(formatRuleCandidate(rule));
  }

  const indexCandidate = formatIntelligentIndex(options.intelligentIndexRules ?? []);
  if (indexCandidate) {
    allCandidates.push(indexCandidate);
  }

  for (const candidate of options.candidates ?? []) {
    allCandidates.push(candidate);
  }

  const seenIds = new Set<string>();
  const explicitFilePaths = new Set<string>();
  const packed: ContextPackItem[] = [];
  const droppedIds: string[] = [];
  let usedTokens = 0;

  for (const tier of TIER_ORDER) {
    for (const candidate of allCandidates) {
      if (candidate.tier !== tier) continue;
      if (seenIds.has(candidate.id)) continue;
      seenIds.add(candidate.id);

      const normalizedRel = candidate.relPath
        ? normalizePathSlashes(candidate.relPath).toLowerCase()
        : undefined;

      // Avoid duplicating whole explicit files with lower-tier retrieval snippets for the same file.
      if (candidate.kind === "explicit" && normalizedRel) {
        explicitFilePaths.add(normalizedRel);
      } else if (
        candidate.kind === "retrieval" &&
        normalizedRel &&
        explicitFilePaths.has(normalizedRel)
      ) {
        droppedIds.push(candidate.id);
        continue;
      }

      const content = candidate.content.trim();
      if (!content) continue;
      const tokens = estimateTextTokens(content);
      const remaining = budgetTokens - usedTokens;

      if (tokens <= remaining) {
        packed.push({
          id: candidate.id,
          tier: candidate.tier,
          kind: candidate.kind,
          title: candidate.title,
          ...(candidate.relPath ? { relPath: normalizePathSlashes(candidate.relPath) } : {}),
          content,
          tokens,
        });
        usedTokens += tokens;
        continue;
      }

      // P0 and P1 try partial fit when budget still allows meaningful content (>= 32 tokens).
      if ((tier === "P0" || tier === "P1") && remaining >= 32) {
        const truncated = truncateContentToTokens(content, remaining);
        const truncatedTokens = Math.min(remaining, estimateTextTokens(truncated));
        packed.push({
          id: candidate.id,
          tier: candidate.tier,
          kind: candidate.kind,
          title: candidate.title,
          ...(candidate.relPath ? { relPath: normalizePathSlashes(candidate.relPath) } : {}),
          content: truncated,
          tokens: truncatedTokens,
        });
        usedTokens += truncatedTokens;
      } else {
        droppedIds.push(candidate.id);
      }
    }
  }

  const systemSections: string[] = [];
  const userSections: string[] = [];
  for (const item of packed) {
    if (item.kind === "rule" || item.kind === "rule_index") {
      systemSections.push(item.content);
    } else {
      const tag = item.relPath ? `### ${item.title} (${item.relPath})` : `### ${item.title}`;
      userSections.push(`${tag}\n${item.content}`);
    }
  }

  return {
    items: packed,
    droppedIds,
    totalTokens: usedTokens,
    budgetTokens,
    systemPromptAddon: systemSections.join("\n\n"),
    userContextPrefix: userSections.join("\n\n"),
  };
}
