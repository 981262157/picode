import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import {
  type GetRunOptionsResponse,
  normalizePathSlashes,
  type PackageManagerKind,
  type ProjectScriptItem,
} from "@picode/protocol";
import { resolveSafeWorkspacePath } from "./fs-service.js";

export interface ResolvedExecutionPlan {
  supported: boolean;
  label: string;
  commandLine: string;
  spawnFile: string;
  spawnArgs: string[];
  cwd: string;
  envOverrides?: Record<string, string>;
  reason?: string;
}

export interface RunResolverDeps {
  platform?: NodeJS.Platform;
  execPath?: string;
  pathExists?: (filePath: string) => boolean;
  isRegularFile?: (filePath: string) => boolean;
  readText?: (filePath: string) => string;
  findExecutable?: (name: string) => { path: string; version?: string } | null;
}

interface CachedProbe {
  expiresAt: number;
  result: { path: string; version?: string } | null;
}

const PROBE_CACHE_TTL_MS = 30_000;
const probeCache = new Map<string, CachedProbe>();

function assertSafeArg(value: string): string {
  if (/[\0\r\n]/.test(value)) {
    throw new Error("Command arguments cannot contain null bytes or line breaks");
  }
  return value;
}

/**
 * Quote a single argument safely for Windows PowerShell 5.1 single-quoted literals.
 * Single quotes prevent variable (`$var`) and subexpression (`$(...)`) expansion.
 */
export function quotePowerShellArg(arg: string): string {
  const safe = assertSafeArg(arg);
  return `'${safe.replace(/'/g, "''")}'`;
}

/** Quote a single argument safely for POSIX shells (`/bin/sh`, `bash`). */
export function quotePosixArg(arg: string): string {
  const safe = assertSafeArg(arg);
  return `'${safe.replace(/'/g, `'"'"'`)}'`;
}

/** Format a human-readable and injection-safe command line for the target shell platform. */
export function formatQuotedCommand(
  executable: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  envOverrides?: Record<string, string>,
): string {
  if (platform === "win32") {
    const core = `& ${[executable, ...args].map(quotePowerShellArg).join(" ")}`;
    if (!envOverrides || Object.keys(envOverrides).length === 0) {
      return core;
    }
    const envPrefix = Object.entries(envOverrides)
      .map(([key, val]) => `$env:${assertSafeArg(key)}=${quotePowerShellArg(val)}`)
      .join("; ");
    return `${envPrefix}; ${core}`;
  }

  const core = [executable, ...args].map(quotePosixArg).join(" ");
  if (!envOverrides || Object.keys(envOverrides).length === 0) {
    return core;
  }
  const envPrefix = Object.entries(envOverrides)
    .map(([key, val]) => `${assertSafeArg(key)}=${quotePosixArg(val)}`)
    .join(" ");
  return `${envPrefix} ${core}`;
}

/** Wrap a PowerShell core command so `$LASTEXITCODE` and `$?` propagate faithfully on exit. */
export function wrapPowerShellExitCommand(coreCommand: string): string {
  return `$global:LASTEXITCODE = 0; ${coreCommand}; if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE } elseif (-not $?) { exit 1 } else { exit 0 }`;
}

/** Parse Node semver string and return true when native TypeScript type stripping is active unflagged (>= 22.18 / 23.6 / 24+). */
export function hasNativeTypeScriptSupport(versionText: string | undefined): boolean {
  if (!versionText) return false;
  const match = versionText.trim().match(/^v?(\d+)\.(\d+)/);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major >= 24) return true;
  if (major === 23) return minor >= 6;
  if (major === 22) return minor >= 18;
  return false;
}

function defaultIsRegularFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function defaultFindExecutable(name: string): { path: string; version?: string } | null {
  const now = Date.now();
  const cached = probeCache.get(name);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }

  let result: { path: string; version?: string } | null = null;
  try {
    const locator = process.platform === "win32" ? "where.exe" : "which";
    const raw = execFileSync(locator, [name], {
      encoding: "utf8",
      timeout: 2500,
      windowsHide: true,
    });
    const candidates = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    // Prefer non-WindowsApps entries first (avoid 0-byte Windows Store Python alias stub)
    const ordered =
      process.platform === "win32"
        ? [
            ...candidates.filter((c) => !c.toLowerCase().includes("\\microsoft\\windowsapps\\")),
            ...candidates.filter((c) => c.toLowerCase().includes("\\microsoft\\windowsapps\\")),
          ]
        : candidates;

    const versionFlag = name === "node" ? "-v" : "--version";
    for (const candidate of ordered) {
      if (process.platform === "win32" && /\.(cmd|bat)$/i.test(candidate)) {
        result = { path: candidate };
        break;
      }
      try {
        const version = execFileSync(candidate, [versionFlag], {
          encoding: "utf8",
          timeout: 2500,
          windowsHide: true,
        }).trim();
        result = { path: candidate, version };
        break;
      } catch {
        // try next candidate
      }
    }
  } catch {
    result = null;
  }

  probeCache.set(name, { expiresAt: now + PROBE_CACHE_TTL_MS, result });
  return result;
}

