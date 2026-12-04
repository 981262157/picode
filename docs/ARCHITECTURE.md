# Pi-Code 独立 AI IDE 软件架构设计文档（Architecture Design Document）

> **项目定位**：基于 **Electron + Monaco Editor + xterm.js + 标准 LSP + `@earendil-works/pi-coding-agent`（`pi` v1.7.0+ 生态）** 构建的 **AI-Native 独立桌面 IDE（对标 Trae / Trae SOLO）**。  
> **核心原则**：不 Fork 百万行 `Code-OSS` 源码，也不重复造 Pi 内置轮子（MCP、Compaction、Steering 队列、Settings/Model 管理均复用 Pi SDK 能力并做薄层封装）；把主要工程精力集中在 **Electron 三栏工作台、Monaco Diff/Inline Edit、LSP 自愈闭环、Live Preview、安全审批门禁与 SQLite Trace/Eval 评测体系** 上。

---

## 1. 产品形态与核心能力矩阵（对标 Trae / SOLO）

Pi-Code Desktop 打破传统插件的固定栏位限制，提供 **AI-Native 多模态工作台**：
- **左栏**：工作区文件树、全局搜索（Ripgrep）、Git 变更与 Checkpoint 快照列表
- **中栏**：多 Tab **Monaco 代码编辑器**（含右上角 **▶ 一键运行 Code Runner**） / 原生双栏 **Monaco DiffEditor** / **Web 实时预览窗口（Live Preview）**
- **底栏**：真实交互终端（`xterm.js` + `node-pty`）+ **Problems 问题面板**（实时聚合 LSP/Checker 报错）
- **右栏**：AI 工作台（Chat / Builder-SOLO / 树形分支图 / ChangeSet 审批 / Trace 洞察看板）
- **全局设置中心**：Providers & API Keys（`ModelRuntime`）、模型路由（`SettingsManager`）、MCP 服务器管理、安全策略配置

| 模块 | 对标 Trae 能力 | Pi-Code 核心实现 | 技术亮点（面试可讲） |
| :--- | :--- | :--- | :--- |
| **Chat 模式** | 侧边栏 AI 对话 | 流式 Markdown + `@` 上下文引用（文件/选区/报错/终端/规则） | 基于 Pi 原生树形 JSONL 的历史分支回溯（Branching） |
| **Builder / SOLO 模式** | 自主多文件开发 | 任务规划清单 + ChangeSet 暂存审查 + 自动跑测/预览报错自愈 | 状态机编排、Checkpoint 事务回滚、LSP + Runtime 双自愈 |
| **Inline Edit** | `Ctrl/Cmd+K` 内联编辑 | Monaco 原生 `ContentWidget` 浮层 + 原地红绿 Diff 预览 | 局部行号锚点修改、零窗口切换低延迟流式 Patch |
| **代码检查与智能** | 报错红线/补全/跳转 | **LSP Manager**（TS/ESLint/Pyright 等）+ Monaco `setModelMarkers` | 深入理解 LSP JSON-RPC 协议，报错既画给人看也喂给 AI |
| **一键运行代码** | 右上角 ▶ Run 按钮 | 编辑器操作区三角运行按钮 + 多语言/脚本解析器 + 复用 `PtyManager` 专用运行终端 | 运行前自动落盘、PowerShell 安全引用、与终端报错一键回流联动 |
| **Rules & MCP** | `.trae/rules` & MCP | 兼容 `AGENTS.md` + `.picode/rules/*.md`；复用 `createMcpExtension()` + 门禁拦截 | 动态 Prompt 组装管线、复用 Pi MCP/Codemode 与统一权限拦截 |
| **模型与密钥中心** | 模型管理 / API 配置 | 基于 `ModelRuntime` + `SettingsManager` 的独立 UI 设置中心与引导向导 | 脱离 VS Code `settings.json` 后的多厂商凭证安全管理与意图路由 |
| **Live Preview** | SOLO 实时预览联动 | 内嵌 `WebContentsView` 预览窗自动捕获 Dev Server 与 Console 错误 | 构建错 + 运行时报错自动回流给 Agent 修复 |
| **Trace & Eval** | 可观测与自动化评测 | SQLite 全链路 Trace 落库 + Insights 看板 + 脱离 UI 的离线 Eval | 用量化通过率与 Token 成本证明架构优化效果 |

---

## 2. 总体架构与进程拓扑

系统采用 **Electron 三进程 + 纯 Node.js 运行时层解耦** 架构。所有核心 AI 与语言分析能力都不强绑定 Electron UI，从而支持**独立于桌面端运行单元测试与离线 Eval**：

```mermaid
flowchart TB
    subgraph Renderer["Electron Renderer 进程 (React 19 + Vite + Tailwind)"]
        Workbench["AI 工作台布局 (文件树 / Chat / Builder / 设置中心 / Insights)"]
        Monaco["Monaco Editor + DiffEditor (内置 TS Worker + Markers)"]
        TermUI["xterm.js 交互终端 + Problems 面板"]
        Preview["Live Preview 错误采集桥 (配合 WebContentsView)"]
    end

    subgraph Preload["Preload 安全桥接层"]
        Bridge["contextBridge Typed IPC API"]
    end

    subgraph Main["Electron Main 进程 (系统与安全边界)"]
        IPC["IPC Router / 窗口生命周期 / WebContentsView 管理"]
        FS["FS Service + Chokidar Watch + Checkpoint 快照 + safeStorage"]
        PTY["node-pty 终端管理器 + Git CLI Wrapper"]
    end

    subgraph Workers["独立 Node.js 运行时层 (UtilityProcess 或子进程，可脱离 Electron 单跑)"]
        Agent["Agent Runtime (pi-coding-agent v1.7.0+ SDK + 内联扩展工厂)"]
        LSP["LSP & Checker Manager (ts-language-server / eslint / pyright 等)"]
        Ctx["Context Engine (Ripgrep / Tree-sitter / Rules Loader)"]
        Store["Telemetry Store (SQLite Trace: WASM 或 ABI 对齐原生包)"]
    end

    subgraph External["大模型与外部生态"]
        LLM["Multi-Provider LLM (via pi-ai & ModelRuntime)"]
        ExtMCP["外部 MCP Servers (via createMcpExtension)"]
    end

    Renderer <--> Bridge
    Bridge <--> IPC
    IPC <--> FS
    IPC <--> PTY
    IPC <-->|"Typed RPC"| Agent
    IPC <-->|"LSP JSON-RPC Bridge"| LSP
    Agent <--> Ctx
    Agent <--> Store
    Agent <-->|"LSP Diagnostics 查询"| LSP
    Agent <-->|"Unified Stream API"| LLM
    Agent <-->|"mcp.json + tool_call 门禁"| ExtMCP
```

### 关键架构决策（ADR）

