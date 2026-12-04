import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type DiagnosticItem,
  type DiagnosticSeverity,
  type DiagnosticSource,
  normalizePathSlashes,
  pathToFileUri,
} from "@picode/protocol";

export interface CliCheckRunOptions {
  workspaceRoot: string;
  sources?: DiagnosticSource[];
  signal?: AbortSignal;
  timeoutMs?: number;
  extraSearchRoots?: string[];
}

export interface CliCheckRunResult {
  items: DiagnosticItem[];
  ranSources: DiagnosticSource[];
  checkerErrors: string[];
}

export interface ResolvedToolExecutable {
  command: string;
  baseArgs: string[];
  isNodeScript: boolean;
  shell: boolean;
}

interface EslintJsonMessage {
  ruleId?: string | null;
  severity?: number;
  message?: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
}

interface EslintJsonFileResult {
  filePath?: string;
  messages?: EslintJsonMessage[];
}

interface CommandExecutionResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError?: string;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const ANSI_ESCAPE_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const TSC_PAREN_LINE_REGEX = /^(.+?)\((\d+),(\d+)\):\s+(error|warning|message)\s+(TS\d+):\s+(.*)$/;
const TSC_COLON_LINE_REGEX = /^(.+?):(\d+):(\d+)\s+-\s+(error|warning|message)\s+(TS\d+):\s+(.*)$/;
const TSC_GLOBAL_LINE_REGEX = /^(error|warning|message)\s+(TS\d+):\s+(.*)$/;

const ESLINT_CONFIG_FILES = [
  "eslint.config.js",
  "eslint.config.mjs",
  "eslint.config.cjs",
  "eslint.config.ts",
  "eslint.config.mts",
  "eslint.config.cts",
  ".eslintrc",
  ".eslintrc.js",
  ".eslintrc.cjs",
  ".eslintrc.yaml",
  ".eslintrc.yml",
  ".eslintrc.json",
] as const;

/**
 * Strip ANSI color sequences so CLI parsers match reliably regardless of terminal formatting.
 */
export function stripAnsi(input: string): string {
  return input.replace(ANSI_ESCAPE_PATTERN, "");
}

/**
 * Normalize an arbitrary file path relative to workspaceRoot with POSIX forward slashes.
 */
export function toWorkspaceDiagnosticFile(
  rawFilePath: string,
  workspaceRoot: string | null,
): { file: string; uri: string } {
  const cleaned = rawFilePath.trim();
  if (!workspaceRoot) {
    const normalized = normalizePathSlashes(cleaned);
    return {
      file: normalized,
      uri: isAbsolute(cleaned) ? pathToFileUri(cleaned) : normalized,
    };
  }

  const resolvedRoot = resolve(workspaceRoot);
  const absolutePath = isAbsolute(cleaned) ? resolve(cleaned) : resolve(resolvedRoot, cleaned);
  const relPath = relative(resolvedRoot, absolutePath);
  const normalizedRel = normalizePathSlashes(relPath);
  const isInsideWorkspace =
    normalizedRel.length > 0 && !normalizedRel.startsWith("..") && !isAbsolute(relPath);

  return {
    file: isInsideWorkspace ? normalizedRel : normalizePathSlashes(absolutePath),
    uri: pathToFileUri(absolutePath),
  };
}

/**
 * Create a deterministic identifier for a parsed diagnostic item.
 */
export function createDiagnosticId(
  source: DiagnosticSource,
  file: string,
  line: number,
  column: number,
  code: string | number | undefined,
  occurrenceIndex: number,
): string {
  return `${source}:${file}:${line}:${column}:${code ?? "none"}:${occurrenceIndex}`;
}

function nextOccurrence(counts: Map<string, number>, key: string): number {
  const current = counts.get(key) ?? 0;
  counts.set(key, current + 1);
  return current;
}

function mapTscSeverity(level: string): DiagnosticSeverity {
  if (level === "error") {
    return "error";
  }
  if (level === "warning") {
    return "warning";
  }
  return "info";
}

function mapEslintSeverity(level: number | undefined): DiagnosticSeverity {
  if (level === 2) {
    return "error";
  }
  if (level === 1) {
    return "warning";
  }
  return "info";
}

/**
 * Parse stdout/stderr from `tsc --noEmit` into normalized DiagnosticItem records.
 * Supports both classic `file(line,col): error TSxxx: msg` and `file:line:col - error TSxxx: msg`
 * formats, including indented multi-line continuation lines.
 */
