# Pi-Code 项目交付汇总与核心链路面试复盘（Handoff & Technical Review）

> **更新时间**：2026-12-04  
> **Git 基线**：`main` 分支（Phase 0–Phase 4 全切片已实现并验证交付）  
> **关联文档**：[ARCHITECTURE.md](./ARCHITECTURE.md) · [WORKFLOW.md](./WORKFLOW.md) · [EVAL_BENCHMARK.md](./EVAL_BENCHMARK.md)

---

## 1. 全项目交付进度总览（Phase 0–4 已完成）

| 阶段 / 切片 | 核心交付内容 | 状态 |
| :--- | :--- | :--- |
| **Phase 0（0.1–0.4）** | Monorepo 骨架、Pi SDK `1.7.0` 实测、`@picode/protocol` TypeBox 契约、Electron 45 + Monaco + `node-pty` / `sql.js` 探测 | 已完成 |
| **Slice 1.1–1.4** | `WorkspaceFsService`（沙箱路径 + Chokidar）、多 Tab Monaco Editor（独立 `ITextModel` + `ViewState`）、Windows ConPTY `xterm.js` 终端、`SettingsCenterService`（`ModelRuntime` + 异步 `safeStorage` + Dark/Light + `en`/`zh-CN`） | 已完成 |
| **Slice 1.5–1.6** | `PiSessionHost`（`AgentSessionRuntime` + `steer`/`followUp`）+ 流式 Chat 面板 + 图片/文本多模态附件 | 已完成 |
| **Slice 2.1–2.3** | `@picode/lsp-manager`（`cli-checker.ts` + `LspSupervisor` `typescript-language-server --stdio` JSON-RPC）、`"lsp"` / `"tsc"` 分源去重标红、Definition/Hover/Completion 与 Problems 跳转 | 已完成 |
| **Slice 2.4–2.5** | `safety-guard.ts` 风险分级审批、`CheckpointStore` 变更对比（Monaco DiffEditor）与原子回滚、编辑器右上角 ▶ **一键运行（Code Runner）** 与 Model + Thinking 组合弹窗重构 | 已完成 |
| **Slice 3.1** | `@picode/context-engine`（`AGENTS.md` + `.picode/rules/*.md` 4 种模式、符号索引、`context-packer`）与 `rules-injector` / `compact-anchor` 扩展 | 已完成 |
| **Slice 3.2** | `BuilderOrchestrator`（**Chat / SOLO** 自主规划 + LSP 报错自动自愈 + 熔断保护）与 `@problems`/`@selection`/`@rule:`/`@<file>` 智能补全 | 已完成 |
| **Slice 3.3** | **Inline Edit（`Ctrl+K`）**：Monaco `IContentWidget` + `ModelRuntime.completeSimple()` 原地红绿 Diff 预览与 `Tab`/`Esc` 快捷键 | 已完成 |
| **Slice 3.4** | MCP 集成：`McpConfigService`、`mcp-policy.ts`（读直通、写/Codemode 走审批）、`createMcpExtension()` 挂载与 Settings MCP 管理页 | 已完成 |
| **Slice 3.5** | 隔离沙箱 **Live Preview**（`WebContentsView` `persist:picode-preview`、`http/https` 白名单）+ 控制台报错捕获与一键喂给 AI 修复 | 已完成 |
| **Slice 4.1** | `trace-redactor.ts` 密钥脱敏 + WASM SQLite（`sql.js`）Trace 落库 + 底部 **Insights** 看板（TTFT/延迟瀑布图/Token/工具与 Diff 采纳率） | 已完成 |
| **Slice 4.2** | Pi 原生树形对话历史（`navigateTree` 非破坏性分支切换 + `runtime.fork` 独立会话派生）与 `SessionTreeDrawer` UI | 已完成 |
| **Slice 4.3** | 脱离 Electron UI 的离线 Node Benchmark 评估套件（`evals/run-eval.ts`、`tasks.ts`）与 [EVAL_BENCHMARK.md](./EVAL_BENCHMARK.md) | 已完成 |
| **Slice 4.4** | Windows `electron-builder` 独立打包配置（验证 `win-unpacked\Pi-Code.exe --smoke-exit` 与便携 `.exe`）、`README.md` 与架构/面试复盘文档 | 已完成 |

