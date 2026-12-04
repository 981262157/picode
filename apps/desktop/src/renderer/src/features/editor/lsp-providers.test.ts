import type * as Monaco from "monaco-editor";
import { describe, expect, it, vi } from "vitest";
import {
  fromWorkspaceModelUri,
  type LspBridgeClient,
  LspDocumentSyncManager,
  mapLspCompletionKindToMonaco,
  toMonacoCompletionList,
  toMonacoDefinitions,
  toMonacoHover,
  toWorkspaceModelUri,
} from "./lsp-providers";

const MOCK_MONACO = {
  Uri: {
    parse: (raw: string) => {
      const parsed = new URL(raw);
      return {
        scheme: parsed.protocol.replace(/:$/, ""),
        path: parsed.pathname,
        toString: () => raw,
      };
    },
  },
  languages: {
    CompletionItemKind: {
      Text: 18,
      Method: 0,
      Function: 1,
      Constructor: 2,
      Field: 3,
      Variable: 4,
      Class: 5,
      Interface: 7,
      Module: 8,
      Property: 9,
      Unit: 12,
      Value: 13,
      Enum: 15,
      Keyword: 17,
      Snippet: 27,
      Color: 19,
      File: 20,
      Reference: 21,
      Folder: 23,
      EnumMember: 16,
      Constant: 14,
      Struct: 6,
      Event: 10,
      Operator: 11,
      TypeParameter: 24,
    },
    CompletionItemInsertTextRule: {
      InsertAsSnippet: 4,
    },
  },
} as unknown as typeof Monaco;

describe("Monaco LSP providers and sync manager", () => {
  it("round-trips workspace model URIs including nested paths and spaces", () => {
    const uri = toWorkspaceModelUri(MOCK_MONACO, "src/My Folder/hello world.ts");
    expect(uri.toString()).toBe("file:///workspace/src/My%20Folder/hello%20world.ts");
    expect(fromWorkspaceModelUri(uri)).toBe("src/My Folder/hello world.ts");
    expect(fromWorkspaceModelUri({ scheme: "file", path: "/other/foo.ts" })).toBeNull();
  });

  it("maps definitions, hover blocks, and completion items from protocol DTOs to Monaco", () => {
    const definitions = toMonacoDefinitions(MOCK_MONACO, {
      locations: [
        {
          file: "src/math.ts",
          uri: "file:///d:/ws/src/math.ts",
          isWorkspaceFile: true,
          range: { startLine: 2, startColumn: 17, endLine: 2, endColumn: 25 },
        },
        {
          file: "D:/node/lib.es2023.d.ts",
          uri: "file:///d:/node/lib.es2023.d.ts",
          isWorkspaceFile: false,
          range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 5 },
        },
      ],
    });
    expect(definitions).toHaveLength(1);
    expect(definitions[0]?.uri.toString()).toBe("file:///workspace/src/math.ts");
    expect(definitions[0]?.range).toEqual({
      startLineNumber: 2,
      startColumn: 17,
      endLineNumber: 2,
      endColumn: 25,
    });

    const hover = toMonacoHover({
      contents: [{ language: "typescript", value: "function multiply(a: number): number" }],
      range: { startLine: 3, startColumn: 5, endLine: 3, endColumn: 13 },
    });
    expect(hover.contents[0]).toEqual({
      value: "```typescript\nfunction multiply(a: number): number\n```",
    });

    expect(mapLspCompletionKindToMonaco(MOCK_MONACO, 3)).toBe(1);
    const list = toMonacoCompletionList(
      MOCK_MONACO,
      {
        isIncomplete: false,
        items: [
          {
            label: "multiply",
            kind: 3,
            detail: "(a: number, b: number) => number",
            documentation: "Multiply two numbers",
            insertText: "multiply($1)",
            insertTextFormat: "snippet",
          },
        ],
      },
      { startLineNumber: 3, startColumn: 10, endLineNumber: 3, endColumn: 13 },
    );
    expect(list.suggestions[0]).toMatchObject({
      label: "multiply",
      kind: 1,
      insertText: "multiply($1)",
      insertTextRules: 4,
    });
  });

  it("debounces didChange and flushes pending edits before LSP queries", async () => {
    const callOrder: string[] = [];
    const bridge: LspBridgeClient = {
      lspDidOpen: vi.fn(async () => {
        callOrder.push("didOpen");
      }),
      lspDidChange: vi.fn(async ({ text }) => {
        callOrder.push(`didChange:${text}`);
      }),
      lspDidClose: vi.fn(async () => {
        callOrder.push("didClose");
      }),
      lspDefinition: vi.fn(async () => ({ locations: [] })),
      lspHover: vi.fn(async () => null),
      lspCompletion: vi.fn(async () => ({ isIncomplete: false, items: [] })),
    };

    const sync = new LspDocumentSyncManager(bridge, 500);
    sync.openDocument("src/app.ts", 1, "const a = 1;");
    sync.scheduleChange("src/app.ts", 2, "const a = 2;");
    sync.scheduleChange("src/app.ts", 3, "const a = 3;");

    // Only didOpen has fired before debounce expires; flushing delivers latest text immediately
    expect(bridge.lspDidChange).not.toHaveBeenCalled();
    await sync.flushPendingChange("src/app.ts");
    expect(callOrder).toEqual(["didOpen", "didChange:const a = 3;"]);

    sync.closeDocument("src/app.ts");
    await new Promise((r) => setTimeout(r, 10));
    expect(callOrder).toEqual(["didOpen", "didChange:const a = 3;", "didClose"]);
  });
});
