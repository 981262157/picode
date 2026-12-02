import { describe, expect, it } from "vitest";
import {
  AgentStreamEventSchema,
  CreateEntryRequestSchema,
  CreateTerminalRequestSchema,
  FsWatchEventSchema,
  isSameNormalizedPath,
  ListDirResponseSchema,
  normalizePathSlashes,
  PingRequestSchema,
  parseSchema,
  pathToFileUri,
  ReadFileResponseSchema,
  RenameEntryRequestSchema,
  ResizeTerminalRequestSchema,
  RuntimeInfoSchema,
  TerminalDataEventSchema,
  TerminalExitEventSchema,
  validateSchema,
} from "../src/index.js";

describe("@picode/protocol TypeBox schemas and path helpers", () => {
  it("validates valid PingRequest and rejects empty or malformed payloads", () => {
    const valid = parseSchema(
      PingRequestSchema,
      { message: "hello", sentAt: 12345 },
      "PingRequest",
    );
    expect(valid).toEqual({ message: "hello", sentAt: 12345 });

    const invalid = validateSchema(PingRequestSchema, { message: "", sentAt: "nope" });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errors.length).toBeGreaterThan(0);
    }
  });

  it("validates RuntimeInfo and AgentStreamEvent unions", () => {
    const info = validateSchema(RuntimeInfoSchema, {
      appVersion: "0.1.0",
      platform: "win32",
      arch: "x64",
      nodeVersion: "24.13.0",
      electronVersion: "45.5.0",
      chromeVersion: "136.0.0.0",
      nodePtyReady: true,
      sqliteReady: true,
    });
    expect(info.ok).toBe(true);

    const event = validateSchema(AgentStreamEventSchema, {
      type: "tool_blocked",
      sessionId: "s1",
      toolCallId: "t1",
      toolName: "bash",
      reason: "Blocked",
    });
    expect(event.ok).toBe(true);

    const badEvent = validateSchema(AgentStreamEventSchema, {
      type: "unknown_event",
      sessionId: "s1",
    });
    expect(badEvent.ok).toBe(false);
  });

  it("validates workspace and filesystem operation schemas", () => {
    expect(
      validateSchema(ListDirResponseSchema, {
        relPath: "",
        entries: [{ name: "src", relPath: "src", kind: "directory", ignored: false }],
      }).ok,
    ).toBe(true);

    expect(
      validateSchema(ReadFileResponseSchema, {
        relPath: "src/index.ts",
        content: "export {};\n",
        size: 11,
        isBinary: false,
        tooLarge: false,
      }).ok,
    ).toBe(true);

    expect(
      validateSchema(CreateEntryRequestSchema, { relPath: "src/new.ts", kind: "file" }).ok,
    ).toBe(true);
    expect(validateSchema(CreateEntryRequestSchema, { relPath: "", kind: "file" }).ok).toBe(false);

    expect(
      validateSchema(RenameEntryRequestSchema, {
        fromRelPath: "a.ts",
        toRelPath: "b.ts",
      }).ok,
    ).toBe(true);

    expect(
      validateSchema(FsWatchEventSchema, {
        workspaceRoot: "D:/vscode/picode",
        kind: "add",
        relPath: "src/foo.ts",
        parentRelPath: "src",
      }).ok,
    ).toBe(true);
  });

  it("validates terminal IPC request and event schemas", () => {
    expect(
      validateSchema(CreateTerminalRequestSchema, { cols: 80, rows: 24, cwd: "D:/vscode/picode" })
        .ok,
    ).toBe(true);
    expect(validateSchema(CreateTerminalRequestSchema, { cols: 1, rows: 0 }).ok).toBe(false);
    expect(
      validateSchema(ResizeTerminalRequestSchema, { id: "term-1", cols: 120, rows: 30 }).ok,
    ).toBe(true);
    expect(validateSchema(TerminalDataEventSchema, { id: "term-1", data: "hello\r\n" }).ok).toBe(
      true,
    );
    expect(validateSchema(TerminalExitEventSchema, { id: "term-1", exitCode: 0 }).ok).toBe(true);
  });

  it("normalizes Windows paths and file URIs consistently", () => {
    expect(normalizePathSlashes("D:\\vscode\\picode\\src\\a.ts")).toBe("D:/vscode/picode/src/a.ts");
    expect(pathToFileUri("D:\\vscode\\picode\\src\\My File.ts")).toBe(
      "file:///d:/vscode/picode/src/My%20File.ts",
    );
    expect(isSameNormalizedPath("D:\\vscode\\PiCode", "d:/vscode/picode", "win32")).toBe(true);
    expect(isSameNormalizedPath("/tmp/Foo", "/tmp/foo", "linux")).toBe(false);
  });
});