export function parseTscOutput(output: string, workspaceRoot: string): DiagnosticItem[] {
  const lines = stripAnsi(output).split(/\r?\n/);
  const items: DiagnosticItem[] = [];
  const occurrences = new Map<string, number>();
  let activeItem: DiagnosticItem | null = null;

  for (const rawLine of lines) {
    const trimmedRight = rawLine.trimEnd();
    if (!trimmedRight.trim()) {
      activeItem = null;
      continue;
    }

    const parenMatch = TSC_PAREN_LINE_REGEX.exec(trimmedRight);
    const colonMatch = parenMatch ? null : TSC_COLON_LINE_REGEX.exec(trimmedRight);
    const fileMatch = parenMatch ?? colonMatch;

    if (fileMatch) {
      const [, rawPath, rawLineNum, rawColNum, rawLevel, code, message] = fileMatch;
      if (!rawPath || !rawLineNum || !rawColNum || !rawLevel || !code || message === undefined) {
        continue;
      }

      const line = Math.max(1, Number.parseInt(rawLineNum, 10));
      const column = Math.max(1, Number.parseInt(rawColNum, 10));
      const { file, uri } = toWorkspaceDiagnosticFile(rawPath, workspaceRoot);
      const countKey = `${file}:${line}:${column}:${code}`;
      const item: DiagnosticItem = {
        id: createDiagnosticId(
          "tsc",
          file,
          line,
          column,
          code,
          nextOccurrence(occurrences, countKey),
        ),
        file,
        uri,
        line,
        column,
        severity: mapTscSeverity(rawLevel),
        source: "tsc",
        code,
        message: message.trim(),
      };
      items.push(item);
      activeItem = item;
      continue;
    }

    const globalMatch = TSC_GLOBAL_LINE_REGEX.exec(trimmedRight);
    if (globalMatch) {
      const [, rawLevel, code, message] = globalMatch;
      if (!rawLevel || !code || message === undefined) {
        continue;
      }
      const { file, uri } = toWorkspaceDiagnosticFile("tsconfig.json", workspaceRoot);
      const countKey = `${file}:1:1:${code}`;
      const item: DiagnosticItem = {
        id: createDiagnosticId("tsc", file, 1, 1, code, nextOccurrence(occurrences, countKey)),
        file,
        uri,
        line: 1,
        column: 1,
        severity: mapTscSeverity(rawLevel),
        source: "tsc",
        code,
        message: message.trim(),
      };
      items.push(item);
      activeItem = item;
      continue;
    }

    // Continuation details in tsc output are indented below the primary diagnostic line.
    if (activeItem && /^\s+\S/.test(trimmedRight)) {
      activeItem.message = `${activeItem.message}\n${trimmedRight.trimEnd()}`;
      continue;
    }

    activeItem = null;
  }

  return items;
}

/**
 * Parse `eslint --format json` output into normalized DiagnosticItem records.
 * Tolerates non-JSON prelude lines emitted before the JSON array.
 */
export function parseEslintJsonOutput(jsonText: string, workspaceRoot: string): DiagnosticItem[] {
  const cleaned = stripAnsi(jsonText).trim();
  if (!cleaned) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const arrayStart = cleaned.indexOf("[");
    const arrayEnd = cleaned.lastIndexOf("]");
    if (arrayStart === -1 || arrayEnd <= arrayStart) {
      throw new Error("ESLint did not produce valid JSON diagnostics output.");
    }
    parsed = JSON.parse(cleaned.slice(arrayStart, arrayEnd + 1));
  }

  if (!Array.isArray(parsed)) {
    throw new Error("ESLint JSON output root value is not an array.");
  }

  const items: DiagnosticItem[] = [];
  const occurrences = new Map<string, number>();

  for (const entry of parsed as EslintJsonFileResult[]) {
    if (!entry || typeof entry.filePath !== "string" || !Array.isArray(entry.messages)) {
      continue;
    }

    const { file, uri } = toWorkspaceDiagnosticFile(entry.filePath, workspaceRoot);
    for (const msg of entry.messages) {
      if (!msg || typeof msg.message !== "string") {
        continue;
      }

      const line = Math.max(1, Number.isInteger(msg.line) ? (msg.line as number) : 1);
      const column = Math.max(1, Number.isInteger(msg.column) ? (msg.column as number) : 1);
      const code = msg.ruleId ?? undefined;
      const countKey = `${file}:${line}:${column}:${code ?? "none"}`;

      const item: DiagnosticItem = {
        id: createDiagnosticId(
          "eslint",
          file,
          line,
          column,
          code,
          nextOccurrence(occurrences, countKey),
        ),
        file,
        uri,
        line,
        column,
        severity: mapEslintSeverity(msg.severity),
        source: "eslint",
        message: msg.message,
      };

      if (code !== undefined) {
        item.code = code;
      }
      if (Number.isInteger(msg.endLine) && (msg.endLine as number) >= 1) {
        item.endLine = msg.endLine;
      }
      if (Number.isInteger(msg.endColumn) && (msg.endColumn as number) >= 1) {
        item.endColumn = msg.endColumn;
      }

      items.push(item);
    }
  }

  return items;
}

