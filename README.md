# Pi-Code — AI-Native Standalone Desktop IDE

Pi-Code is an AI-native desktop IDE built with **Electron 45 + Monaco Editor + xterm.js + TypeScript Language Server (`--stdio`) + `@earendil-works/pi-coding-agent` (`1.7.0+`)**. It combines a responsive multi-tab editor workbench with autonomous planning (`SOLO` / `Builder` mode), LSP compiler self-healing loops, inline `Ctrl+K` editing, isolated `WebContentsView` live web preview with runtime console feedback, human-in-the-loop safety gates with checkpoint diff rollback, WASM SQLite trace telemetry, branching conversation trees, and an offline multi-file benchmark suite.

---

## Architecture Overview

```mermaid
flowchart TB
    subgraph Renderer["Renderer Process (React 19 + Monaco + xterm.js + Tailwind)"]
        Workbench["Explorer · Multi-Tab Editor · Diff Review · Live Preview"]
        Bottom["Terminal (ConPTY) · Problems (LSP/tsc) · Insights Waterfall"]
        AI["AI Panel (Chat / SOLO Builder · @ Mentions · Branch Tree · Approval Cards)"]
    end

    Preload["Preload ContextBridge (TypeBox-validated Typed IPC)"]

    subgraph Main["Main Process (Security & Process Boundary)"]
        FS["WorkspaceFsService + Chokidar + CheckpointStore"]
        PTY["PtyManager (ConPTY Terminal & Code Runner)"]
        Preview["DesktopPreviewService (Sandboxed WebContentsView)"]
        Bridge["DesktopRuntimeBridge + DesktopCredentialsStore (safeStorage)"]
    end

    subgraph Packages["Pure Node.js Workspace Packages"]
        Protocol["@picode/protocol (TypeBox 1.3 Contracts & URI Utils)"]
        Ctx["@picode/context-engine (.picode/rules, AST Indexer & Token Packer)"]
        LSP["@picode/lsp-manager (tsc/eslint CLI + ts-language-server JSON-RPC)"]
        Agent["@picode/agent-runtime (PiSessionHost, BuilderOrchestrator, MCP, TelemetryStore)"]
    end

    Renderer <--> Preload <--> Main
    Main <--> Packages
```

### Workspace Layout

- `packages/protocol`: Shared TypeBox schemas (`IPC_CHANNELS`, `PicodeBridge`, LSP, ChangeSet, Builder, Rules, MCP, Preview, Telemetry, Session Tree) and Windows-safe URI/path normalization utilities.
- `packages/context-engine`: Pure Node.js rule loader (`AGENTS.md` + `.picode/rules/*.md` with `always` / `glob` / `manual` modes), regex/ripgrep repository symbol indexer, and token-budget context packer.
- `packages/lsp-manager`: Pure Node.js JSON-RPC client supervising `typescript-language-server --stdio` and executing `tsc --noEmit` / `eslint --format json` via `ELECTRON_RUN_AS_NODE=1`.
- `packages/agent-runtime`: Thin Pi SDK host (`PiSessionHost`), inline extension factories (`safety-guard`, `mcp-policy`, `rules-injector`, `compact-anchor`), `BuilderOrchestrator`, `runPiInlineEdit`, `McpConfigService`, and `TelemetryStore` (`sql.js` WASM SQLite + `redactTraceText`).
- `apps/desktop`: Electron 45 desktop shell with React 19 UI, Monaco multi-model editor + inline diff widget, `xterm.js` + `node-pty`, isolated `WebContentsView` preview, Insights waterfall dashboard, and `electron-builder` packaging.
- `evals`: Standalone Node evaluation suite benchmarking **Baseline (raw tool loop)** vs **Full Stack (Context Engine + Builder LSP Self-Heal)** on real strict TypeScript repositories.

---

## Implemented Capabilities

