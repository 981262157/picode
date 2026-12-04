import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type {
  BeforeAgentStartEvent,
  BeforeAgentStartEventResult,
  ExtensionAPI,
  InlineExtension,
} from "@earendil-works/pi-coding-agent";
import {
  collectWorkspaceFiles,
  extractContextMentions,
  loadProjectRules,
  packContext,
  type RawContextCandidate,
  searchRelevantSnippets,
  selectRulesForContext,
} from "@picode/context-engine";
import {
  type ContextPackResult,
  type ListContextMentionsResponse,
  normalizePathSlashes,
} from "@picode/protocol";
import { isAllowedWorkspacePath } from "./safety-guard.js";

const MAX_EXPLICIT_FILE_BYTES = 64 * 1024;
const DEFAULT_CONTEXT_BUDGET_TOKENS = 3500;

export interface RulesInjectorOptions {
  /** Active workspace root directory containing AGENTS.md and .picode/rules/. */
  workspaceRoot: string;
  /** Optional global Pi-Code agent config directory for global rules. */
  agentDir?: string;
  /** Dynamic getter for currently open editor relative file paths (used for glob rule matching). */
  getTargetPaths?: () => readonly string[];
  /** Dynamic getter returning concise active diagnostics text when `@problems` is requested. */
  getProblemsSummary?: () => string | undefined;
  /** Token budget ceiling for injected rules + explicit mentions + retrieved snippets. */
  budgetTokens?: number;
}

function readSafeWorkspaceFile(workspaceRoot: string, rawRelPath: string): string | null {
  const check = isAllowedWorkspacePath(workspaceRoot, rawRelPath);
  if (!check.allowed || !check.relPath) return null;

  const fullPath = resolve(workspaceRoot, check.relPath);
  if (!existsSync(fullPath)) return null;
  try {
    const stat = statSync(fullPath);
    if (!stat.isFile() || stat.size > MAX_EXPLICIT_FILE_BYTES) return null;
    return readFileSync(fullPath, "utf8");
  } catch {
    return null;
  }
}

/**
 * Return workspace file paths, rules metadata, and current problem count for composer `@` autocomplete.
 */
export function listWorkspaceContextMentions(options: {
  workspaceRoot: string;
  agentDir?: string;
  problemCount?: number;
  maxFiles?: number;
}): ListContextMentionsResponse {
  const files = collectWorkspaceFiles(options.workspaceRoot, options.maxFiles ?? 250);
  const rules = loadProjectRules({
    workspaceRoot: options.workspaceRoot,
    agentDir: options.agentDir,
  }).map((r) => ({
    name: r.name,
    description: r.description,
    mode: r.mode,
  }));

  return {
    files,
    rules,
    problemCount: options.problemCount ?? 0,
  };
}

/**
 * Assemble the priority-packed context bundle (`rules` + `@file` + `@problems` + AST snippets)
 * for a single user prompt turn.
 */
export async function buildContextBundleForTurn(options: {
  workspaceRoot: string;
  agentDir?: string;
  promptText: string;
  openPaths?: readonly string[];
  problemsSummary?: string;
  budgetTokens?: number;
}): Promise<ContextPackResult> {
  const mentions = extractContextMentions(options.promptText);
  const targetPaths = Array.from(
    new Set([
      ...(options.openPaths ?? []).map((p) => normalizePathSlashes(p)),
      ...mentions.fileRefs,
    ]),
  );

  const rules = loadProjectRules({
    workspaceRoot: options.workspaceRoot,
    agentDir: options.agentDir,
  });

  const { activeRules, intelligentIndexRules } = selectRulesForContext(rules, {
    targetPaths,
    manualRuleNames: mentions.ruleRefs,
    queryText: options.promptText,
  });

  const candidates: RawContextCandidate[] = [];

  for (const relPath of mentions.fileRefs) {
    const content = readSafeWorkspaceFile(options.workspaceRoot, relPath);
    if (content === null) continue;
    candidates.push({
      id: `explicit:${normalizePathSlashes(relPath)}`,
      tier: "P1",
      kind: "explicit",
      title: `Referenced file @${relPath}`,
      relPath,
      content,
    });
  }

  if (mentions.hasProblemsRef && options.problemsSummary?.trim()) {
    candidates.push({
      id: "explicit:problems",
      tier: "P1",
      kind: "diagnostics",
      title: "Workspace Problems (@problems)",
      content: options.problemsSummary.trim(),
    });
  }

  const snippets = await searchRelevantSnippets({
    workspaceRoot: options.workspaceRoot,
    query: options.promptText,
    excludePaths: mentions.fileRefs,
    maxSnippets: 4,
  });

  for (const snippet of snippets) {
    candidates.push({
      id: `retrieval:${snippet.relPath}:${snippet.line}`,
      tier: "P2",
      kind: "retrieval",
      title: snippet.title,
      relPath: snippet.relPath,
      content: snippet.content,
    });
  }

  return packContext({
    budgetTokens: options.budgetTokens ?? DEFAULT_CONTEXT_BUDGET_TOKENS,
    activeRules,
    intelligentIndexRules,
    candidates,
  });
}

/**
 * Create an inline Pi extension hooking `before_agent_start` to inject matching `AGENTS.md`,
 * `.picode/rules/*.md`, explicit `@file` / `@problems` context, and relevant symbol snippets.
 */
export function createRulesInjectorExtension(options: RulesInjectorOptions): InlineExtension {
  return {
    name: "picode-rules-injector",
    factory: (pi: ExtensionAPI) => {
      pi.on(
        "before_agent_start",
        async (event: BeforeAgentStartEvent): Promise<BeforeAgentStartEventResult | undefined> => {
          const promptText = event.messageType === "user" ? event.prompt : "";
          const bundle = await buildContextBundleForTurn({
            workspaceRoot: options.workspaceRoot,
            agentDir: options.agentDir,
            promptText,
            openPaths: options.getTargetPaths?.(),
            problemsSummary: options.getProblemsSummary?.(),
            budgetTokens: options.budgetTokens,
          });

          const blocks: string[] = [];
          if (bundle.systemPromptAddon) {
            blocks.push(`<picode_rules>\n${bundle.systemPromptAddon}\n</picode_rules>`);
          }
          if (bundle.userContextPrefix) {
            blocks.push(
              `<picode_workspace_context>\n${bundle.userContextPrefix}\n</picode_workspace_context>`,
            );
          }

          if (blocks.length === 0) {
            return undefined;
          }

          return {
            systemPrompt: `${event.systemPrompt}\n\n${blocks.join("\n\n")}`,
          };
        },
      );
    },
  };
}
