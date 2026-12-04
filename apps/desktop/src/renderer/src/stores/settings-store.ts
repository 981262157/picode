import type {
  DeleteCustomProviderRequest,
  DeleteMcpServerRequest,
  McpStateSnapshot,
  SaveMcpServerRequest,
  SaveProviderConfigRequest,
  SettingsState,
  TestProviderConnectionRequest,
  TestProviderConnectionResult,
  ToggleMcpServerRequest,
  UiLocale,
  UiTheme,
  UpdateSettingsRequest,
} from "@picode/protocol";
import { create } from "zustand";

export type SettingsTab = "providers" | "models" | "mcp" | "appearance";

function applyDomTheme(theme: UiTheme): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
  }
}

interface SettingsStoreState {
  settings: SettingsState | null;
  mcpState: McpStateSnapshot | null;
  theme: UiTheme;
  locale: UiLocale;
  loading: boolean;
  saving: boolean;
  testing: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  lastTestResult: TestProviderConnectionResult | null;
  errorMessage: string | null;

  hydrateSettings: () => Promise<void>;
  hydrateMcpState: () => Promise<void>;
  saveMcpServer: (req: SaveMcpServerRequest) => Promise<void>;
  toggleMcpServer: (req: ToggleMcpServerRequest) => Promise<void>;
  deleteMcpServer: (req: DeleteMcpServerRequest) => Promise<void>;
  saveProviderConfig: (req: SaveProviderConfigRequest) => Promise<void>;
  deleteCustomProvider: (req: DeleteCustomProviderRequest) => Promise<void>;
  testProviderConnection: (
    req: TestProviderConnectionRequest,
  ) => Promise<TestProviderConnectionResult>;
  updateSettings: (req: UpdateSettingsRequest) => Promise<void>;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  clearTestResult: () => void;
  clearError: () => void;
}

export const useSettingsStore = create<SettingsStoreState>((set) => ({
  settings: null,
  mcpState: null,
  theme: "dark",
  locale: "en",
  loading: false,
  saving: false,
  testing: false,
  settingsOpen: false,
  settingsTab: "providers",
  lastTestResult: null,
  errorMessage: null,

  hydrateSettings: async () => {
    set({ loading: true, errorMessage: null });
    try {
      const state = await window.picodeBridge.getSettingsState();
      applyDomTheme(state.theme);
      set({
        settings: state,
        theme: state.theme,
        locale: state.locale,
        loading: false,
      });
    } catch (err) {
      set({
        loading: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  saveProviderConfig: async (req) => {
    set({ saving: true, errorMessage: null });
    try {
      const state = await window.picodeBridge.saveProviderConfig(req);
      applyDomTheme(state.theme);
      set({
        settings: state,
        theme: state.theme,
        locale: state.locale,
        saving: false,
      });
    } catch (err) {
      set({
        saving: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  deleteCustomProvider: async (req) => {
    set({ saving: true, errorMessage: null });
    try {
      const state = await window.picodeBridge.deleteCustomProvider(req);
      set({ settings: state, saving: false });
    } catch (err) {
      set({
        saving: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  testProviderConnection: async (req) => {
    set({ testing: true, lastTestResult: null, errorMessage: null });
    try {
      const result = await window.picodeBridge.testProviderConnection(req);
      set({ testing: false, lastTestResult: result });
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failed: TestProviderConnectionResult = {
        ok: false,
        latencyMs: 0,
        providerId: req.providerId,
        modelId: req.modelId ?? "",
        errorMessage: message,
      };
      set({ testing: false, lastTestResult: failed, errorMessage: message });
      return failed;
    }
  },

  hydrateMcpState: async () => {
    try {
      const mcpState = await window.picodeBridge.getMcpState();
      set({ mcpState });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  saveMcpServer: async (req) => {
    set({ saving: true, errorMessage: null });
    try {
      const mcpState = await window.picodeBridge.saveMcpServer(req);
      set({ mcpState, saving: false });
    } catch (err) {
      set({
        saving: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  toggleMcpServer: async (req) => {
    set({ saving: true, errorMessage: null });
    try {
      const mcpState = await window.picodeBridge.toggleMcpServer(req);
      set({ mcpState, saving: false });
    } catch (err) {
      set({
        saving: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  deleteMcpServer: async (req) => {
    set({ saving: true, errorMessage: null });
    try {
      const mcpState = await window.picodeBridge.deleteMcpServer(req);
      set({ mcpState, saving: false });
    } catch (err) {
      set({
        saving: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  updateSettings: async (req) => {
    set({ saving: true, errorMessage: null });
    try {
      const state = await window.picodeBridge.updateSettings(req);
      applyDomTheme(state.theme);
      set({
        settings: state,
        theme: state.theme,
        locale: state.locale,
        saving: false,
      });
    } catch (err) {
      set({
        saving: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  openSettings: (tab = "providers") =>
    set({ settingsOpen: true, settingsTab: tab, lastTestResult: null, errorMessage: null }),

  closeSettings: () => set({ settingsOpen: false }),

  clearTestResult: () => set({ lastTestResult: null }),

  clearError: () => set({ errorMessage: null }),
}));
