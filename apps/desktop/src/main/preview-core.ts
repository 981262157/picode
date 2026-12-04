import type { PreviewLogEntry, PreviewLogLevel, PreviewStateSnapshot } from "@picode/protocol";

const MAX_PREVIEW_LOGS = 200;

export function normalizePreviewUrl(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("Preview URL cannot be empty.");
  }
  const hasScheme =
    /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(trimmed) ||
    /^(javascript|data|vbscript|file|about|blob|chrome|devtools):/i.test(trimmed);
  const candidate = hasScheme ? trimmed : `http://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid preview URL: "${rawInput}"`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported preview protocol "${parsed.protocol}". Only http:// and https:// URLs are allowed.`,
    );
  }

  return parsed.toString();
}

export function mapElectronConsoleLevel(
  level: "info" | "warning" | "error" | "debug",
): PreviewLogLevel {
  if (level === "error") return "error";
  if (level === "warning") return "warn";
  return "log";
}

export class PreviewStateModel {
  private open = false;
  private url = "http://localhost:5173";
  private loading = false;
  private title = "";
  private loadError: string | null = null;
  private logs: PreviewLogEntry[] = [];
  private seq = 0;

  getSnapshot(): PreviewStateSnapshot {
    const errorCount = this.logs.reduce(
      (count, entry) => (entry.level === "error" || entry.level === "network" ? count + 1 : count),
      0,
    );
    return {
      open: this.open,
      url: this.url,
      loading: this.loading,
      title: this.title,
      loadError: this.loadError,
      logs: this.logs.slice(),
      errorCount,
    };
  }

  setOpen(open: boolean): void {
    this.open = open;
  }

  setUrl(url: string): void {
    this.url = url;
  }

  setLoading(loading: boolean): void {
    this.loading = loading;
  }

  setTitle(title: string): void {
    this.title = title;
  }

  setLoadError(loadError: string | null): void {
    this.loadError = loadError;
  }

  appendLog(entry: Omit<PreviewLogEntry, "id">): void {
    this.seq += 1;
    const item: PreviewLogEntry = {
      id: `preview-log-${this.seq}`,
      ...entry,
    };
    this.logs.push(item);
    if (this.logs.length > MAX_PREVIEW_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_PREVIEW_LOGS);
    }
  }

  clearLogs(): void {
    this.logs = [];
    this.loadError = null;
  }
}

export { buildPreviewErrorPrompt } from "@picode/protocol";
