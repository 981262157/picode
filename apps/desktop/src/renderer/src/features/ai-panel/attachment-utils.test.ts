import { describe, expect, it } from "vitest";
import {
  AttachmentParseError,
  isLikelyTextFile,
  isSupportedImageMime,
  MAX_TEXT_BYTES,
  parseBrowserFileAttachment,
} from "./attachment-utils";

describe("Slice 1.6 attachment-utils", () => {
  it("recognizes supported image MIME types and text file types cleanly", () => {
    expect(isSupportedImageMime("image/png")).toBe(true);
    expect(isSupportedImageMime("IMAGE/JPEG")).toBe(true);
    expect(isSupportedImageMime("image/svg+xml")).toBe(false);
    expect(isSupportedImageMime("application/pdf")).toBe(false);

    expect(isLikelyTextFile({ name: "error.log", type: "" })).toBe(true);
    expect(isLikelyTextFile({ name: "notes.md", type: "text/markdown" })).toBe(true);
    expect(isLikelyTextFile({ name: "archive.zip", type: "application/zip" })).toBe(false);
  });

  it("parses valid UTF-8 text files and rejects binary, oversized, or unsupported files", async () => {
    const validText = new File(["line1\nline2"], "crash.log", { type: "text/plain" });
    const parsed = await parseBrowserFileAttachment(validText);
    expect(parsed.kind).toBe("text");
    if (parsed.kind === "text") {
      expect(parsed.item.name).toBe("crash.log");
      expect(parsed.item.content).toBe("line1\nline2");
    }

    const oversized = new File(["x".repeat(MAX_TEXT_BYTES + 1)], "huge.log", {
      type: "text/plain",
    });
    await expect(parseBrowserFileAttachment(oversized)).rejects.toMatchObject({
      name: AttachmentParseError.name,
      reason: "too_large",
    });

    const binarySpoof = new File(["hello\0world"], "fake.txt", { type: "text/plain" });
    await expect(parseBrowserFileAttachment(binarySpoof)).rejects.toMatchObject({
      reason: "unsupported",
    });

    const unsupported = new File(["%PDF-1.7"], "doc.pdf", { type: "application/pdf" });
    await expect(parseBrowserFileAttachment(unsupported)).rejects.toMatchObject({
      reason: "unsupported",
    });
  });
});