function findWorkspaceTsxCli(
  workspaceRoot: string,
  absFilePath: string,
  pathExists: (filePath: string) => boolean,
): string | null {
  let dir = dirname(absFilePath);
  const normRoot = normalizePathSlashes(resolve(workspaceRoot)).toLowerCase();

  while (true) {
    const candidate = join(dir, "node_modules", "tsx", "dist", "cli.mjs");
    if (pathExists(candidate)) {
      return candidate;
    }
    const normDir = normalizePathSlashes(resolve(dir)).toLowerCase();
    if (normDir === normRoot) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function findWorkspacePython(
  workspaceRoot: string,
  platform: NodeJS.Platform,
  pathExists: (filePath: string) => boolean,
): string | null {
  const relCandidates =
    platform === "win32"
      ? [join(".venv", "Scripts", "python.exe"), join("venv", "Scripts", "python.exe")]
      : [join(".venv", "bin", "python"), join("venv", "bin", "python")];

  for (const rel of relCandidates) {
    const abs = join(workspaceRoot, rel);
    if (pathExists(abs)) {
      return abs;
    }
  }
  return null;
}

export function detectWorkspacePackageManager(
  workspaceRoot: string,
  pathExists: (filePath: string) => boolean = existsSync,
): PackageManagerKind {
  if (pathExists(join(workspaceRoot, "pnpm-lock.yaml"))) return "pnpm";
  if (pathExists(join(workspaceRoot, "yarn.lock"))) return "yarn";
  if (pathExists(join(workspaceRoot, "bun.lock")) || pathExists(join(workspaceRoot, "bun.lockb"))) {
    return "bun";
  }
  return "npm";
}

export function readWorkspaceRunOptions(
  workspaceRoot: string | null,
  deps: Pick<RunResolverDeps, "pathExists" | "readText"> = {},
): GetRunOptionsResponse {
  if (!workspaceRoot) {
    return { hasWorkspace: false, packageManager: "npm", scripts: [] };
  }

  const pathExists = deps.pathExists ?? existsSync;
  const readText = deps.readText ?? ((p: string) => readFileSync(p, "utf8"));
  const packageManager = detectWorkspacePackageManager(workspaceRoot, pathExists);
  const pkgPath = join(workspaceRoot, "package.json");

  if (!pathExists(pkgPath)) {
    return { hasWorkspace: true, packageManager, scripts: [] };
  }

  try {
    const parsed = JSON.parse(readText(pkgPath)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { hasWorkspace: true, packageManager, scripts: [] };
    }
    const rawScripts = (parsed as { scripts?: unknown }).scripts;
    if (!rawScripts || typeof rawScripts !== "object" || Array.isArray(rawScripts)) {
      return { hasWorkspace: true, packageManager, scripts: [] };
    }

    const scripts: ProjectScriptItem[] = [];
    for (const [name, command] of Object.entries(rawScripts as Record<string, unknown>)) {
      if (name.trim().length > 0 && !/[\r\n\0]/.test(name) && typeof command === "string") {
        scripts.push({ name, command });
      }
    }
    return { hasWorkspace: true, packageManager, scripts };
  } catch {
    return { hasWorkspace: true, packageManager, scripts: [] };
  }
}

function unsupportedPlan(label: string, cwd: string, reason: string): ResolvedExecutionPlan {
  return {
    supported: false,
    label,
    commandLine: "",
    spawnFile: "",
    spawnArgs: [],
    cwd,
    reason,
  };
}

/** Resolve a workspace file execution plan safely with cross-language fallback rules. */
export function resolveFileRunPlan(
  workspaceRoot: string,
  rawRelPath: string,
  deps: RunResolverDeps = {},
): ResolvedExecutionPlan {
  const platform = deps.platform ?? process.platform;
  const execPath = deps.execPath ?? process.execPath;
  const pathExists = deps.pathExists ?? existsSync;
  const isRegularFile = deps.isRegularFile ?? defaultIsRegularFile;
  const findExecutable = deps.findExecutable ?? defaultFindExecutable;

  const { absPath, relPath } = resolveSafeWorkspacePath(workspaceRoot, rawRelPath);
  const label = relPath;

  if (!isRegularFile(absPath)) {
    return unsupportedPlan(label, workspaceRoot, `File not found in workspace: ${relPath}`);
  }

  const ext = extname(relPath).toLowerCase();
  const osRelPath = platform === "win32" ? relPath.replace(/\//g, "\\") : relPath;

  if (ext === ".ts" || ext === ".mts" || ext === ".cts" || ext === ".tsx" || ext === ".jsx") {
    const tsxCli = findWorkspaceTsxCli(workspaceRoot, absPath, pathExists);
    const nodeBin = findExecutable("node");

    if (tsxCli) {
      const runtimeFile = nodeBin ? nodeBin.path : execPath;
      const envOverrides = nodeBin ? undefined : { ELECTRON_RUN_AS_NODE: "1" };
      return {
        supported: true,
        label,
        commandLine: formatQuotedCommand(runtimeFile, [tsxCli, osRelPath], platform, envOverrides),
        spawnFile: runtimeFile,
        spawnArgs: [tsxCli, osRelPath],
        cwd: workspaceRoot,
        envOverrides,
      };
    }

    const globalTsx = findExecutable("tsx");
    if (globalTsx) {
      const commandLine = formatQuotedCommand(globalTsx.path, [osRelPath], platform);
      if (platform === "win32" && /\.(cmd|bat)$/i.test(globalTsx.path)) {
        const psCore = `& ${quotePowerShellArg(globalTsx.path)} ${quotePowerShellArg(osRelPath)}`;
        return {
          supported: true,
          label,
          commandLine,
          spawnFile: findExecutable("pwsh")?.path ?? "powershell.exe",
          spawnArgs: ["-NoLogo", "-NoProfile", "-Command", wrapPowerShellExitCommand(psCore)],
          cwd: workspaceRoot,
        };
      }
      return {
        supported: true,
        label,
        commandLine,
        spawnFile: globalTsx.path,
        spawnArgs: [osRelPath],
        cwd: workspaceRoot,
      };
    }

    if (ext === ".tsx" || ext === ".jsx") {
      return unsupportedPlan(
        label,
        workspaceRoot,
        `Running ${ext} directly requires tsx installed in the workspace or PATH.`,
      );
    }

    if (nodeBin && hasNativeTypeScriptSupport(nodeBin.version)) {
      return {
        supported: true,
        label,
        commandLine: formatQuotedCommand(nodeBin.path, [osRelPath], platform),
        spawnFile: nodeBin.path,
        spawnArgs: [osRelPath],
        cwd: workspaceRoot,
      };
    }

    const envOverrides = { ELECTRON_RUN_AS_NODE: "1" };
    return {
      supported: true,
      label,
      commandLine: formatQuotedCommand(execPath, [osRelPath], platform, envOverrides),
      spawnFile: execPath,
      spawnArgs: [osRelPath],
      cwd: workspaceRoot,
      envOverrides,
    };
  }

  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
    const nodeBin = findExecutable("node");
    if (nodeBin) {
      return {
        supported: true,
        label,
        commandLine: formatQuotedCommand(nodeBin.path, [osRelPath], platform),
        spawnFile: nodeBin.path,
        spawnArgs: [osRelPath],
        cwd: workspaceRoot,
      };
    }
    const envOverrides = { ELECTRON_RUN_AS_NODE: "1" };
    return {
      supported: true,
      label,
      commandLine: formatQuotedCommand(execPath, [osRelPath], platform, envOverrides),
      spawnFile: execPath,
      spawnArgs: [osRelPath],
      cwd: workspaceRoot,
      envOverrides,
    };
  }

  if (ext === ".py") {
    const venvPy = findWorkspacePython(workspaceRoot, platform, pathExists);
    const pythonCmd =
      venvPy ??
      (platform === "win32"
        ? (findExecutable("python")?.path ?? findExecutable("py")?.path)
        : (findExecutable("python3")?.path ?? findExecutable("python")?.path));

    if (!pythonCmd) {
      return unsupportedPlan(
        label,
        workspaceRoot,
        "Python interpreter (python / python3 / py) was not found in .venv or PATH.",
      );
    }
    return {
      supported: true,
      label,
      commandLine: formatQuotedCommand(pythonCmd, [osRelPath], platform),
      spawnFile: pythonCmd,
      spawnArgs: [osRelPath],
      cwd: workspaceRoot,
    };
  }

  if (ext === ".ps1") {
    const pwsh = findExecutable("pwsh")?.path;
    const psExe = platform === "win32" ? (pwsh ?? "powershell.exe") : pwsh;
    if (!psExe) {
      return unsupportedPlan(label, workspaceRoot, "PowerShell (pwsh) was not found on PATH.");
    }
    const args = ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", osRelPath];
    return {
      supported: true,
      label,
      commandLine: formatQuotedCommand(psExe, args, platform),
      spawnFile: psExe,
      spawnArgs: args,
      cwd: workspaceRoot,
    };
  }

  if (ext === ".sh") {
    const posixRelPath = normalizePathSlashes(relPath);
    const bash = findExecutable("bash")?.path;
    if (!bash) {
      return unsupportedPlan(label, workspaceRoot, "bash was not found on PATH.");
    }
    return {
      supported: true,
      label,
      commandLine: formatQuotedCommand(bash, [posixRelPath], platform),
      spawnFile: bash,
      spawnArgs: [posixRelPath],
      cwd: workspaceRoot,
    };
  }

  return unsupportedPlan(
    label,
    workspaceRoot,
    `Unsupported file type for direct execution: ${ext || "(no extension)"}`,
  );
}

/** Resolve a workspace package.json script execution plan safely without bare shell interpolation. */
export function resolveScriptRunPlan(
  workspaceRoot: string,
  scriptName: string,
  deps: RunResolverDeps = {},
): ResolvedExecutionPlan {
  const platform = deps.platform ?? process.platform;
  const findExecutable = deps.findExecutable ?? defaultFindExecutable;
  const options = readWorkspaceRunOptions(workspaceRoot, deps);
  const label = `${options.packageManager} run ${scriptName}`;

  const matched = options.scripts.find((item) => item.name === scriptName);
  if (!matched) {
    return unsupportedPlan(
      label,
      workspaceRoot,
      `Script "${scriptName}" was not found in workspace package.json.`,
    );
  }

  const args = ["run", scriptName];
  const commandLine = formatQuotedCommand(options.packageManager, args, platform);

  if (platform === "win32") {
    const psExe = findExecutable("pwsh")?.path ?? "powershell.exe";
    const psCore = `& ${quotePowerShellArg(options.packageManager)} ${args.map(quotePowerShellArg).join(" ")}`;
    return {
      supported: true,
      label,
      commandLine,
      spawnFile: psExe,
      spawnArgs: ["-NoLogo", "-NoProfile", "-Command", wrapPowerShellExitCommand(psCore)],
      cwd: workspaceRoot,
    };
  }

  const resolvedPm = findExecutable(options.packageManager)?.path ?? options.packageManager;
  return {
    supported: true,
    label,
    commandLine,
    spawnFile: resolvedPm,
    spawnArgs: args,
    cwd: workspaceRoot,
  };
}