#### ADR-01：为什么选 Electron + Monaco + LSP，而不是 Fork `Code-OSS`？
- **决策**：采用 **Electron + Monaco Editor + xterm.js + 标准 LSP** 自主组装轻量 IDE。
- **原因**：
  1. `Code-OSS` 仓库体量极大、构建链沉重且 Workbench UI 以传统命令式 DOM 框架编写，Vibe Coding 极易改崩且编译调试成本高；非微软官方 Fork 也无法直连官方扩展市场。
  2. VS Code 的语法报错、补全、跳转本质上依赖独立的 **LSP Server**（如 `typescript-language-server`、`pyright`、`gopls`），而非编辑器外壳本身。由后台进程直接管理标准 LSP 并映射到 Monaco，即可覆盖 JS/TS/React/Python/Go 等主流开发 80%+ 的核心编码体验。
  3. UI 布局 100% 自主可控，能轻松实现类似 Trae SOLO 的“对话 + 代码/Diff + 实时网页预览”联动体验，且全栈代码清晰可控。

#### ADR-02：基于 `pi-coding-agent` v1.7.0+ 的 SDK 真实边界与“不重造轮子”原则
经核查本机 `@earendil-works/pi-coding-agent` (`1.7.0`) 导出与 SDK 示例，明确采用以下**真实 API 与复用边界**：
1. **会话生命周期与认证配置**：
   - 使用 **`createAgentSessionRuntime`（`AgentSessionRuntime`）** 管理 `newSession()`、`switchSession()`、`fork()` 流程（切换后重新执行 `session.bindExtensions({})` 与 `session.subscribe(...)`），底层由 **`ModelRuntime`**（`ModelRuntime.create({ authPath, modelsPath })`、`setRuntimeApiKey()`）管理模型凭证，由 **`SettingsManager`**（`SettingsManager.create(cwd)`、`applyOverrides()`、`flush()`）管理全局与项目设置。
2. **安全拦截与扩展注册（替代伪钩子名）**：
   - 通过 `DefaultResourceLoader` 的 **`extensionFactories`** 注册内联扩展，在扩展内监听真实生命周期事件：
     - **`pi.on("tool_call", ...)`**（配合 `isToolCallEventType("bash" | "powershell" | "write" | "edit", event)`，返回 `{ block: true, reason }`）：实现安全门禁与 ChangeSet 变更拦截；
     - **`pi.on("before_agent_start", ...)`**：按模式动态注入 `.picode/rules` 与当前 IDE 上下文；
     - **`pi.on("tool_result", ...)`** / **`pi.on("turn_start", ...)`**：联动 Checkpoint 快照与 LSP Diagnostics 自动检测。
3. **复用 Pi 原生 MCP / Steering / Compaction**：
   - **MCP 能力**：直接在 `extensionFactories` 中接入 **`createMcpExtension()`**（按需结合 `createCodemodeExtension()` / `createToolSearchExtension()`），并在 `createAgentSession` 后调用 `await session.bindExtensions({})` 自动连接 `mcp.json` 服务；自研代码只做 **策略/权限门禁包装** 与 **UI 配置读写**，不重写 MCP 传输层。
   - **打断与队列控制**：直接复用 `AgentSession` 原生 **`session.steer()`** 与 **`session.followUp()`**，不做多余手写消息调度器，只保留薄适配器对接前端流式状态。
   - **上下文压缩**：默认复用 Pi 原生自动 **Compaction**（通过 `SettingsManager` 配置开关与模型），仅通过 **`pi.on("session_before_compact", ...)`** 与 `session.compact()` 做薄封装，用于注入工作区关键文件锚点。

#### ADR-03：渐进式代码检查与智能支持（三层落地）
1. **第一层（开箱即用，Slice 1.2）**：配置好 Monaco Web Worker，获得 JS/TS/JSON/CSS/HTML 语法高亮与基础语法检查；但在接入真实项目级 LSP（Slice 2.3）前，故意将 Monaco 内置 TS/JS Worker 的 `noSemanticValidation` 设为 `true`（仅保留 `noSyntaxValidation: false`），避免隔离的单文件 Worker 对跨文件相对导入或 `node_modules` 产生虚假红线。
2. **第二层（主力项目级精确检查，Slice 2.1 + 2.2 已落地）**：`@picode/lsp-manager` 在独立 Node 子进程调用 `tsc --noEmit` / `eslint`（由 Electron 主进程使用 JS CLI 入口 + `ELECTRON_RUN_AS_NODE=1` 启动），将结果统一归一化为工作区相对路径 + `file://` URI 的 `DiagnosticItem[]` 存入共享 `DiagnosticsStore`；主进程 `DesktopDiagnosticsService` 通过 `FS_WRITE_FILE` 与 Chokidar（1500ms 自写去重 + 防抖）推送快照，前端调用 `monaco.editor.setModelMarkers(..., "picode-diagnostics", ...)` 绘制波浪线并驱动 Problems 面板点击跳转，未来 `agent-runtime` 也将复用同一 `DiagnosticsStore` 实例。
3. **第三层（标准 LSP 实时交互，Slice 2.3 计划）**：后台以子进程拉起 `typescript-language-server --stdio`（及按需扩展 `pyright` 等），通过轻量 JSON-RPC Bridge 接入 `didOpen` / `didChange` / `publishDiagnostics` / `definition` / `hover` / `completion`，映射到 Monaco `registerDefinitionProvider` 等接口，实现**输入即报错、`Ctrl+点击` 跨文件跳转与完整补全**。

#### ADR-04：Schema 统一、原生依赖 ABI 与本机工程约束
- **本机与仓库实测基线（截至 Slice 2.2）**：Node `v24.13.0`（满足 `pi-coding-agent` `>=22.19`）、npm `11.6.2`（无全局 `pnpm`）、TypeScript `6.0.3`、Vitest `5.1.2`、Biome `2.6.9`、Electron `45.5.0`（Chromium `156.x`）、React `19.3.1`、Monaco Editor `0.58.0`。
- **TS 6.0 编译约束**：`tsconfig.base.json` 启用了 `strict`、`noUncheckedIndexedAccess` 与 `verbatimModuleSyntax`，且 TypeScript 6.0 不再隐式加载 `@types/node`；凡使用 Node 内置 API 的工作区包或 Main 配置必须显式声明 `"types": ["node"]`。
- **单一 Schema 体系（TypeBox）**：`@earendil-works/pi-coding-agent` 全线使用 **`typebox`**（`1.3.27`）定义工具参数（`Type.Object(...)`）。因此 `packages/protocol` **统一采用 TypeBox**（不使用 Zod），实现 `protocol`、IPC 校验、Pi 自定义工具定义之间的零转换单一 Schema 体系。
- **SQLite 与 `node-pty` 原生模块 ABI 策略**：
  - `node-pty` 与 `better-sqlite3` 均为 C++ 原生模块，与 Electron 内置 Node ABI 强绑定，打包 `.exe` 时极易因 ABI 不匹配崩溃。
  - **SQLite 决策**：Trace 存储优先采用 **纯 WASM SQLite（`sql.js` `1.17.0`）** 以彻底消除原生编译与跨平台打包风险；`node-pty` 若在生产打包遇阻，保留基于 `child_process` 的命令行降级策略并纳入 `asarUnpack`。

