import type { PreviewBounds, PreviewStateSnapshot } from "@picode/protocol";
import { type BrowserWindow, WebContentsView } from "electron";
import { mapElectronConsoleLevel, normalizePreviewUrl, PreviewStateModel } from "./preview-core.js";

export interface DesktopPreviewServiceOptions {
  onStateUpdated?: (snapshot: PreviewStateSnapshot) => void;
}

export class DesktopPreviewService {
  private readonly model = new PreviewStateModel();
  private readonly onStateUpdated?: (snapshot: PreviewStateSnapshot) => void;
  private view: WebContentsView | null = null;
  private mainWindow: BrowserWindow | null = null;
  private attached = false;
  private lastBounds: PreviewBounds | null = null;
  private hasNavigated = false;
  private navSeq = 0;

  constructor(options: DesktopPreviewServiceOptions = {}) {
    this.onStateUpdated = options.onStateUpdated;
  }

  attachWindow(win: BrowserWindow): void {
    this.mainWindow = win;
    win.on("closed", () => {
      if (this.mainWindow === win) {
        this.attached = false;
        this.mainWindow = null;
      }
    });
    this.syncViewAttachment();
  }

  getState(): PreviewStateSnapshot {
    return this.model.getSnapshot();
  }

  open(): PreviewStateSnapshot {
    this.model.setOpen(true);
    if (this.hasNavigated) {
      this.ensureView();
      this.syncViewAttachment();
    }
    this.emitState();
    return this.model.getSnapshot();
  }

  async navigate(rawUrl: string): Promise<PreviewStateSnapshot> {
    const normalized = normalizePreviewUrl(rawUrl);
    const seq = ++this.navSeq;
    this.hasNavigated = true;
    const previousUrl = this.model.getSnapshot().url;
    if (previousUrl !== normalized) {
      this.model.clearLogs();
    }
    this.model.setOpen(true);
    this.model.setUrl(normalized);
    this.model.setLoadError(null);
    this.model.setLoading(true);
    this.emitState();

    const view = this.ensureView();
    this.syncViewAttachment();
    try {
      await view.webContents.loadURL(normalized);
    } catch (err) {
      if (seq !== this.navSeq) {
        return this.model.getSnapshot();
      }
      const message = err instanceof Error ? err.message : String(err);
      if (!message.includes("ERR_ABORTED")) {
        this.model.setLoadError(message);
        this.model.setLoading(false);
        this.emitState();
      }
    }
    return this.model.getSnapshot();
  }

  reload(): PreviewStateSnapshot {
    this.model.setOpen(true);
    this.model.setLoadError(null);
    const view = this.ensureView();
    this.syncViewAttachment();
    if (!view.webContents.isDestroyed()) {
      const current = view.webContents.getURL();
      if (current && current !== "about:blank") {
        view.webContents.reload();
      } else {
        void this.navigate(this.model.getSnapshot().url);
      }
    }
    this.emitState();
    return this.model.getSnapshot();
  }

  close(): PreviewStateSnapshot {
    this.model.setOpen(false);
    this.model.setLoading(false);
    this.detachViewFromWindow();
    this.emitState();
    return this.model.getSnapshot();
  }

  clearLogs(): PreviewStateSnapshot {
    this.model.clearLogs();
    this.emitState();
    return this.model.getSnapshot();
  }

  setBounds(bounds: PreviewBounds): void {
    this.lastBounds = bounds;
    this.syncViewAttachment();
  }

  dispose(): void {
    this.detachViewFromWindow();
    if (this.view && !this.view.webContents.isDestroyed()) {
      this.view.webContents.close();
    }
    this.view = null;
    this.mainWindow = null;
  }

  private ensureView(): WebContentsView {
    if (this.view && !this.view.webContents.isDestroyed()) {
      return this.view;
    }

    const view = new WebContentsView({
      webPreferences: {
        partition: "persist:picode-preview",
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    view.setBackgroundColor("#1e1e1e");

    const { webContents } = view;
    webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    webContents.on("will-navigate", (event, targetUrl) => {
      try {
        normalizePreviewUrl(targetUrl);
      } catch {
        event.preventDefault();
        this.model.appendLog({
          timestamp: Date.now(),
          level: "warn",
          message: `Blocked navigation to non-HTTP(S) URL: ${targetUrl}`,
        });
        this.emitState();
      }
    });

    webContents.on("did-start-loading", () => {
      this.model.setLoading(true);
      this.model.setLoadError(null);
      this.emitState();
    });

    webContents.on("did-finish-load", () => {
      this.model.setLoading(false);
      const current = webContents.getURL();
      if (current && current !== "about:blank") {
        this.model.setUrl(current);
      }
      this.model.setTitle(webContents.getTitle());
      this.emitState();
    });

    webContents.on("did-stop-loading", () => {
      this.model.setLoading(false);
      this.emitState();
    });

    webContents.on("page-title-updated", (_event, title) => {
      this.model.setTitle(title);
      this.emitState();
    });

    webContents.on("console-message", (details) => {
      const mapped = mapElectronConsoleLevel(details.level);
      this.model.appendLog({
        timestamp: Date.now(),
        level: mapped,
        message: details.message,
        source: details.sourceId || undefined,
        lineNumber: details.lineNumber > 0 ? details.lineNumber : undefined,
      });
      this.emitState();
    });

    webContents.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3) {
          return;
        }
        const message = `Failed to load ${validatedURL || this.model.getSnapshot().url}: ${errorDescription} (${errorCode})`;
        this.model.setLoadError(message);
        this.model.setLoading(false);
        this.model.appendLog({
          timestamp: Date.now(),
          level: "network",
          message,
          source: validatedURL || undefined,
        });
        this.emitState();
      },
    );

    webContents.on("render-process-gone", (_event, details) => {
      const message = `Preview renderer process exited (${details.reason}, exitCode=${details.exitCode})`;
      this.model.setLoadError(message);
      this.model.setLoading(false);
      this.model.appendLog({
        timestamp: Date.now(),
        level: "error",
        message,
      });
      this.emitState();
    });

    this.view = view;
    return view;
  }

  private syncViewAttachment(): void {
    const win = this.mainWindow;
    const view = this.view;
    const bounds = this.lastBounds;
    if (!win || win.isDestroyed() || !view) {
      return;
    }

    const shouldShow =
      this.model.getSnapshot().open &&
      Boolean(bounds?.visible) &&
      (bounds?.width ?? 0) >= 20 &&
      (bounds?.height ?? 0) >= 20;

    if (!shouldShow || !bounds) {
      this.detachViewFromWindow();
      return;
    }

    if (!this.attached) {
      win.contentView.addChildView(view);
      this.attached = true;
    }
    view.setBounds({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    });
    view.setVisible(true);
  }

  private detachViewFromWindow(): void {
    if (!this.attached) return;
    if (this.view && this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.view.setVisible(false);
      this.mainWindow.contentView.removeChildView(this.view);
    }
    this.attached = false;
  }

  private emitState(): void {
    this.onStateUpdated?.(this.model.getSnapshot());
  }
}