export function collectAncestorDirectories(startPaths: string[]): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();

  for (const startPath of startPaths) {
    let current = resolve(startPath);
    while (!seen.has(current)) {
      seen.add(current);
      dirs.push(current);
      const parent = dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }
  }

  return dirs;
}

/**
 * Resolve a CLI tool for execution without relying on shell wrappers when a JS entry exists.
 */
export function resolveToolExecutable(
  tool: "tsc" | "eslint",
  workspaceRoot: string,
  extraSearchRoots: string[] = [],
): ResolvedToolExecutable {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const searchDirs = collectAncestorDirectories([
    workspaceRoot,
    ...extraSearchRoots,
    moduleDir,
    process.cwd(),
  ]);

  const relativeScriptPath =
    tool === "tsc"
      ? join("node_modules", "typescript", "bin", "tsc")
      : join("node_modules", "eslint", "bin", "eslint.js");

  for (const dir of searchDirs) {
    const candidate = join(dir, relativeScriptPath);
    const unpackedCandidate = candidate.replace(/app\.asar([\\/])/g, "app.asar.unpacked$1");
    if (unpackedCandidate !== candidate && existsSync(unpackedCandidate)) {
      return {
        command: process.execPath,
        baseArgs: [unpackedCandidate],
        isNodeScript: true,
        shell: false,
      };
    }
    if (existsSync(candidate)) {
      return {
        command: process.execPath,
        baseArgs: [candidate],
        isNodeScript: true,
        shell: false,
      };
    }
  }

  const binFileName = process.platform === "win32" ? `${tool}.cmd` : tool;
  for (const dir of searchDirs) {
    const binCandidate = join(dir, "node_modules", ".bin", binFileName);
    if (existsSync(binCandidate)) {
      return {
        command: binCandidate,
        baseArgs: [],
        isNodeScript: false,
        shell: process.platform === "win32",
      };
    }
  }

  return {
    command: binFileName,
    baseArgs: [],
    isNodeScript: false,
    shell: process.platform === "win32",
  };
}

/**
 * Determine which tsconfig/jsconfig file is present at the workspace root.
 */
export function findTsConfigPath(workspaceRoot: string): string | null {
  const tsconfigPath = join(workspaceRoot, "tsconfig.json");
  if (existsSync(tsconfigPath)) {
    return tsconfigPath;
  }
  const jsconfigPath = join(workspaceRoot, "jsconfig.json");
  if (existsSync(jsconfigPath)) {
    return jsconfigPath;
  }
  return null;
}

/**
 * Detect whether ESLint configuration exists in the workspace root.
 */
export function hasEslintConfig(workspaceRoot: string): boolean {
  for (const filename of ESLINT_CONFIG_FILES) {
    if (existsSync(join(workspaceRoot, filename))) {
      return true;
    }
  }

  const packageJsonPath = join(workspaceRoot, "package.json");
  if (existsSync(packageJsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(packageJsonPath, "utf8")) as {
        eslintConfig?: unknown;
      };
      if (parsed.eslintConfig !== undefined) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

function executeCommand(
  executable: ResolvedToolExecutable,
  args: string[],
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<CommandExecutionResult> {
  return new Promise((resolvePromise) => {
    if (signal?.aborted) {
      resolvePromise({
        exitCode: null,
        stdout: "",
        stderr: "",
        timedOut: false,
        spawnError: "Check aborted",
      });
      return;
    }

    const env = executable.isNodeScript
      ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
      : { ...process.env };

    const child = spawn(executable.command, [...executable.baseArgs, ...args], {
      cwd,
      env,
      shell: executable.shell,
      windowsHide: true,
    });

    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    let settled = false;
    let timedOut = false;

    const finalize = (result: CommandExecutionResult) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolvePromise(result);
    };

    const onAbort = () => {
      child.kill();
      finalize({
        exitCode: null,
        stdout: stdoutChunks.join(""),
        stderr: stderrChunks.join(""),
        timedOut: false,
        spawnError: "Check aborted",
      });
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdoutChunks.push(chunk.toString());
    });

    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderrChunks.push(chunk.toString());
    });

    child.on("error", (error) => {
      finalize({
        exitCode: null,
        stdout: stdoutChunks.join(""),
        stderr: stderrChunks.join(""),
        timedOut,
        spawnError: error.message,
      });
    });

    child.on("close", (code) => {
      finalize({
        exitCode: code,
        stdout: stdoutChunks.join(""),
        stderr: stderrChunks.join(""),
        timedOut,
      });
    });
  });
}