---

## 3. Monorepo 目录与模块划分（专为 Vibe Coding 设计）

```text
d:\vscode\picode\
├── package.json                        # npm workspaces 根配置与统一脚本
├── tsconfig.base.json                  # 统一 TS 编译配置
├── docs/
│   ├── ARCHITECTURE.md                 # 本架构文档
│   ├── WORKFLOW.md                     # 单切片 Vibe Coding 协作与验收流程
│   ├── HANDOFF.md                      # 跨对话最新工程状态与避坑交接文档
│   └── EVAL_BENCHMARK.md               # 离线评测实验记录（Phase 4 补充）
├── packages/
│   ├── protocol/                       # 【契约层】零重依赖，全栈统一使用 TypeBox（已落地）
│   │   └── src/
│   │       ├── ipc.ts                  # Main <-> Renderer 所有 IPC 通道与 PicodeBridge 契约
│   │       ├── events.ts               # Agent 流式事件 Schema (text_delta / tool / error 等)
│   │       ├── agent.ts                # Agent 状态、请求、图片/文本多模态附件契约
│   │       ├── workspace.ts            # 工作区、文件读写与 Chokidar Watch 事件契约
│   │       ├── terminal.ts             # PTY 创建/写入/缩放/退出契约
│   │       ├── lsp.ts                  # DiagnosticItem / DiagnosticsSnapshot / CheckRequest
│   │       ├── settings.ts             # Provider / Model / Theme / Locale / TestConnection
│   │       ├── path-utils.ts           # Windows/POSIX 路径归一化与 file:// URI 转换
│   │       ├── changeset.ts            # FileChange / Checkpoint / Rollback 数据结构 [Phase 2.4]
│   │       └── rules.ts                # Rules / Context / Telemetry 类型定义 [Phase 3/4]
│   │
│   ├── agent-runtime/                  # 【AI 内核层】纯 Node.js，不依赖 Electron（MVP 已落地）
│   │   └── src/
│   │       ├── session-host.ts         # 封装 createAgentSessionRuntime / 会话状态机
│   │       ├── settings-service.ts     # 封装 ModelRuntime / SettingsManager / 凭证加解密桥
│   │       ├── steering-adapter.ts     # 薄封装 prompt / steer / followUp 与附件映射校验
│   │       ├── inline-extensions/      # 通过 extensionFactories 注入 Pi 的内联扩展
│   │       │   ├── tool-guard.ts       # Slice 1.5 基础路径越权与高危命令拦截（待 2.4 扩展）
│   │       │   ├── mcp-policy.ts       # 包装 createMcpExtension() + 工具审批策略 [Slice 3.4]
│   │       │   ├── rules-injector.ts   # pi.on("before_agent_start") 动态注入规则 [Slice 3.1]
│   │       │   └── compact-anchor.ts   # pi.on("session_before_compact") 锚点保留 [Slice 3.1]
│   │       ├── mode-orchestrator.ts    # Chat / Builder-SOLO / Inline 状态机编排 [Slice 3.2]
│   │       └── telemetry.ts            # SQLite (WASM) 全链路 Trace 记录 [Slice 4.1]
│   │
│   ├── context-engine/                 # 【上下文工程层】纯 Node.js [Phase 3]
│   │   └── src/
│   │       ├── rules-loader.ts         # 解析 AGENTS.md 与 .picode/rules/*.md (4种匹配模式)
│   │       ├── repo-indexer.ts         # Ripgrep 快速检索 + Tree-sitter AST 符号提取
│   │       └── context-packer.ts       # Token 预算分配与显式/检索上下文去重排序
│   │
│   └── lsp-manager/                    # 【语言分析层】纯 Node.js，不依赖 Electron UI
│       └── src/
│           ├── cli-checker.ts          # 项目级检查器 (tsc --noEmit / eslint JSON 解析) [已落地]
│           ├── diagnostics-store.ts    # 统一聚合实时 Diagnostics 供 UI 与 Agent 查询 [已落地]
│           ├── lsp-supervisor.ts       # 管理语言服务器生命周期 (ts-language-server) [Slice 2.3]
│           └── lsp-jsonrpc.ts          # stdio LSP JSON-RPC 编解码与文档同步 [Slice 2.3]
│
├── apps/
│   └── desktop/                        # 【Electron 桌面端宿主】
│       ├── electron.vite.config.ts     # electron-vite 统一构建 Main / Preload / Renderer
│       └── src/
│           ├── main/
│           │   ├── index.ts            # BrowserWindow 创建、无框 TitleBarOverlay 与 Smoke 门禁
│           │   ├── ipc-handlers.ts     # TypeBox 校验并分发 Renderer 请求至后台模块
│           │   ├── fs-service.ts       # 文件读写、Chokidar 文件监听与工作区沙箱校验
│           │   ├── diagnostics-service.ts # Main 侧诊断调度、防抖与 Chokidar 自写去重 [已落地]
│           │   ├── credentials-store.ts# Electron 异步 safeStorage 适配与 Theme 首屏预读 [已落地]
│           │   ├── pty-manager.ts      # node-pty 终端管理（含 Windows ConPTY 与微批处理）
│           │   ├── runtime-bridge.ts   # 懒加载管理 PiSessionHost 生命周期
│           │   ├── runtime-checks.ts   # node-pty / sql.js 启动及冒烟探测
│           │   └── checkpoint-store.ts # 任务级基线快照与一键 Rollback [Slice 2.4]
│           ├── preload/
│           │   └── index.ts            # contextBridge 暴露白名单 API 给前端
│           └── renderer/src/           # React 19 + Tailwind + Monaco + xterm.js + i18n
│               ├── stores/             # Zustand (workspace / chat / settings / diagnostics)
│               ├── i18n/               # en-US 默认英文界面 + zh-CN 可切换语言包
│               ├── features/workbench/ # TitleBar / BottomPanel / StatusBar
│               ├── features/explorer/  # 懒加载工作区 FileTree
│               ├── features/editor/    # CodeEditorPane / EditorTabs (含 ▶ Run) / run-resolver [Slice 2.5] / diagnostics-markers
│               ├── features/terminal/  # TerminalView / RunTerminalView / ProblemsView
│               ├── features/preview/   # Live Preview 控制条与 Console 报错桥接 [Slice 3.5]
│               ├── features/ai-panel/  # AiChatPanel / ComposerToolbar / ModelPickerPopover / MarkdownView / ToolCallCard / attachment-utils
│               ├── features/settings/  # SettingsModal / OnboardingModal / Providers & Appearance
│               └── features/insights/  # SQLite Trace 可视化看板 [Slice 4.1]
│
└── evals/                              # 【离线评测套件】脱离 Electron 批量验证 Agent 效果
    ├── tasks/                          # 真实小型 Repo 的 Bug 修复与单测补全任务
    └── run-eval.ts                     # 驱动 agent-runtime + lsp-manager 输出定量对比报告
```