---

## 2. 最新包架构地图

- `packages/protocol/src/`：`ipc.ts`, `agent.ts`, `builder.ts`, `changeset.ts`, `events.ts`, `lsp.ts`, `mcp.ts`, `preview.ts`, `rules.ts`, `runner.ts`, `session-tree.ts`, `settings.ts`, `telemetry.ts`, `terminal.ts`, `workspace.ts`, `path-utils.ts`
- `packages/context-engine/src/`：`rules-loader.ts`, `repo-indexer.ts`, `context-packer.ts`
- `packages/lsp-manager/src/`：`cli-checker.ts`, `lsp-jsonrpc.ts`, `lsp-supervisor.ts`, `diagnostics-store.ts`
- `packages/agent-runtime/src/`：`session-host.ts`, `settings-service.ts`, `steering-adapter.ts`, `mode-orchestrator.ts`, `inline-edit.ts`, `mcp-service.ts`, `telemetry.ts`, `trace-redactor.ts`, `inline-extensions/` (`safety-guard.ts`, `mcp-policy.ts`, `rules-injector.ts`, `compact-anchor.ts`, `tool-guard.ts`)
- `apps/desktop/src/main/`：`index.ts`, `ipc-handlers.ts`, `fs-service.ts`, `pty-manager.ts`, `run-service.ts`, `diagnostics-service.ts`, `checkpoint-store.ts`, `credentials-store.ts`, `runtime-bridge.ts`, `preview-core.ts`, `preview-service.ts`, `runtime-checks.ts`
- `apps/desktop/src/renderer/src/`：`App.tsx`, `monaco-setup.ts`, `stores/` (`workspace`, `diagnostics`, `chat`, `changeset`, `run`, `preview`, `insights`, `settings`), `features/` (`explorer`, `editor`, `terminal`, `workbench`, `ai-panel`, `preview`, `insights`, `settings`)
- `evals/`：`tasks.ts`, `run-eval.ts`, `eval.test.ts`

---

## 3. 核心链路面试复盘（Engineering Deep-Dive & Tradeoff Q&A）

### Q1：为什么选择 Electron + Monaco + 标准 LSP 自研架构，而不直接 Fork VS Code（Code-OSS）？
- **取舍核心**：`Code-OSS` 构建链与扩展宿主极重且强制遵循插件槽位限制，难以自由编排 Trae SOLO 式“代码 + 实时浏览器预览 + Diff 审查 + 分支树”一体化交互；同时 VS Code 的核心语义智能本身来自独立 **LSP Server** 进程，而非编辑器壳本身。
- **工程落地**：我们把全套编辑器内核（Multi-Model Monaco、`DiffEditor`、`IContentWidget`）、LSP JSON-RPC 监督进程（`typescript-language-server --stdio`）和 AI 内核完全解耦，做到 `packages/*` 零 `electron` 导入依赖，使评测与核心引擎可直接在纯 Node.js 中跑通。

### Q2：接入 `@earendil-works/pi-coding-agent` 时遵循了哪些边界？为什么坚持薄封装？
- **不重造轮子**：直接复用 `AgentSessionRuntime` 管理会话生命周期与分支/Fork、复用 `ModelRuntime` + `SettingsManager` 管理多厂商模型与认证、复用 `session.steer()` / `session.followUp()` 处理流式插队、复用 `createMcpExtension()` 连接外部 stdio/HTTP MCP 工具。
- **真正增值的自研层**：在 Pi 官方扩展口（`pi.on("tool_call" | "before_agent_start" | "tool_result" | "session_before_compact")`）做 IDE 深度融合：
  1. `safety-guard.ts` 与 `mcp-policy.ts`：统一将危险命令行与写/Codemode MCP 调用门禁映射到 Desktop UI 审批卡片；
  2. `CheckpointStore`：`before_agent_start` / `onBeforeFileMutation` 采集改前基线，支撑单文件 Diff 审查与整轮一键原子回滚（不污染用户真实 Git 工作区与暂存区）；
  3. `rules-injector.ts` & `compact-anchor.ts`：结合编辑器当前打开标签、Cursor 选区、LSP 问题与待审 ChangeSet 自动注入关键锚点。