- **Multi-Tab Editor & Live Language Intelligence**: Persistent Monaco `ITextModel` & view-state preservation across tabs, `typescript-language-server --stdio` live unsaved diagnostics + `tsc` project-wide verification, deduplicated diagnostics markers, go-to-definition, hover types, completions, and Problem panel jump-to-location.
- **Built-in Code Runner & ConPTY Terminal**: Real Windows ConPTY / `xterm.js` terminal plus one-click **Run (`F5`)** button on editor tabs supporting `.ts`/`.js`/`.py`/`package.json` scripts with auto-save before execution.
- **Settings, Key Vault & Composer Controls**: Visual multi-provider configuration (`OpenAI`, `Anthropic`, `Google`, custom OpenAI-compatible endpoints) encrypted via Electron `safeStorage`, live connectivity probe, Dark/Light themes, `en` / `zh-CN` localization, permission selector (`Auto Approve` / `Ask` / `Read Only`), and unified Model + Thinking (`Off` / `Low` / `Med` / `High` / `XHigh`) popover.
- **Chat, `@` Context Mentions & Branching Trees**: Streaming markdown responses with tool-call cards, multimodal image & text attachments, `@problems` / `@selection` / `@rule:<name>` / `@<file>` autocomplete, mid-turn steering (`steer` / `followUp`), and non-destructive Pi session tree branch switching & session forking.
- **Builder / SOLO Autonomous Mode & Self-Heal**: Multi-step task planning (`<plan>`) paired with an automatic post-mutation diagnostics verification + self-heal loop bounded by a configurable circuit breaker (`maxIterations`).
- **Inline Edit (`Ctrl+K`)**: Monaco `IContentWidget` anchored at current cursor/selection producing single-turn model patches via `ModelRuntime.completeSimple()` with inline red/green diff preview (`Tab` accept / `Esc` discard).
- **Safety Guard, MCP Governance & ChangeSet Rollback**: Command risk classification (`bash`/`powershell` pause for Level 1 approval, hard-block Level 2 destructive commands), MCP stdio/HTTP server management (`createMcpExtension` + write/codemode policy gate), and per-run pre-mutation snapshots enabling side-by-side Monaco Diff Review and atomic rollback.
- **Isolated Live Preview**: `WebContentsView` (`sandbox: true`, `persist:picode-preview`, `http://` / `https://` protocol whitelist) capturing runtime `console.error` & load failures with one-click **Fix with AI** feedback.
- **Telemetry & Offline Evals**: Secret-redacted WASM SQLite (`sql.js`) run/span storage powering the **Insights** latency waterfall, TTFT/token/cost metrics, tool success rate, Diff acceptance rate, and offline CLI benchmark reporting (`docs/EVAL_BENCHMARK.md`).

---

## Offline Evaluation Benchmark

Latest verified run (`npm run eval -- --write-doc`): **5 multi-file strict TypeScript tasks** verified via real `tsc --noEmit` + behavioral checks (see [docs/EVAL_BENCHMARK.md](./docs/EVAL_BENCHMARK.md)):

| Metric | Baseline (Raw Tool Loop) | Full Stack (Context Engine + Builder LSP Self-Heal) |
| --- | --- | --- |
| Tasks Passed | 0 / 5 | **5 / 5** |
| Pass@1 Rate | 0% | **100%** |
| Avg Verification Rounds | 1.0 | 1.6 |
| Avg Tokens / Task | 712 | 1,260 |

---

## Development & Packaging Commands (Windows PowerShell 5.1)

```powershell
# 1. Install dependencies
npm install

# 2. Build workspace packages and Electron app
npm run build:desktop

# 3. Run formatter, Biome lint, TypeScript checks, and all Vitest suites
npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm test

# 4. Run end-to-end Electron smoke verification (headless --smoke-exit)
npm run smoke --workspace=@picode/desktop

# 5. Run the offline multi-file TypeScript evaluation benchmark
npm run eval -- --write-doc

# 6. Build portable Windows executable (apps/desktop/release/)
npm run package:desktop
```

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), [docs/WORKFLOW.md](./docs/WORKFLOW.md), and [docs/HANDOFF.md](./docs/HANDOFF.md) for detailed architecture decisions and engineering notes.
