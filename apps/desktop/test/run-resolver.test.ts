import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  detectWorkspacePackageManager,
  formatQuotedCommand,
  hasNativeTypeScriptSupport,
  quotePosixArg,
  quotePowerShellArg,
  readWorkspaceRunOptions,
  resolveFileRunPlan,
  resolveScriptRunPlan,
  wrapPowerShellExitCommand,
} from "../src/main/run-resolver.js";

const tempDirs: string[] = [];

function makeTempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "picode-run-resolver-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("run-resolver shell quoting and runtime fallback (Slice 2.5)", () => {
  it("quotes PowerShell 5.1 arguments safely against spaces and injection metacharacters", () => {
    expect(quotePowerShellArg("src/my 'test' $var; whoami.ts")).toBe(
      "'src/my ''test'' $var; whoami.ts'",
    );
    expect(quotePosixArg("src/my 'test'.sh")).toBe("'src/my '\"'\"'test'\"'\"'.sh'");
    expect(() => quotePowerShellArg("bad\nwhoami")).toThrow();
    expect(() => quotePosixArg("bad\0arg")).toThrow();

    expect(
      formatQuotedCommand("C:\\Program Files\\nodejs\\node.exe", ["src/a b.ts"], "win32"),
    ).toBe("& 'C:\\Program Files\\nodejs\\node.exe' 'src/a b.ts'");
    expect(wrapPowerShellExitCommand("& 'node' 'a.ts'")).toContain("exit $LASTEXITCODE");
  });

  it("detects native TS stripping thresholds accurately", () => {
    expect(hasNativeTypeScriptSupport("v20.18.0")).toBe(false);
    expect(hasNativeTypeScriptSupport("v22.17.1")).toBe(false);
    expect(hasNativeTypeScriptSupport("v22.18.0")).toBe(true);
    expect(hasNativeTypeScriptSupport("v23.6.0")).toBe(true);
    expect(hasNativeTypeScriptSupport("v24.13.0")).toBe(true);
  });

  it("prioritizes workspace local tsx over global node/tsx for .ts files", () => {
    const ws = makeTempWorkspace();
    mkdirSync(join(ws, "src"), { recursive: true });
    mkdirSync(join(ws, "node_modules", "tsx", "dist"), { recursive: true });
    const tsxCli = join(ws, "node_modules", "tsx", "dist", "cli.mjs");
    writeFileSync(tsxCli, "", "utf8");
    writeFileSync(join(ws, "src", "main.ts"), "console.log(1);\n", "utf8");

    const plan = resolveFileRunPlan(ws, "src/main.ts", {
      platform: "win32",
      execPath: "C:\\electron\\electron.exe",
      findExecutable: (name) =>
        name === "node" ? { path: "C:\\nodejs\\node.exe", version: "v24.13.0" } : null,
    });

    expect(plan.supported).toBe(true);
    expect(plan.spawnFile).toBe("C:\\nodejs\\node.exe");
    expect(plan.spawnArgs).toEqual([tsxCli, "src\\main.ts"]);
    expect(plan.envOverrides).toBeUndefined();
  });

  it("falls back to ELECTRON_RUN_AS_NODE=1 when system node is missing or older than 22.18", () => {
    const ws = makeTempWorkspace();
    writeFileSync(join(ws, "app.ts"), "const n: number = 1;\n", "utf8");

    const noNodePlan = resolveFileRunPlan(ws, "app.ts", {
      platform: "win32",
      execPath: "C:\\Program Files\\Pi-Code\\electron.exe",
      findExecutable: () => null,
    });
    expect(noNodePlan.supported).toBe(true);
    expect(noNodePlan.spawnFile).toBe("C:\\Program Files\\Pi-Code\\electron.exe");
    expect(noNodePlan.spawnArgs).toEqual(["app.ts"]);
    expect(noNodePlan.envOverrides).toEqual({ ELECTRON_RUN_AS_NODE: "1" });
    expect(noNodePlan.commandLine).toContain("$env:ELECTRON_RUN_AS_NODE='1'");

    const oldNodePlan = resolveFileRunPlan(ws, "app.ts", {
      platform: "win32",
      execPath: "C:\\electron.exe",
      findExecutable: (name) =>
        name === "node" ? { path: "C:\\node18\\node.exe", version: "v18.20.0" } : null,
    });
    expect(oldNodePlan.supported).toBe(true);
    expect(oldNodePlan.spawnFile).toBe("C:\\electron.exe");
    expect(oldNodePlan.envOverrides).toEqual({ ELECTRON_RUN_AS_NODE: "1" });
  });

  it("resolves Python, PowerShell, Bash, and blocks unsupported files and path traversal", () => {
    const ws = makeTempWorkspace();
    writeFileSync(join(ws, "script.py"), "print('hi')\n", "utf8");
    writeFileSync(join(ws, "task.ps1"), "Write-Output 'ok'\n", "utf8");
    writeFileSync(join(ws, "build.sh"), "echo ok\n", "utf8");
    writeFileSync(join(ws, "notes.md"), "# doc\n", "utf8");

    const pyPlan = resolveFileRunPlan(ws, "script.py", {
      platform: "win32",
      findExecutable: (name) => (name === "py" ? { path: "C:\\Windows\\py.exe" } : null),
    });
    expect(pyPlan.supported).toBe(true);
    expect(pyPlan.spawnFile).toBe("C:\\Windows\\py.exe");

    const psPlan = resolveFileRunPlan(ws, "task.ps1", {
      platform: "win32",
      findExecutable: () => null,
    });
    expect(psPlan.supported).toBe(true);
    expect(psPlan.spawnFile).toBe("powershell.exe");
    expect(psPlan.spawnArgs).toContain("-ExecutionPolicy");
    expect(psPlan.spawnArgs).toContain("Bypass");

    const shPlan = resolveFileRunPlan(ws, "build.sh", {
      platform: "linux",
      findExecutable: (name) => (name === "bash" ? { path: "/bin/bash" } : null),
    });
    expect(shPlan.supported).toBe(true);
    expect(shPlan.spawnFile).toBe("/bin/bash");
    expect(shPlan.spawnArgs).toEqual(["build.sh"]);

    const mdPlan = resolveFileRunPlan(ws, "notes.md", {
      platform: "win32",
      findExecutable: () => null,
    });
    expect(mdPlan.supported).toBe(false);
    expect(mdPlan.reason).toContain(".md");

    expect(() => resolveFileRunPlan(ws, "../escape.ts")).toThrow();
  });

  it("reads package.json scripts, detects lockfile PM, and quotes project scripts safely", () => {
    const ws = makeTempWorkspace();
    writeFileSync(join(ws, "pnpm-lock.yaml"), "", "utf8");
    writeFileSync(
      join(ws, "package.json"),
      JSON.stringify({
        name: "demo",
        scripts: {
          dev: "vite",
          "weird:script;echo": "node -v",
        },
      }),
      "utf8",
    );

    expect(detectWorkspacePackageManager(ws)).toBe("pnpm");
    const opts = readWorkspaceRunOptions(ws);
    expect(opts.packageManager).toBe("pnpm");
    expect(opts.scripts).toHaveLength(2);

    const scriptPlan = resolveScriptRunPlan(ws, "weird:script;echo", {
      platform: "win32",
      findExecutable: () => null,
    });
    expect(scriptPlan.supported).toBe(true);
    expect(scriptPlan.spawnFile).toBe("powershell.exe");
    expect(scriptPlan.spawnArgs[3]).toContain("& 'pnpm' 'run' 'weird:script;echo'");

    const missingPlan = resolveScriptRunPlan(ws, "missing-script", { platform: "win32" });
    expect(missingPlan.supported).toBe(false);
  });
});