---

## 4. 核心业务流设计

### 4.1 Builder / SOLO 自主开发、Diff 审查与 LSP 自愈闭环

```mermaid
sequenceDiagram
    actor User as 开发者
    participant UI as Renderer (React + Monaco)
    participant Main as Electron Main
    participant Agent as Agent Runtime (pi-agent)
    participant LSP as LSP & Checker Manager

    User->>UI: 提交 Builder 任务 (附带 @file / @problems 上下文)
    UI->>Main: IPC: startTask(mode="builder", prompt, context)
    Main->>Main: 创建 Task Checkpoint (保存涉及文件基线快照)
    Main->>Agent: 调度 Prompt (before_agent_start 注入 Rules 与上下文)

    loop Agent Execution Loop
        Agent-->>UI: 推送流式输出 (text_delta / thinking / tool_start)

        alt 模型调用 write / edit 工具
            Agent->>Agent: pi.on("tool_call") 拦截变更并记录 ChangeSet
            Main-->>UI: 更新 Pending Diff 列表 (可在 Monaco DiffEditor 查看)
            Main->>LSP: 通知文件变更并拉取最新 Diagnostics
            LSP-->>Agent: 返回新增 Error/Warning（若有）
            Note over Agent: 若出现编译/类型错误，自主进入下一轮修复
        else 模型调用 bash / powershell 或 MCP 工具
            Agent->>Agent: pi.on("tool_call") 触发 SafetyGuard 风险评级
            alt 高危命令或需授权的 MCP 操作
                Main-->>UI: 弹出审批卡片 (Allow / Reject)
                User->>Agent: 确认授权或拒绝 ({ block: true })
            end
            Agent->>Agent: 执行工具并返回截断日志
        end
    end

    opt 存在 Live Preview 报错
        UI-->>Main: 上报 WebContentsView 捕获的 Console/Build 错误
        Main-->>Agent: 通过 session.steer() 或新一轮提示触发自愈修复
    end

    User->>UI: 在 ChangeSet 审查后点击 Accept 或 Rollback
    Main->>Main: 确认提交最终文件或从 Checkpoint 恢复基线
```

### 4.2 Monaco Editor 与标准 LSP 的双向对接机制

1. **打开/编辑文件同步**：
   - 用户在 Monaco 打开文件时，Renderer 通过 IPC 通知 Main -> `lsp-manager` 发送 `textDocument/didOpen`。
   - 用户输入防抖（如 150ms）后发送 `textDocument/didChange`（传递版本号与增量/全量文本）。
2. **报错标红（Diagnostics）**：
   - `lsp-manager` 收到 `textDocument/publishDiagnostics`（或运行 `cli-checker`）后，统一标准化为 `DiagnosticItem[]` 存入 `diagnostics-store`。
   - Renderer 收到更新后，查找对应文件 URI 的 Monaco Model，调用 `monaco.editor.setModelMarkers(model, 'picode-lsp', markers)` 实时绘制红黄波浪线，并刷新底部 Problems 面板。
3. **跨文件跳转与悬停提示**：
   - 在 Monaco 注册 `monaco.languages.registerDefinitionProvider`、`registerHoverProvider`、`registerCompletionItemProvider`。
   - 当用户按住 `Ctrl+点击` 或悬停变量时，请求经 IPC 发给 `lsp-manager` 查询 Language Server 返回的目标文件路径与行列，Renderer 自动打开对应 Tab 并定位光标。
4. **AI 共享同一套诊断信号**：
   - `agent-runtime` 在工具返回后（`pi.on("tool_result", ...)`）或显式查询时直接读取 `diagnostics-store`，确保 **“人看到的红线”和“AI 看到的报错”100% 同源**。

### 4.3 树形会话分支与实时干预（基于 Pi 原生能力）

- **树形分叉**：依托 `SessionManager` 原生带 `id` / `parentId` 的 JSONL 会话树，配合 `AgentSessionRuntime.fork()` / `switchSession()`，UI 在每条消息或工具步骤旁提供 **“从此处分叉（Fork）”** 按钮，一键切换分支探索不同改法而不污染原对话路径。
- **实时纠正与追加（Steering / Follow-up）**：生成或工具执行期间，用户再次发送消息可选择“**立即纠正（`session.steer()`）**”或“**排在当前任务后执行（`session.followUp()`）**”，无需强制 `abort()` 重来。
- **意图分离模型路由（via `pi-ai`）**：
  - 复杂规划/Builder 使用强推理模型；
  - Inline Edit、自动 Compaction 摘要使用低延迟轻量模型（通过 `SettingsManager` 配置）；
  - 支持同一会话中途无缝切换模型厂商。

### 4.4 Inline Edit（`Ctrl+K` / `Cmd+K` 原地内联编辑）

由于在独立桌面端中 Monaco Editor 的 DOM 与交互完全自主可控，Inline Edit 可直接贴合编辑器生命周期实现：
1. 用户选中代码块按下 `Ctrl+K`，直接通过 Monaco `addContentWidget` 在光标下方挂载原生风格的 React 浮层输入框。
2. 采集选区上下 50 行、当前文件关联的 Diagnostics 错误及匹配的 Rules，向 `agent-runtime` 发起单轮轻量生成。
3. 生成结果后直接在原地以行内红绿高亮预览（或一键切为双栏 Diff），支持 `Tab` 接受、`Esc` 放弃或继续追问微调。

### 4.5 安全与权限分级（Safety Guard）

在 `inline-extensions/safety-guard.ts` 中通过 **`pi.on("tool_call", ...)`** 统一拦截实现：
1. **工作区路径沙箱**：使用 `isToolCallEventType("write" | "edit", event)` 校验规范化后的 Windows 路径边界，默认阻止修改工作区外文件及 `.git`、`.env` 等敏感文件（越权直接返回 `{ block: true, reason }`）。
2. **Shell 命令三级门禁**：使用 `isToolCallEventType("bash" | "powershell", event)` 检查命令内容：
   - **Level 0（白名单自动放行）**：只读检索与安全测试（`git status`、`rg`、`npm test` 等）。
   - **Level 1（通过 IPC 弹窗由用户确认）**：安装依赖、构建、删除/移动文件。
   - **Level 2（强制阻断）**：破坏性系统命令或疑似敏感环境变量外泄命令。