async function runTscChecker(
  workspaceRoot: string,
  explicitlyRequested: boolean,
  options: CliCheckRunOptions,
): Promise<{ ran: boolean; items: DiagnosticItem[]; error?: string }> {
  const configPath = findTsConfigPath(workspaceRoot);
  if (!configPath) {
    return explicitlyRequested
      ? { ran: true, items: [], error: "No tsconfig.json or jsconfig.json found in workspace." }
      : { ran: false, items: [] };
  }

  const executable = resolveToolExecutable("tsc", workspaceRoot, options.extraSearchRoots);
  const result = await executeCommand(
    executable,
    ["--noEmit", "--pretty", "false", "-p", configPath],
    workspaceRoot,
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    options.signal,
  );

  if (result.spawnError) {
    return { ran: true, items: [], error: `tsc failed: ${result.spawnError}` };
  }
  if (result.timedOut) {
    return { ran: true, items: [], error: "tsc timed out before completing." };
  }

  const combined = [result.stdout, result.stderr].filter(Boolean).join("\n");
  const items = parseTscOutput(combined, workspaceRoot);

  if (result.exitCode !== 0 && items.length === 0) {
    const trimmed = stripAnsi(combined).trim();
    return {
      ran: true,
      items: [],
      error: trimmed || `tsc exited with code ${result.exitCode ?? "unknown"}.`,
    };
  }

  return { ran: true, items };
}

async function runEslintChecker(
  workspaceRoot: string,
  explicitlyRequested: boolean,
  options: CliCheckRunOptions,
): Promise<{ ran: boolean; items: DiagnosticItem[]; error?: string }> {
  if (!hasEslintConfig(workspaceRoot)) {
    return explicitlyRequested
      ? { ran: true, items: [], error: "No ESLint configuration found in workspace." }
      : { ran: false, items: [] };
  }

  const executable = resolveToolExecutable("eslint", workspaceRoot, options.extraSearchRoots);
  const result = await executeCommand(
    executable,
    ["--format", "json", "--no-color", "."],
    workspaceRoot,
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    options.signal,
  );

  if (result.spawnError) {
    return { ran: true, items: [], error: `eslint failed: ${result.spawnError}` };
  }
  if (result.timedOut) {
    return { ran: true, items: [], error: "eslint timed out before completing." };
  }

  try {
    const items = parseEslintJsonOutput(result.stdout, workspaceRoot);
    if (result.exitCode !== null && result.exitCode > 1 && items.length === 0) {
      const stderr = stripAnsi(result.stderr).trim();
      return {
        ran: true,
        items: [],
        error: stderr || `eslint exited with configuration error code ${result.exitCode}.`,
      };
    }
    return { ran: true, items };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const stderr = stripAnsi(result.stderr).trim();
    return {
      ran: true,
      items: [],
      error: stderr ? `${message} (${stderr})` : message,
    };
  }
}

/**
 * Run configured CLI project checkers (`tsc`, `eslint`) in pure Node.js and collect normalized diagnostics.
 */
export async function runCliChecks(options: CliCheckRunOptions): Promise<CliCheckRunResult> {
  const workspaceRoot = resolve(options.workspaceRoot);
  const requestedSources = options.sources;
  const runAll = !requestedSources || requestedSources.length === 0;

  const shouldRunTsc = runAll || requestedSources.includes("tsc");
  const shouldRunEslint = runAll || requestedSources.includes("eslint");

  const tasks: Array<
    Promise<{ source: DiagnosticSource; ran: boolean; items: DiagnosticItem[]; error?: string }>
  > = [];

  if (shouldRunTsc) {
    tasks.push(
      runTscChecker(workspaceRoot, !runAll, options).then((res) => ({
        source: "tsc" as const,
        ...res,
      })),
    );
  }

  if (shouldRunEslint) {
    tasks.push(
      runEslintChecker(workspaceRoot, !runAll, options).then((res) => ({
        source: "eslint" as const,
        ...res,
      })),
    );
  }

  const results = await Promise.all(tasks);
  const items: DiagnosticItem[] = [];
  const ranSources: DiagnosticSource[] = [];
  const checkerErrors: string[] = [];

  for (const res of results) {
    if (!res.ran) {
      continue;
    }
    ranSources.push(res.source);
    items.push(...res.items);
    if (res.error) {
      checkerErrors.push(res.error);
    }
  }

  return {
    items,
    ranSources,
    checkerErrors,
  };
}