### Q3：如何解决 Monaco 内置 TS Worker、实时 LSP 与全项目 `tsc` 三者的报错打架与性能问题？
- **冲突根源**：Monaco 自带 Worker 默认只看得见单文件，开启语义检查会在有 `node_modules` 或多文件工程中产生大量误报；而仅跑 `tsc` 反馈太慢（1~3s），无法在输入时实时标红；如果 LSP 和 `tsc` 同时写入同一行，UI 会出现双倍红线。
- **解法**：
  1. Monaco 仅保留轻量语法校验（`noSemanticValidation: true`）；
  2. `DiagnosticsStore` 显式区分 `source: "lsp"` 与 `"tsc"`：未保存编辑毫秒级走 `lsp` 增量同步（防抖 220ms），保存或 Agent 修改文件后触发 `tsc --noEmit` 做全工程兜底，并按 `(file, line, code)` 对重叠诊断做智能去重；
  3. 同步解决自写引发的 Chokidar `watch` 二次触发去重问题，避免死循环重跑检查。

### Q4：Builder / SOLO 自愈闭环（Self-Heal）为什么需要熔断器，Eval 如何量化证明其价值？
- **问题**：无边界的 AI 重试会导致 Token 与费用爆炸，面对缺少外部依赖或架构矛盾的任务会陷入死循环。
- **工程设计**：`BuilderOrchestrator` 以工作区 LSP + `tsc` 为裁判，设置严格 `maxIterations`（默认 4 轮）状态机（`planning -> executing -> verifying -> healing -> completed / failed`），并在每轮仅收集真实受影响文件的 `error` 级诊断回灌给模型。
- **量化结论**（实测见 [EVAL_BENCHMARK.md](./EVAL_BENCHMARK.md)）：在 5 个包含严格空值检查、跨文件签名重构、规则边界和事件 Schema 同步的 TypeScript 多文件任务上，无规则与无自愈基线 Pass@1 为 **0% (0/5)**，接入 Context Engine + Builder LSP 自愈闭环后 Pass@1 提升至 **100% (5/5)**，平均校验轮次控制在 **1.6 轮**。

### Q5：Windows Electron 桌面端工程化与打包踩过哪些真实深坑？
1. **ConPTY 启动 15ms 竞态崩溃**：Windows 下快速脚本退出与 UI `ResizeObserver` 首帧 `fit()` 并发时，`node-pty` 在 pipe 尚未就绪前缓存 `_deferreds` 回调并引发未捕获异常。通过在 `PtyManager` 维护 `cols/rows` 去重 + `pipeReady` 延后应用尺寸 + `exitEmitted` 守卫彻底根治。
2. **Electron Main 调用 `tsc` / Language Server**：Windows 上 Node `spawn("tool.cmd")` 会因 `.cmd` wrapper 失败，且打包后不能指向外部路径；改为定位 JS 入口脚本并通过 `{ ELECTRON_RUN_AS_NODE: "1" }` + `process.execPath` 启动。
3. **`electron-builder` 默认排除 `**/*.d.ts` 与工作区软链**：首次实地测试打包版 `Pi-Code.exe --smoke-exit` 时发现两类隐性打包 Bug——`externalizeDepsPlugin` 若保留外部 `@picode/*` 软链会在便携包启动失败，`electron-builder` 默认剥离 `node_modules/typescript/lib/*.d.ts` 会导致打包后 `tsc` 误报 11 项内置全局类型缺失。最终通过 `electron-vite` 内联所有 4 个内部工作区包 + `electron-builder.yml` `extraResources` 保留完整 `typescript` 声明库 + `asarUnpack` 物理路径解析，实现独立 `.exe` 全量端到端冒烟一次性通过。