3. **动态审批策略开关（`permissionMode`）**：
   - **`ask`（默认 / 每次询问）**：Level 0 自动放行，Level 1 弹出审批卡片，写操作进入 ChangeSet。
   - **`auto`（自动审批）**：自动放行工作区内的 Level 1 Shell 命令（跳过逐次确认卡片），但 **Level 2 破坏性系统命令、外泄命令及 `.git`/`.env`/工作区外写入仍强制阻断**。
   - **`readOnly`（只读沙箱）**：仅允许只读检查（`read`），直接拦截所有 `write` / `edit` 与 `bash` / `powershell` 执行。
4. **MCP 工具门禁**：对来自 `createMcpExtension()` 的高风险写类工具（如执行 SQL 写操作、浏览器提交表单、GitHub 创建 PR）统一走 Level 1 确认卡片。
5. **Web 预览隔离**：Live Preview 使用 Electron `WebContentsView` 配合独立 `session` Partition 与 `sandbox: true`，仅通过受控机制监听 Console/PageError，禁止预览页访问本地 IPC。

### 4.6 模型、密钥与设置中心（Settings & Credentials Center）

由于独立桌面端脱离了 VS Code 的 `settings.json` 与内置 `SecretStorage` 生态，Pi-Code 专门设计图形化设置中心，底层直接承接 Pi 的 **`ModelRuntime`** 与 **`SettingsManager`**：

