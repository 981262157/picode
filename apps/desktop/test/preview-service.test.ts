import { describe, expect, it } from "vitest";
import {
  buildPreviewErrorPrompt,
  mapElectronConsoleLevel,
  normalizePreviewUrl,
  PreviewStateModel,
} from "../src/main/preview-core.js";

describe("Live Preview core helpers", () => {
  it("normalizes host:port inputs and blocks dangerous protocols", () => {
    expect(normalizePreviewUrl("localhost:3000")).toBe("http://localhost:3000/");
    expect(normalizePreviewUrl("https://example.com/app")).toBe("https://example.com/app");
    expect(() => normalizePreviewUrl("file:///etc/passwd")).toThrow(/http:\/\/ and https:\/\//);
    expect(() => normalizePreviewUrl("javascript:alert(1)")).toThrow(/http:\/\/ and https:\/\//);
    expect(() => normalizePreviewUrl("data:text/html,<script>alert(1)</script>")).toThrow(
      /http:\/\/ and https:\/\//,
    );
    expect(() => normalizePreviewUrl("   ")).toThrow(/cannot be empty/);
  });

  it("caps captured logs cleanly and counts error/network entries accurately", () => {
    const model = new PreviewStateModel();
    expect(mapElectronConsoleLevel("error")).toBe("error");
    expect(mapElectronConsoleLevel("warning")).toBe("warn");
    expect(mapElectronConsoleLevel("info")).toBe("log");

    for (let i = 0; i < 210; i += 1) {
      model.appendLog({
        timestamp: 1000 + i,
        level: i % 5 === 0 ? "error" : "log",
        message: `msg-${i}`,
      });
    }
    const snap = model.getSnapshot();
    expect(snap.logs).toHaveLength(200);
    expect(snap.errorCount).toBe(40);
    expect(snap.logs[0]?.message).toBe("msg-10");
  });

  it("formats captured errors into an actionable AI prompt", () => {
    const model = new PreviewStateModel();
    model.setOpen(true);
    model.setUrl("http://127.0.0.1:4173/");
    model.appendLog({
      timestamp: 1,
      level: "error",
      message: "ReferenceError: renderChart is not defined",
      source: "http://127.0.0.1:4173/main.js",
      lineNumber: 18,
    });
    const prompt = buildPreviewErrorPrompt(model.getSnapshot());
    expect(prompt).toContain("http://127.0.0.1:4173/");
    expect(prompt).toContain("[ERROR] ReferenceError: renderChart is not defined");
    expect(prompt).toContain("main.js:18");
  });
});
