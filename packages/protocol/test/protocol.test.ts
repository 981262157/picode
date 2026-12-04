import { describe, expect, it } from "vitest";
import {
  AgentPromptRequestSchema,
  AgentStateSnapshotSchema,
  AgentStreamEventSchema,
  BuilderStateSnapshotSchema,
  ChangeSetMutationResultSchema,
  ChangeSetSnapshotSchema,
  ContextPackResultSchema,
  CreateEntryRequestSchema,
  CreateTerminalRequestSchema,
  clampThinkingToSupported,
  DeleteMcpServerRequestSchema,
  DiagnosticItemSchema,
  DiagnosticsSnapshotSchema,
  FsWatchEventSchema,
  fileUriToPath,
  GetRunOptionsResponseSchema,
  IndexedSymbolSchema,
  InsightsSummarySchema,
  isSameNormalizedPath,
  ListContextMentionsResponseSchema,
  ListDirResponseSchema,
  LspCompletionResultSchema,
  LspDefinitionResultSchema,
  LspDidOpenRequestSchema,
  LspHoverResultSchema,
  McpStateSnapshotSchema,
  normalizePathSlashes,
  normalizeThinkingLevel,
  PendingApprovalSchema,
  PingRequestSchema,
  PreviewBoundsSchema,
  PreviewNavigateRequestSchema,
  PreviewStateSnapshotSchema,
  ProjectRuleSchema,
  parseSchema,
  pathToFileUri,
  ReadFileResponseSchema,
  RenameEntryRequestSchema,
  ResizeTerminalRequestSchema,
  ResolveApprovalRequestSchema,
  RuntimeInfoSchema,
  SaveMcpServerRequestSchema,
  SaveProviderConfigRequestSchema,
  SessionTreeSnapshotSchema,
  SettingsStateSchema,
  StartBuilderTaskRequestSchema,
  StartRunRequestSchema,
  StartRunResponseSchema,
  TerminalDataEventSchema,
  TerminalExitEventSchema,
  TestProviderConnectionResultSchema,
  UpdateAgentConfigRequestSchema,
  UpdateSettingsRequestSchema,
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

    expect(
      validateSchema(AgentStreamEventSchema, {
        type: "queue_update",
        sessionId: "s1",
        steering: ["check error"],
        followUp: [],
      }).ok,
    ).toBe(true);

    expect(
      validateSchema(AgentPromptRequestSchema, {
        text: "Explain this screenshot",
        mode: "prompt",
        images: [{ name: "err.png", mimeType: "image/png", data: "AAAA" }],
        attachments: [{ name: "run.log", content: "TypeError: x" }],
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(AgentPromptRequestSchema, {
        text: "bad mime",
        images: [{ mimeType: "application/pdf", data: "AAAA" }],
      }).ok,
    ).toBe(false);
    expect(validateSchema(AgentPromptRequestSchema, { text: "" }).ok).toBe(false);

    expect(
      validateSchema(AgentStateSnapshotSchema, {
        sessionId: "sess-1",
        cwd: "D:/vscode/picode",
        isStreaming: false,
        activeModel: {
          provider: "openai",
          id: "gpt-4.1-mini",
          name: "GPT-4.1 mini",
          supportsImageInput: true,
          supportedThinkingLevels: ["off"],
        },
        thinkingLevel: "off",
        permissionMode: "ask",
        activeTools: ["read", "bash", "edit", "write"],
        pendingSteering: [],
        pendingFollowUp: [],
        contextUsage: { tokens: 1200, contextWindow: 128000, percent: 0.94 },
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(UpdateAgentConfigRequestSchema, {
        provider: "anthropic",
        modelId: "claude-sonnet-4",
        thinkingLevel: "max",
        permissionMode: "auto",
      }).ok,
    ).toBe(true);

    expect(normalizeThinkingLevel("max")).toBe("max");
    expect(normalizeThinkingLevel("bogus", "high")).toBe("high");
    expect(clampThinkingToSupported(["off", "high", "max"], "low")).toBe("high");
    expect(clampThinkingToSupported(["off", "high", "max"], "xhigh")).toBe("max");
    expect(clampThinkingToSupported(["minimal", "high"], "max")).toBe("high");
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

  it("validates settings and provider credential IPC schemas", () => {
    expect(
      validateSchema(SaveProviderConfigRequestSchema, {
        providerId: "openai",
        apiKey: "sk-test-1234",
        baseUrl: "https://api.openai.com/v1",
      }).ok,
    ).toBe(true);
    expect(validateSchema(SaveProviderConfigRequestSchema, { providerId: "" }).ok).toBe(false);

    expect(
      validateSchema(UpdateSettingsRequestSchema, {
        theme: "light",
        locale: "zh-CN",
        defaultProvider: "openai",
        defaultModel: "gpt-4.1-mini",
        defaultThinkingLevel: "medium",
        compactionEnabled: true,
        compactionReserveTokens: 16384,
      }).ok,
    ).toBe(true);
    expect(validateSchema(UpdateSettingsRequestSchema, { theme: "blue" }).ok).toBe(false);

    expect(
      validateSchema(TestProviderConnectionResultSchema, {
        ok: true,
        latencyMs: 120,
        providerId: "openai",
        modelId: "gpt-4.1-mini",
        replyPreview: "OK",
      }).ok,
    ).toBe(true);

    expect(
      validateSchema(SettingsStateSchema, {
        agentDir: "D:/tmp/pi-agent",
        safeStorageAvailable: true,
        onboardingCompleted: false,
        needsOnboarding: true,
        theme: "dark",
        locale: "en",
        defaultProvider: "anthropic",
        defaultModel: "claude-fable-5",
        defaultThinkingLevel: "medium",
        compactionEnabled: true,
        compactionReserveTokens: 16384,
        compactionKeepRecentTokens: 20000,
        providers: [
          {
            id: "openai",
            name: "OpenAI",
            isCustom: false,
            hasKey: true,
            maskedKey: "sk-***1234",
            authSource: "runtime",
            baseUrlOverride: null,
            defaultApi: "openai-responses",
            models: [
              {
                id: "gpt-4.1-mini",
                name: "GPT-4.1 mini",
                api: "openai-responses",
                baseUrl: "https://api.openai.com/v1",
                reasoning: false,
                supportedThinkingLevels: ["off"],
                contextWindow: 128000,
                maxTokens: 16384,
              },
            ],
          },
        ],
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(DiagnosticItemSchema, {
        id: "tsc:src/a.ts:3:7:TS2322",
        file: "src/a.ts",
        line: 3,
        column: 7,
        severity: "error",
        source: "tsc",
        code: "TS2322",
        message: "Type 'string' is not assignable to type 'number'.",
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(DiagnosticItemSchema, {
        id: "bad",
        file: "src/a.ts",
        line: 0,
        column: 1,
        severity: "error",
        source: "tsc",
        message: "invalid zero line",
      }).ok,
    ).toBe(false);
    expect(
      validateSchema(DiagnosticsSnapshotSchema, {
        workspaceRoot: "D:/vscode/picode",
        checkedAt: 123456,
        running: false,
        sources: ["tsc", "eslint"],
        summary: { errors: 1, warnings: 0, infos: 0, total: 1 },
        items: [],
        checkerErrors: [],
      }).ok,
    ).toBe(true);
  });

  it("normalizes Windows paths and file URIs consistently", () => {
    expect(normalizePathSlashes("D:\\vscode\\picode\\src\\a.ts")).toBe("D:/vscode/picode/src/a.ts");
    expect(pathToFileUri("D:\\vscode\\picode\\src\\My File.ts")).toBe(
      "file:///d:/vscode/picode/src/My%20File.ts",
    );
    expect(fileUriToPath("file:///D%3A/vscode/picode/src/My%20File.ts")).toBe(
      "D:/vscode/picode/src/My File.ts",
    );
    expect(fileUriToPath("file:///d:/vscode/picode/src/a%23b.ts")).toBe(
      "d:/vscode/picode/src/a#b.ts",
    );
    expect(fileUriToPath("file:///usr/local/src/a.ts")).toBe("/usr/local/src/a.ts");
    expect(fileUriToPath("https://example.com/a.ts")).toBeNull();
    expect(isSameNormalizedPath("D:\\vscode\\PiCode", "d:/vscode/picode", "win32")).toBe(true);
    expect(isSameNormalizedPath("/tmp/Foo", "/tmp/foo", "linux")).toBe(false);
  });

  it("validates LSP document sync and query schemas", () => {
    expect(
      validateSchema(LspDidOpenRequestSchema, {
        relPath: "src/index.ts",
        languageId: "typescript",
        version: 1,
        text: "export const a = 1;",
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(LspDefinitionResultSchema, {
        locations: [
          {
            file: "src/math.ts",
            uri: "file:///d:/ws/src/math.ts",
            isWorkspaceFile: true,
            range: { startLine: 1, startColumn: 17, endLine: 1, endColumn: 25 },
          },
        ],
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(LspHoverResultSchema, {
        contents: [{ language: "typescript", value: "function add(a: number): number" }],
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(LspCompletionResultSchema, {
        isIncomplete: false,
        items: [
          {
            label: "add",
            kind: 3,
            insertText: "add",
            insertTextFormat: "plain",
          },
        ],
      }).ok,
    ).toBe(true);
  });

  it("validates safety approval, ChangeSet snapshot, and rollback schemas", () => {
    const approval = {
      approvalId: "appr-1",
      sessionId: "sess-1",
      toolCallId: "tc-1",
      toolName: "powershell",
      riskLevel: "confirm" as const,
      reason: "Shell command requires user confirmation",
      command: "npm run build",
      createdAt: 1700000000,
    };
    expect(validateSchema(PendingApprovalSchema, approval).ok).toBe(true);
    expect(
      validateSchema(AgentStreamEventSchema, {
        type: "approval_requested",
        sessionId: "sess-1",
        approval,
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(ResolveApprovalRequestSchema, {
        approvalId: "appr-1",
        approved: true,
      }).ok,
    ).toBe(true);

    const snapshot = {
      checkpointId: "cp-1",
      workspaceRoot: "D:/vscode/picode",
      label: "Edit two files",
      createdAt: 1700000100,
      pendingCount: 2,
      files: [
        {
          relPath: "src/a.ts",
          changeKind: "modified" as const,
          status: "pending" as const,
          beforeContent: "export const a = 1;\n",
          afterContent: "export const a = 2;\n",
          updatedAt: 1700000110,
        },
        {
          relPath: "src/b.ts",
          changeKind: "created" as const,
          status: "pending" as const,
          beforeContent: null,
          afterContent: "export const b = true;\n",
          updatedAt: 1700000120,
        },
      ],
    };
    expect(validateSchema(ChangeSetSnapshotSchema, snapshot).ok).toBe(true);
    expect(
      validateSchema(ChangeSetMutationResultSchema, {
        snapshot,
        restoredPaths: ["src/a.ts"],
        deletedPaths: ["src/b.ts"],
      }).ok,
    ).toBe(true);
  });

  it("validates runner options and start run schemas", () => {
    expect(
      validateSchema(GetRunOptionsResponseSchema, {
        hasWorkspace: true,
        packageManager: "npm",
        scripts: [
          { name: "dev", command: "vite" },
          { name: "test", command: "vitest run" },
        ],
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(StartRunRequestSchema, {
        mode: "file",
        relPath: "src/index.ts",
        cols: 100,
        rows: 24,
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(StartRunRequestSchema, {
        mode: "invalid",
        cols: 80,
        rows: 24,
      }).ok,
    ).toBe(false);
    expect(
      validateSchema(StartRunResponseSchema, {
        started: true,
        label: "src/index.ts",
        commandLine: "& 'node' 'src/index.ts'",
        terminalInfo: { id: "run-2", shell: "run", cwd: "D:/vscode/picode" },
      }).ok,
    ).toBe(true);
  });

  it("validates rules and context-pack schemas", () => {
    expect(
      validateSchema(ProjectRuleSchema, {
        id: "project-rule:electron-ipc",
        name: "electron-ipc",
        source: "project-rule",
        relPath: ".picode/rules/electron-ipc.md",
        description: "IPC contract guideline",
        mode: "glob",
        globs: ["apps/desktop/src/renderer/**/*.tsx"],
        body: "Always call window.picodeBridge.",
        estimatedTokens: 12,
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(IndexedSymbolSchema, {
        relPath: "src/index.ts",
        name: "startServer",
        kind: "function",
        line: 12,
        signature: "export async function startServer(port: number): Promise<void>",
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(ContextPackResultSchema, {
        items: [
          {
            id: "rule:agents-md",
            tier: "P0",
            kind: "rule",
            title: "AGENTS.md",
            relPath: "AGENTS.md",
            content: "Follow TypeBox schema rules.",
            tokens: 8,
          },
        ],
        droppedIds: [],
        totalTokens: 8,
        budgetTokens: 4000,
        systemPromptAddon: "Follow TypeBox schema rules.",
        userContextPrefix: "",
      }).ok,
    ).toBe(true);
  });

  it("validates Builder/SOLO state and context mention schemas", () => {
    expect(
      validateSchema(BuilderStateSnapshotSchema, {
        taskId: "builder-1",
        active: true,
        goal: "Build feature with LSP self-heal",
        status: "healing",
        iteration: 2,
        maxIterations: 4,
        modifiedFiles: ["src/widget.ts"],
        remainingErrorCount: 1,
        planSteps: [
          { id: "s1", title: "Create widget.ts", status: "done" },
          { id: "s2", title: "Fix TS type error", status: "in_progress" },
        ],
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(StartBuilderTaskRequestSchema, {
        prompt: "Add validator helper",
        maxIterations: 4,
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(ListContextMentionsResponseSchema, {
        files: ["src/index.ts"],
        rules: [{ name: "electron-ipc", description: "IPC rules", mode: "glob" }],
        problemCount: 2,
      }).ok,
    ).toBe(true);
  });

  it("validates MCP server configuration schemas", () => {
    expect(
      validateSchema(SaveMcpServerRequestSchema, {
        name: "sqlite",
        scope: "global",
        transport: "stdio",
        enabled: true,
        exposure: "direct",
        command: "npx",
        args: ["-y", "mcp-sqlite"],
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(DeleteMcpServerRequestSchema, {
        name: "sqlite",
        scope: "global",
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(McpStateSnapshotSchema, {
        servers: [
          {
            name: "sqlite",
            scope: "global",
            transport: "stdio",
            enabled: true,
            exposure: "direct",
            command: "npx",
            args: ["-y", "mcp-sqlite"],
            tools: ["mcp__sqlite__read_query", "mcp__sqlite__write_query"],
            status: "connected",
          },
        ],
        exposedTools: ["mcp__sqlite__read_query", "mcp__sqlite__write_query"],
        errors: [],
        globalConfigPath: "D:/agent/mcp.json",
        projectConfigPath: null,
      }).ok,
    ).toBe(true);
  });

  it("validates Live Preview schemas", () => {
    expect(
      validateSchema(PreviewNavigateRequestSchema, {
        url: "http://127.0.0.1:5173",
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(PreviewBoundsSchema, {
        x: 100,
        y: 80,
        width: 480,
        height: 600,
        visible: true,
      }).ok,
    ).toBe(true);
    expect(
      validateSchema(PreviewStateSnapshotSchema, {
        open: true,
        url: "http://127.0.0.1:5173",
        loading: false,
        title: "Demo App",
        loadError: null,
        logs: [
          {
            id: "log-1",
            timestamp: 123456,
            level: "error",
            message: "Uncaught ReferenceError: foo is not defined",
            source: "http://127.0.0.1:5173/app.js",
            lineNumber: 12,
          },
        ],
        errorCount: 1,
      }).ok,
    ).toBe(true);
  });

  it("validates telemetry and Insights summary schemas", () => {
    expect(
      validateSchema(InsightsSummarySchema, {
        totalRuns: 2,
        successRuns: 2,
        errorRuns: 0,
        avgTtftMs: 145,
        avgDurationMs: 620,
        totalInputTokens: 400,
        totalOutputTokens: 180,
        totalTokens: 580,
        totalCostUsd: 0.0012,
        totalToolCalls: 3,
        toolSuccessRate: 100,
        changesetAcceptedFiles: 2,
        changesetRejectedFiles: 0,
        changesetAcceptanceRate: 100,
        builderHealSuccesses: 1,
        builderHealAttempts: 1,
        recentRuns: [
          {
            runId: "run-1",
            sessionId: "sess-1",
            mode: "chat",
            provider: "openai",
            modelId: "gpt-4.1",
            status: "success",
            promptPreview: "Fix error",
            startedAt: 1000,
            endedAt: 1620,
            ttftMs: 145,
            durationMs: 620,
            inputTokens: 400,
            outputTokens: 180,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            totalTokens: 580,
            costUsd: 0.0012,
            toolCount: 3,
            toolErrorCount: 0,
            errorMessage: null,
          },
        ],
        recentSpans: [
          {
            spanId: "span-1",
            runId: "run-1",
            parentSpanId: null,
            kind: "tool_call",
            name: "read",
            status: "ok",
            startedAt: 1200,
            durationMs: 12,
            summary: '{"path":"src/index.ts"}',
          },
        ],
      }).ok,
    ).toBe(true);
  });

  it("validates Pi Session Tree branch schemas", () => {
    expect(
      validateSchema(SessionTreeSnapshotSchema, {
        sessionId: "sess-tree-1",
        sessionFile: "D:/agent/sessions/s1.jsonl",
        leafId: "entry-2",
        branchCount: 2,
        nodes: [
          {
            id: "entry-1",
            parentId: null,
            depth: 0,
            entryType: "message",
            role: "user",
            preview: "Explain module A",
            timestamp: "2026-12-04T10:00:00.000Z",
            childCount: 1,
            isOnActiveBranch: true,
            isLeaf: false,
          },
          {
            id: "entry-2",
            parentId: "entry-1",
            depth: 1,
            entryType: "message",
            role: "assistant",
            preview: "Module A exports ...",
            timestamp: "2026-12-04T10:00:05.000Z",
            childCount: 0,
            isOnActiveBranch: true,
            isLeaf: true,
          },
        ],
        activeMessages: [
          { id: "entry-1", role: "user", text: "Explain module A", timestamp: 1796378400000 },
          {
            id: "entry-2",
            role: "assistant",
            text: "Module A exports ...",
            timestamp: 1796378405000,
          },
        ],
      }).ok,
    ).toBe(true);
  });
});
