import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type SecretEncryptor, SettingsCenterService } from "@picode/agent-runtime";
import type {
  DeleteCustomProviderRequest,
  SaveProviderConfigRequest,
  SettingsState,
  TestProviderConnectionRequest,
  TestProviderConnectionResult,
  UiTheme,
  UpdateSettingsRequest,
} from "@picode/protocol";
import { app, BrowserWindow, safeStorage } from "electron";

export function getTitleBarOverlayTheme(theme: UiTheme): Electron.TitleBarOverlayOptions {
  if (theme === "light") {
    return {
      color: "#f3f3f3",
      symbolColor: "#1e1e1e",
      height: 35,
    };
  }
  return {
    color: "#181818",
    symbolColor: "#cccccc",
    height: 35,
  };
}

export class DesktopCredentialsStore {
  private readonly service: SettingsCenterService;
  private readonly agentDir: string;

  private constructor(service: SettingsCenterService, agentDir: string) {
    this.service = service;
    this.agentDir = agentDir;
  }

  /** Fast synchronous read of the UI theme hint so BrowserWindow paints with the right palette immediately. */
  static readThemeHint(agentDir?: string): UiTheme {
    try {
      const targetDir = agentDir ?? join(app.getPath("userData"), "pi-agent");
      const prefsPath = join(targetDir, "picode-preferences.json");
      if (!existsSync(prefsPath)) return "dark";
      const parsed = JSON.parse(readFileSync(prefsPath, "utf8")) as { theme?: unknown };
      return parsed.theme === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  }

  static async create(options?: {
    agentDir?: string;
    cwd?: string;
  }): Promise<DesktopCredentialsStore> {
    const agentDir = options?.agentDir ?? join(app.getPath("userData"), "pi-agent");
    const encryptor: SecretEncryptor = {
      isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
      encrypt: async (plaintext) =>
        (await safeStorage.encryptStringAsync(plaintext)).toString("base64"),
      decrypt: async (payload) => {
        const res = await safeStorage.decryptStringAsync(Buffer.from(payload, "base64"));
        return res.result;
      },
    };

    const service = await SettingsCenterService.create({
      agentDir,
      cwd: options?.cwd,
      encryptor,
    });
    return new DesktopCredentialsStore(service, agentDir);
  }

  getAgentDir(): string {
    return this.agentDir;
  }

  getService(): SettingsCenterService {
    return this.service;
  }

  getUiTheme(): UiTheme {
    return this.service.getUiPreferences().theme;
  }

  applyThemeToWindow(win: BrowserWindow, theme: UiTheme): void {
    if (win.isDestroyed()) return;
    win.setBackgroundColor(theme === "light" ? "#ffffff" : "#1f1f1f");
    if (typeof win.setTitleBarOverlay === "function") {
      win.setTitleBarOverlay(getTitleBarOverlayTheme(theme));
    }
  }

  applyThemeToAllWindows(theme: UiTheme): void {
    for (const win of BrowserWindow.getAllWindows()) {
      this.applyThemeToWindow(win, theme);
    }
  }

  setWorkspaceCwd(cwd: string): Promise<void> {
    return this.service.setWorkspaceCwd(cwd);
  }

  getState(): Promise<SettingsState> {
    return this.service.getState();
  }

  saveProviderConfig(req: SaveProviderConfigRequest): Promise<SettingsState> {
    return this.service.saveProviderConfig(req);
  }

  deleteCustomProvider(req: DeleteCustomProviderRequest): Promise<SettingsState> {
    return this.service.deleteCustomProvider(req);
  }

  testConnection(req: TestProviderConnectionRequest): Promise<TestProviderConnectionResult> {
    return this.service.testConnection(req);
  }

  async updateSettings(req: UpdateSettingsRequest): Promise<SettingsState> {
    const nextState = await this.service.updateSettings(req);
    if (req.theme !== undefined) {
      this.applyThemeToAllWindows(nextState.theme);
    }
    return nextState;
  }
}
