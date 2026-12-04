import type { GetRunOptionsResponse, StartRunRequest, StartRunResponse } from "@picode/protocol";
import type { WorkspaceFsService } from "./fs-service.js";
import type { PtyManager } from "./pty-manager.js";
import {
  readWorkspaceRunOptions,
  resolveFileRunPlan,
  resolveScriptRunPlan,
} from "./run-resolver.js";

const RUN_TERMINAL_PREFIX = "run-";

export class DesktopRunService {
  private readonly fsService: WorkspaceFsService;
  private readonly ptyManager: PtyManager;

  constructor(fsService: WorkspaceFsService, ptyManager: PtyManager) {
    this.fsService = fsService;
    this.ptyManager = ptyManager;
  }

  getRunOptions(): GetRunOptionsResponse {
    const workspaceRoot = this.fsService.getCurrentWorkspace()?.rootPath ?? null;
    return readWorkspaceRunOptions(workspaceRoot);
  }

  startRun(req: StartRunRequest): StartRunResponse {
    const workspaceRoot = this.fsService.getCurrentWorkspace()?.rootPath;
    if (!workspaceRoot) {
      return {
        started: false,
        label: "",
        commandLine: "",
        reason: "Open a workspace folder before running code.",
      };
    }

    const plan =
      req.mode === "file"
        ? req.relPath
          ? resolveFileRunPlan(workspaceRoot, req.relPath)
          : {
              supported: false,
              label: "",
              commandLine: "",
              spawnFile: "",
              spawnArgs: [],
              cwd: workspaceRoot,
              reason: "No file selected to run.",
            }
        : req.scriptName
          ? resolveScriptRunPlan(workspaceRoot, req.scriptName)
          : {
              supported: false,
              label: "",
              commandLine: "",
              spawnFile: "",
              spawnArgs: [],
              cwd: workspaceRoot,
              reason: "No package.json script selected.",
            };

    if (!plan.supported) {
      return {
        started: false,
        label: plan.label,
        commandLine: plan.commandLine,
        reason: plan.reason,
      };
    }

    // Stop any previous active Run PTY cleanly before spawning the new run session.
    this.ptyManager.killByPrefix(RUN_TERMINAL_PREFIX);

    const terminalInfo = this.ptyManager.createProcess({
      idPrefix: "run",
      file: plan.spawnFile,
      args: plan.spawnArgs,
      cwd: plan.cwd,
      cols: req.cols,
      rows: req.rows,
      label: plan.label,
      envOverrides: plan.envOverrides,
    });

    return {
      started: true,
      label: plan.label,
      commandLine: plan.commandLine,
      terminalInfo,
    };
  }
}