1. **应用配置目录规划**：
   - **全局应用数据目录**（如 `%APPDATA%\pi-code\`，或支持设置中一键兼容/指向用户已有 `~/.pi/agent/`）：存放 `auth.json`、`models.json`、`settings.json`、`mcp.json` 与 `telemetry.db`。
   - **项目级覆盖目录**（`<workspace>\.pi\`）：存放项目级 `settings.json`、`mcp.json` 以及 `.picode/rules/`。
2. **模型与凭证安全机制（`ModelRuntime`）**：
   - 使用 `ModelRuntime.create({ authPath, modelsPath })` 管理 Anthropic、OpenAI、Google、DeepSeek 等官方或 OpenAI-Compatible 自定义端点。
   - 前端输入 API Key 后经 IPC 传入主进程：优先结合 Electron `safeStorage` 加密存储本地密钥镜像或写入受限权限 `auth.json`，并在启动/切换时调用 `modelRuntime.setRuntimeApiKey(provider, key)` 注入运行时；回传前端展示时强制做脱敏掩码（如 `sk-***1234`），**绝不把明文 Key 暴露给渲染层日志或 Trace**。
   - 支持首次启动 **Onboarding 引导页**：若检测到当前无可用有效凭证或默认模型，自动引导配置 API Key / OAuth 或本地模型端点（如 Ollama）。
3. **Settings UI 四大设置页（`features/settings/`）**：
   - **Providers & Keys**：各厂商 API Key 录入/连通性测试（Test Connection）、自定义 BaseURL 与模型列表（写入 `models.json`）。
   - **Models & Compaction**：分别为 Chat / Builder / Inline Edit 指定默认模型与 Thinking Level，配置 Compaction 开关与上下文阈值（写入 `SettingsManager` 并 `flush()`）。
   - **MCP Servers**：可视化增删与启停 `mcp.json` 中的 Stdio / HTTP 服务，展示当前暴露的工具列表与连接状态。
   - **Safety & Rules**：配置 Shell 自动放行白名单、先审后写（Pending Diff）策略开关、管理全局与项目 Rules。
4. **输入框底栏控制条与 Antigravity 风格上浮模型选择器（Composer Toolbar）**：
   - 将 AI 对话输入框底栏收敛为紧凑的一体化操作条（从左到右）：
     1. **`+` 上下文/附件按钮**：触发图片/日志上传或后续 `@file` 快捷引用；
     2. **权限控制切换器（`🛡️ 每次询问 / 自动审批 / 仅只读 ⌄`）**：直连 `SafetyGuard` 的实时策略开关（默认 `ask`，可在不丢对话的情况下即时切换 `auto` / `readOnly`）；
     3. **上浮模型选择器（`✦ Model ⌄`）**：点击触发按钮向上弹出浮动列表——头部展示模型标题与快捷 **Thinking Level（`Off`/`Low`/`Med`/`High`/`XHigh`）** 开关；中部按已配置厂商分组展示可用模型（图标、上下文窗口、推理标识与选中勾选 `✓`，点击调用 `session.setModel()` 无损实时热切并同步默认配置），下方以弱化行展示未配置 Key 的厂商并支持一键跳入设置中心；底部展示当前会话上下文占用进度（基于 Pi `getContextUsage()`）及“管理模型与密钥”入口；
     4. **紧凑发送/停止操作区（`[↑]` / 停止与插队按钮）**：待发送态使用紧凑圆角箭头按钮；语音输入（`🎙️`）列为后续可选扩展，未接入前不展示占位假按钮。`Builder (SOLO)` 等独立工作模式编排将在 Phase 3（Slice 3.2）按独立工作流接入。

### 4.7 一键运行代码流（Editor Run Triangle Action，已完成 Slice 2.5）

针对本地代码文件与项目脚本提供“点击编辑器右上角三角按钮即运行”的原生 IDE 体验，直接复用现有 `PtyManager`（`node-pty`）与 `xterm.js` 终端基础设施，不另起割裂的输出面板：

1. **UI 入口与交互状态**：
   - 在 `EditorTabs` 最右侧操作区（紧邻多文件保存按钮）提供 **▶ Run 三角按钮** 与 **下拉菜单**（快捷键 `F5` / `Ctrl+F5`）：
     - **Run Active File**：按当前激活 Tab 语言直接运行；
     - **Run Project Script**：读取工作区根目录 `package.json` 的 `scripts`（如 `dev`、`start`、`test`、`build`）一键启动；
     - **Stop Run**：当专用运行终端正在执行任务时，三角图标切换为 **■ Stop**（向运行会话发送 `Ctrl+C` 或销毁重启）。
2. **运行前自动落盘收敛**：
   - 触发运行前若当前激活 Tab（或项目脚本模式下的脏文件）存在 `isDirty === true`，自动先调用 `saveTab()` / `saveAllTabs()` 落盘，防止磁盘运行旧代码与编辑器画面不一致；二进制或超出大小限制的文件禁用 Run 按钮并给出明确提示。
3. **跨语言命令解析与安全引用（`run-resolver`）**：
   - **TypeScript（`.ts` / `.mts` / `.cts`）**：优先检测工作区 `node_modules/.bin/tsx`（或系统 `tsx`），其次利用本机 Node `22.18+`/`24+` 原生类型剥离执行（或结合 `ELECTRON_RUN_AS_NODE=1` 兜底执行已转译 JS/兼容脚本）；
   - **JavaScript（`.js` / `.mjs` / `.cjs`）**：`node`（无系统 `node` 时可按需回退到 `process.execPath` + `ELECTRON_RUN_AS_NODE=1`）；
   - **Python / Shell / 脚本**：`.py` -> `python` / `py`；`.ps1` -> `powershell -ExecutionPolicy Bypass -File`；`.sh` -> `bash`；
   - **安全约束**：所有文件相对路径必须经 `WorkspaceFsService` 沙箱确认处于工作区内，并在注入命令前按目标 Shell（PowerShell 5.1 使用 `&` 与单引号转义内部 `''`）严格引用，严禁裸字符串拼接引发命令注入。
4. **终端面板联动与权限边界**：
   - 点击 Run 后自动展开 `BottomPanel` 并切换至 `Terminal` Tab，优先写入专用 **Run 终端实例**（或在多终端 Tag 中创建/复用 `Run` 会话，避免打断用户手头正在交互的 Shell）；
   - **权限边界**：用户手动点击 ▶ 属于显式本地操作，直接通过 `Terminal` PTY 执行；而 Agent 主动运行的构建/测试命令仍必须经过 `SafetyGuard`（`pi.on("tool_call")`）三级门禁审批；
   - **AI-Native 联动（Phase 3 衔接）**：当运行命令返回非零退出码时，后续可联动“Send Terminal Error to AI”快捷按钮，将末尾终端堆栈喂给 Agent 进行自愈修复。

---

## 5. 上下文工程与 Rules 规范设计

### 5.1 `.picode/rules` 规则规范（兼顾 Trae 体验与 Pi 生态）

同时支持项目根目录 `AGENTS.md`（Pi 原生）与 `.picode/rules/*.md`（YAML Frontmatter）：

```markdown
---
description: "Electron IPC 与 React 状态规范"
mode: "glob"            # always | glob | intelligent | manual
globs: ["apps/desktop/src/renderer/**/*.tsx"]
---
- Renderer 禁止直接依赖 Node 模块，必须通过 window.picodeBridge 调用...
```

- `always`：通过 `pi.on("before_agent_start", ...)` 始终注入（受 Token 预算上限约束）。
- `glob`：当前打开的文件或 `@file` 引用命中 `globs` 时自动生效。
- `intelligent`：仅向 Agent 暴露规则 `description` 索引，由 Agent 按需加载正文。
- `manual`：通过 `@rule-name` 手动激活。

### 5.2 上下文预算分配（Context Budget）

按优先级组装每次请求上下文：
1. **P0（保底保留）**：系统指令 + `always` Rules + 用户当前指令 + 活跃工具 Schema。
2. **P1（高优先级）**：显式 `@file` / `@selection` / `@problems` / Preview 报错 + 最近 3 轮工具执行结果。
3. **P2（按需检索）**：`context-engine` 基于 Ripgrep + Tree-sitter AST 抽取的相关符号片段（优先函数签名与关键实现，避免整文件塞入）。
4. **P3（动态压缩）**：早期历史对话交由 Pi 原生 Compaction + `compact-anchor.ts`（`pi.on("session_before_compact")`）压缩并保留关键修改决策锚点。

---

## 6. 全栈求职核心加分项：可观测性（Trace）与离线 Eval 体系

这套架构专为 **AI 全栈开发** 面试准备了可量化的硬核材料：

1. **本地 SQLite 全链路 Trace（`telemetry.ts`）**：
   记录每轮任务的 `session_id`、`branch_id`、`mode`（chat/builder/inline）、`model`、`prompt_tokens`、`completion_tokens`、`ttft_ms`、`duration_ms`、`tool_calls[]`、`lsp_errors_fixed`、`user_accepted`（注意对 Trace 中的命令参数与环境变量先脱敏）。
2. **桌面端 Insights 看板**：
   内置统计 Tab，展示任务瀑布流耗时、工具调用成功率、多模型 Token/速度对比。
3. **离线自动化 Benchmark（`evals/run-eval.ts`）**：
   由于 `agent-runtime`、`context-engine`、`lsp-manager` 均不依赖 Electron 窗口，可在 Node.js 中直接跑批量评测集（如 10 个真实小型 Repo 的 Bug 修复 / 单测补全任务）：
   - 对比 **基线组（仅基础工具）** vs **完整组（AST 上下文 + LSP Diagnostics 自动修复闭环）**；
   - 输出真实可信的 **Pass@1 通过率、平均修复轮次、平均 Token 成本**，可直接写入简历与开源仓库 `EVAL_BENCHMARK.md`。

---

## 7. 分阶段迭代路线（Vibe Coding 落地节奏）

### Phase 0：Monorepo 脚手架与最小桌面壳验证（2~3 天，已完成 `12365bf`..`1ff7274`）
- 初始化根 `package.json`（npm workspaces）与 `tsconfig.base.json`。
- 安装并实测验证 `@earendil-works/pi-coding-agent`（`1.7.0`）与 `typebox` 在本机 Node `v24.13.0` 下的 SDK 最小调用（`createAgentSession` / `ModelRuntime` / `SettingsManager`）。
- 用 `electron-vite` 搭起 `apps/desktop` 最小窗口（加载 React + Tailwind + Monaco 编辑器组件），并提前验证 Windows 下 `node-pty` 编译/降级策略与 WASM SQLite 初始化。
- 编写 `packages/protocol` 第一版 TypeBox 契约。
- **验收标准**：`npm run typecheck` 通过，打开独立桌面窗口能加载空白 Monaco 编辑器并正常通信 IPC。

### Phase 1：基础 IDE 工作台 + 设置中心 + Pi Chat MVP（4~5 天，已完成 `8e9146d`..`ffd22bc`）
- 实现 `fs-service.ts`（工作区打开、文件树、保存与文件变更监听）与 `pty-manager.ts`（底部 `xterm.js` 真终端）。
- 实现基础 **Settings & Credentials Center**（接入 `ModelRuntime` + `SettingsManager` + 异步 `safeStorage`，支持 VS Code 深浅色主题、中英文切换、Onboarding 引导与连通性测试）。
- 实现 `agent-runtime` 基础会话宿主（`createAgentSessionRuntime` + `steering-adapter.ts` + `tool-guard.ts`），连接右侧 Chat 面板完成流式对话、工具调用卡片及读写文件/终端闭环。
- **Slice 1.6 补充**：支持在 Chat 输入框上传、剪贴板粘贴（`Ctrl+V` 截图）与拖拽图片（对接 Pi `ImageContent[]` 与模型 `supportsImageInput` 校验）及外部文本/日志文件附件（工作区内代码 `@file` 按预算注入仍在 Phase 3 落地）。
- **验收标准**：可在 Pi-Code 独立窗口中配置好 Key，打开任意本地项目，边写代码/用终端，边让 AI 助手分析与改文件（含截图和日志提问）。

### Phase 2：代码检查闭环与 Diff 审查流（5~7 天，Slice 2.1–2.2 已完成 `d027b7f`..`e07b8de`，待 Slice 2.3–2.4）
- 搭建 `packages/lsp-manager`：已落地项目级检查器（`tsc --noEmit` / `eslint`）+ `DesktopDiagnosticsService` + Monaco `setModelMarkers` 报错标红与底部 Problems 点击跳转（Slice 2.1–2.2）；下一步接通 `typescript-language-server` 实现 `definition` / `hover` / `completion`（Slice 2.3）。
- 实现 `safety-guard.ts`（扩展 `pi.on("tool_call")` 拦截）+ `ChangeSet` + `Monaco DiffEditor` 审查模式 + `checkpoint-store.ts` 快照回滚（Slice 2.4）。
- **可选增量切片（Slice 2.5，或并入 Phase 3 之前）**：编辑器右上角 **▶ 一键运行（Run Active File / Project Script）** 与专用 Run 终端联动（运行前自动保存、`run-resolver` 安全路径转义、Stop 中断）。
- **验收标准**：编辑器具备真实报错标红与跳转；Agent 改代码进入待审 Diff 视图，可 Accept / Reject / 一键回滚。

### Phase 3：Trae SOLO 亮点对齐（Builder + Inline Edit + Preview + MCP，已完成 Slice 3.1–3.5）
- 实现 **Builder / SOLO 闭环**：多步任务清单、改后自动拉取 LSP Diagnostics 自愈修复（带 `maxIterations` 熔断器）。
- 实现 **Inline Edit（`Ctrl+K`）**：Monaco `ContentWidget` 内联输入与原地红绿 Diff 预览。
- 实现 **Live Preview**：中栏基于隔离沙箱 `WebContentsView`（`persist:picode-preview`、`http/https` 白名单）内嵌预览本地 Web 服务，自动捕获运行报错喂给 Agent。
- 接入 `.picode/rules` 规则引擎（`pi.on("before_agent_start")`）、`compact-anchor` 与 `createMcpExtension()` + `mcp-policy.ts`（在 Settings UI 中可视化配置 `mcp.json`）。
- **验收状态**：已通过单元测试与 Electron 端到端冒烟验证。

### Phase 4：全栈升华与打包交付（已完成 Slice 4.1–4.4）
- 完成 `trace-redactor` 密钥脱敏 + WASM SQLite（`sql.js`）Trace 落库、Insights 延迟瀑布图看板、Pi 原生树形分支回溯与 Fork UI。
- 编写 `evals/run-eval.ts` 跑通 5 项多文件严格 TS 对比评测，量化结果已沉淀至 [EVAL_BENCHMARK.md](./EVAL_BENCHMARK.md)（Full Stack Pass@1 **100%** vs Baseline **0%**）。
- 配置 `electron-builder` 打包独立 Windows 便携版 `.exe`（验证 `app.asar.unpacked`、TypeScript `.d.ts` 库、Monaco Worker 与 ConPTY 冒烟全绿），完善 `README.md` 与 `docs/HANDOFF.md`（含面试复盘）。

---

## 8. Electron + Windows + Vibe Coding 专属防坑清单（结合实测踩坑持续更新）

1. **严格遵守模块边界**：`agent-runtime`、`context-engine`、`lsp-manager` 绝对不能导入 `electron` 或 `window`；任何系统/编辑器能力通过接口回调注入。
2. **TypeScript 6.0 `"types"` 约束与工作区构建顺序**：
   - 本仓库使用 `typescript@6.0.3`（默认不隐式加载全局 `@types/*`），所有 Node 包与 Electron Main 配置必须显式写入 `"types": ["node"]`；
   - `electron.vite.config.ts` 中主进程构建产物 `out/main/index.mjs` 会保持 `@picode/agent-runtime` 与 `@picode/lsp-manager` 为外部依赖导入，而 `@picode/protocol` 内联；因此**修改任何工作区包后必须先执行 `npm run build:packages`**（按 `protocol -> lsp-manager -> agent-runtime` 顺序编译出 `dist/`），再执行 `@picode/desktop` 的 `typecheck` / `build` / `smoke`。新增工作区依赖后需运行 `npm install --prefer-offline --no-audit` 刷新 `node_modules/@picode/*` 软链。
   - **Phase 4 打包已实测落地**：`electron.vite.config.ts` 已解除对 4 个内部工作区包（`@picode/protocol`/`context-engine`/`lsp-manager`/`agent-runtime`）的外部化，避免便携版因 npm 软链缺失启动失败；同时由于 `electron-builder` 默认会裁剪 `node_modules/**/*.d.ts`，需在 `electron-builder.yml` 中通过 `extraResources` 复制完整 `node_modules/typescript`（保留 `lib/*.d.ts` 供 `tsc` 读取），并通过 `asarUnpack` 拆包 `node-pty` / `sql.js` / `typescript` / `typescript-language-server`；`cli-checker.ts` 与 `lsp-supervisor.ts` 优先解析 `app.asar.unpacked` 物理路径配合 `ELECTRON_RUN_AS_NODE=1` 执行。
3. **主进程派生 CLI 子进程与 Windows `.cmd` 陷阱（已实测）**：
   - 在 Electron 主进程中 `process.execPath` 指向的是 `electron.exe` 而非系统 `node.exe`；且 Node 22+ 在 Windows 上直接 `spawn("tool.cmd")`（`shell: false`）会抛出 `EINVAL`。
   - **标准做法**（已在 `cli-checker.ts` 验证，Slice 2.3 LSP 需沿用）：优先按 `workspaceRoot` 与 `extraSearchRoots`（包含 `app.getAppPath()` 与 `process.resourcesPath`）向上解析 `node_modules/.../bin/*.js` 入口脚本，并以 `{ ...process.env, ELECTRON_RUN_AS_NODE: "1" }` 配合 `process.execPath` 执行，彻底绕过 `.cmd` 与 `cmd.exe` 黑框/壳注入风险；仅当找不到 JS 入口时才回退至平台可执行文件。
4. **Electron 安全策略、无框窗口与 `safeStorage` 异步接口（已实测）**：
   - 坚持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，严禁在 Renderer 暴露裸 `fs`/`child_process`。
   - Electron 45 中请优先使用 `safeStorage.isAsyncEncryptionAvailable()`、`encryptStringAsync()` 与 `decryptStringAsync()`（返回 `{ result }`），避免阻塞主进程事件循环；明文 API Key 绝不下发给 Renderer，界面仅展示 `sk-***1234` 掩码，默认界面语言为英文（可在 Settings 切换 `zh-CN`），深浅色切换同步更新 `BrowserWindow.setTitleBarOverlay`。
5. **Monaco 孤立 Worker 误报与 DOM 装饰异步绘制（Slice 2.2 实测）**：
   - 未接入跨文件真实 Language Server（Slice 2.3）前，必须保持 `monaco.typescript.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false })`，防止单文件 Worker 因看不到项目 `tsconfig.json` / `node_modules` 而与 `DiagnosticsStore` 标红打架；
   - `monaco.editor.setModelMarkers` 同步更新 Model 标记数据，但 `.monaco-editor .squiggly-error` DOM 节点是在下一渲染帧（RAF）异步绘制的，写 UI/Smoke 断言时需显式等待渲染完成。
6. **保存防重与 Chokidar 文件监听去重（Slice 2.2 实测）**：
   - 通过 `FS_WRITE_FILE` 保存后，底层磁盘会在 ~100–300ms 后再触发一次 `chokidar` `change` 事件；`DesktopDiagnosticsService` 通过 1500ms `recentSelfWrites` 窗口抑制同一文件紧随其后的重复自写检查，同时保留外部 AI 修改/终端改文件触发 350ms 防抖检查的能力。
   - **多来源诊断合并约定（Slice 2.3 预警）**：`DiagnosticsStore` 按 `DiagnosticSource`（`tsc`、`eslint`、`lsp`）隔离存储，后续接入实时 `typescript-language-server` 时需协调好文件级 `"lsp"` 实时诊断与项目级 `"tsc"` 诊断的 Owner/展示去重，避免同一错误双倍渲染。
7. **Windows PowerShell 5.1、路径大小写与原生模块兜底**：
   - Windows 终端默认 Shell 为 PowerShell 5.1，**禁止在命令中使用 `&&`**（需改用 `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`）；
   - 所有路径比对与 URI 构造必须统一经 `@picode/protocol` 的 `normalizePathSlashes` / `isSameNormalizedPath` / `pathToFileUri` 处理；
   - 一键运行（Run）向 Windows PowerShell 5.1 注入命令时，必须对路径做单引号转义（`''`）并使用 `&` 调用，禁止直接拼接含空格或特殊字符的未转义路径；若系统未安装全局 `node`，运行 JS/TS 时需显式规划 `ELECTRON_RUN_AS_NODE=1` 兜底与 `cwd` 隔离；
   - `node-pty` 在 `--smoke-exit` 快速退出时可能因 ConPTY 异步清理打印 `conpty_console_list_agent.js: AttachConsole failed`，只要 `ELECTRON_SMOKE_OK` 全项通过且主进程退出码为 `0` 即可视为退出竞态提示；生产环境 `before-quit` 应确保释放 PTY、FS Watcher、Diagnostics 与 Runtime 资源。
8. **Monaco Worker 与打包路径**：在 `electron-vite` 中显式配置 Monaco Web Worker 的静态资源解析与 `MonacoEnvironment.getWorker`，避免开发环境正常、打包为生产 `.exe` 后 Worker 报错 404 导致语法校验失效。

---

## 9. 性能架构与 Electron 优化规范（对照 Electron Performance Checklist）

结合 [Electron 官方性能指南](https://www.electronjs.org/zh/docs/latest/tutorial/performance)，针对 Pi-Code（Electron + Monaco + xterm.js + Node/Pi SDK + LSP）制定以下硬性性能约束与分层优化策略：

1. **冷启动流水线与并发初始化（避免过早加载与串行阻塞）**：
   - **窗口与重模块并发启动**：主进程在 `app.whenReady()` 后先以极轻量同步读取拿到首屏 `theme`（`picode-preferences.json`）并立刻 `createMainWindow()` 启动渲染进程首帧加载，同时并发初始化 `ModelRuntime`、`SettingsManager` 与本地加密密钥库（IPC Handler 通过 Promise 等待就绪），避免重度运行时阻塞窗口创建。
   - **消除重复初始化与启动期重探针**：`SettingsCenterService` 启动时避免重复实例化 `ModelRuntime`；非诊断/非 `--smoke-exit` 模式下跳过启动期额外 `cmd.exe` 子进程与闲置 WASM SQLite 全量实例探测。
   - **重模块按需懒加载**：`node-pty`、LSP 子进程管理器、RIPGREP/Tree-sitter 索引器、`sql.js` Telemetry 等高开销模块不在首屏无关路径上提前实例化。

2. **渲染进程代码分割（Code Splitting）与首帧轻量化**：
   - **路由/面板级 `React.lazy` 懒加载**：`SettingsModal`、`OnboardingModal` 等按需交互浮层仅在激活态时才加载和挂载，零闲置解析成本；`CodeEditorPane`（Monaco）与 `TerminalView`（`@xterm/xterm`）通过动态分包异步加载，让工作台外框（TitleBar + FileTree）优先出图。
   - **构建产物分包（Vite `manualChunks`）**：将体积较大的 `monaco-editor`、`@xterm/xterm` 与基础 `react/zustand/lucide` 拆分为独立 Chunk，配合 Electron/Chromium V8 Bytecode Caching，缩短冷启动 JS 解析耗时。
   - **拒绝冗余 Polyfill**：Electron 45 / Chromium 156 已原生支持现代 ES / DOM API，禁止引入 `core-js`、`regenerator-runtime` 等臃肿 Polyfill。

3. **主进程与渲染进程反阻塞（UI 线程零重算）**：
   - **禁止主进程长同步操作**：热路径（如工作区 `readFile` / `listDir` / `writeFile`）在 `setWorkspaceRoot` 时缓存规范化根路径 `canonicalRootReal`，消除每次文件调用的重复 `realpathSync` 系统调用；文件树严格采用按目录展开懒加载，且默认跳过 `node_modules` / `.git` / `dist` 等大目录。
   - **重型分析独立隔离**：Phase 2/3 引入的 `cli-checker`（`tsc --noEmit` / `eslint`）、`typescript-language-server`、`repo-indexer` 及 WASM SQLite 批量写入，必须运行在独立子进程、`Worker Thread` 或 Electron `utilityProcess` 中，严禁在 Electron 主进程/UI 线程做大体积 AST 或 JSON 同步解析。
   - **绝不使用同步 IPC**：严禁使用 `ipcRenderer.sendSync`，前后端全部采用异步 `ipcRenderer.invoke` 与事件订阅。

4. **高频 IPC 节流与合并（Backpressure & Batching）**：
   - **ConPTY 输出微批处理**：`PtyManager` 对 `node-pty` 高频 `onData` 流按 `8ms` 窗口或 `32KB` 阈值合并后再发送 `TERMINAL_DATA` IPC，避免高输出命令（如 `npm install`、`dir /s`、测试日志）打满 IPC 与渲染帧预算。
   - **Chokidar 文件监听去抖合并**：渲染侧按 `parentRelPath` 做 `120ms` 节流合并目录刷新，防止 `git checkout` 等批量文件变更风暴引发频繁 IPC 重绘。

5. **后续 Phase 性能基线与量化回归**：
   - 保持每阶段构建体积监控（主壳入口 Chunk 目标 `< 500 KB`，重编辑器与终端核心库独立异步分包）。
   - 在打包阶段验证 Electron `asar` 与 Chromium V8 Code Cache 行为，持续在 Smoke / 启动基准中校验冷启动到首屏就绪时间与 `consoleErrors === 0`。
