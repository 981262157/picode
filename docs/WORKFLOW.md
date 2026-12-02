# Pi-Code 工程落地与 Vibe Coding 协作流程文档（Engineering Playbook）

> **关联架构文档**：[ARCHITECTURE.md](./ARCHITECTURE.md)  
> **文档目标**：把架构文档拆解为可执行的 **单切片开发闭环（Slice-by-Slice）**、**人机职责分工** 与 **防失控止损流程**。你不需要逐行阅读所有代码，只需按本流程担任 Tech Lead，用强契约、自动化校验和小步提交稳步交付 `Pi-Code`。

---

## 1. 核心协作原则：Tech Lead 模式 vs 纯许愿模式

| 维度 | 纯许愿式 Vibe Coding（容易崩盘） | 本项目采用的 Tech Lead 式 Vibe Coding |
| :--- | :--- | :--- |
| **任务粒度** | “帮我把 Phase 2 全写了” | **垂直小切片**：每次只做 1 个可验证闭环，改动控制在 1~3 个文件 |
| **质量把关** | 肉眼翻看成百上千行 JSX 找 Bug | **机器门禁 + 关键点验收**：`typecheck` + `test` 全绿 + 你亲自操作界面跑通验收标准 |
| **接口控制** | AI 想到哪改到哪，前后端字段对不上 | **Protocol-First**：先改 `packages/protocol`（TypeBox）跑通编译，再写实现 |
| **排错止损** | 报错后和 AI 来回扯皮十几轮，越改越烂 | **3 轮止损线**：同一个报错连修 2~3 轮无果，直接 `git reset --hard` 回滚重拆 |
| **代码阅读** | 要么逐行死磕耗时太久，要么完全不管 | **85/15 分层**：只看懂 15% 核心链路源码（接口/Agent/LSP/安全），85% UI 胶水只看运行效果 |

---

## 2. 单切片标准执行 SOP（8 步闭环）

每开发一个小切片（Slice），严格按下面 8 步走完一个完整闭环，**上一个切片未验收提交，绝不开下一个切片**：

```mermaid
flowchart TD
    S1["1. 从第3节选定单个 Slice"] --> S2["2. 投喂干净上下文 (当前Slice + protocol + 目标包)"]
    S2 --> S3["3. 先定义或确认 packages/protocol TypeBox 契约"]
    S3 --> S4["4. AI 生成核心实现 + 同步编写 Vitest 单测"]
    S4 --> S5["5. 运行门禁: typecheck + lint + test"]
    S5 -->|"失败"| S6{"6. 连续修复已达 3 轮?"}
    S6 -->|"否"| S4
    S6 -->|"是 (止损)"| S7["执行 git reset --hard 回滚并拆小需求"]
    S7 --> S2
    S5 -->|"全绿"| S8["7. 启动窗口或脚本人工跑通验收标准"]
    S8 -->|"未通过"| S6
    S8 -->|"通过"| S9["8. git commit 固化里程碑 + 记录踩坑点"]
```

### 2.1 开工前固定“三件套”提示词模板

每次开启新任务（尤其是新开对话窗口时），按以下结构给 AI 下达指令，能消除 80% 的上下文幻觉：

```markdown
我们正在开发独立桌面 IDE `pi-code`，架构见 `docs/ARCHITECTURE.md`，流程见 `docs/WORKFLOW.md`。
本次只完成 **Slice X.Y（切片名称）**，严禁提前实现后续切片的功能。

本次允许修改的范围：
- `packages/protocol/src/...`（如需新增或修改 IPC/事件契约）
- `packages/xxx/src/...`（本次目标模块）

硬性约束：
1. 严格遵守模块边界：`agent-runtime` / `context-engine` / `lsp-manager` 禁止导入 `electron` 或 `window`。
2. Schema 统一使用 `typebox`，禁止引入 `zod`。
3. 必须同步编写或更新对应的 `*.test.ts`（Vitest）测试。
4. 先给出简短修改计划与涉及文件，再动手写代码；完成后运行 `typecheck` 和相关测试并汇报真实结果。
```

### 2.2 人工审阅与机器校验分工表（决定你看什么、不看什么）

| 代码类型 | 你是否需要看代码？ | 正确把关方式 |
| :--- | :--- | :--- |
| **`packages/protocol/src/*.ts`** | **必看**（总计几百行） | 亲自确认字段命名是否合理、有没有把敏感明文（如 API Key）暴露给 Renderer |
| **核心引擎胶水**（`session-host.ts`、`safety-guard.ts`、`cli-checker.ts`、`lsp-jsonrpc.ts`、`telemetry.ts`） | **重点看逻辑**（不用背语法） | 让 AI 画出调用流程图，确认拦截点、异常兜底和熔断条件符合预期 |
| **自动化测试**（`*.test.ts`、`evals/`） | **看测试断言名** | 确认测试覆盖了正常路径与失败边界（而不是空跑 mock 糊弄），盯紧命令行全绿输出 |
| **前端界面与样式**（`apps/desktop/src/renderer/**`） | **基本不用读代码** | 启动 Electron 窗口，按切片验收标准亲自点击、输入、断网/报错试一遍即可 |

---

## 3. 全阶段切片拆解清单（Slice-by-Slice Roadmap）

每个切片均设计为 **1~2 次有效对话即可落地** 的颗粒度。

---

### Phase 0：Monorepo 脚手架与底层连通性验证（目标：能编译、能调通 Pi、能弹窗）

- **Slice 0.1：Monorepo 基础工程骨架**
  - **范围**：根 `package.json`（npm workspaces）、`tsconfig.base.json`、`.gitignore`、统一脚本（`typecheck`、`test`、`lint`）、`vitest` 基础配置。
  - **验收**：`git init` 完成首次提交；空包运行 `npm run typecheck` 通过。
- **Slice 0.2：Pi SDK 本机实测冒烟脚本（关键去风险）**
  - **范围**：临时验证脚本或 `packages/agent-runtime` 最小原型，引入本机 `@earendil-works/pi-coding-agent`（`1.7.0`）与 `typebox`。
  - **验收**：在 Node `v24.13.0` 下成功实测 `ModelRuntime.create`、`SettingsManager.inMemory`、`createAgentSession`、`DefaultResourceLoader` 内联 `extensionFactories` 中的 `pi.on("tool_call", ...)` 拦截打印。
- **Slice 0.3：`packages/protocol` 首版 TypeBox 契约**
  - **范围**：定义基础 IPC 通道（系统 Ping/Pong、工作区路径、错误结构）与事件基类 Schema。
  - **验收**：`packages/protocol` 编译及 Schema 校验单测通过。
- **Slice 0.4：`apps/desktop` 最小桌面窗口 + 原生模块验证**
  - **范围**：使用 `electron-vite` 搭起 Main / Preload（`contextIsolation: true`）/ Renderer（React + Tailwind + Monaco Editor 空编辑器组件），配置好 Vite 下 `MonacoEnvironment.getWorker`；同步测试 Windows 下 `node-pty` 安装与 `@electron/rebuild`（若受阻则记录并确认 `child_process` 兜底方案）。
  - **验收**：执行启动命令后弹出独立桌面窗，渲染出可输入代码的 Monaco 编辑器，点击按钮能完成一次 Renderer ↔ Main Typed IPC 通信。

---

### Phase 1：基础 IDE 工作台 + 设置中心 + Chat MVP（目标：可替代基础编辑器+聊天）

- **Slice 1.1：本地文件系统服务与左侧文件树**
  - **范围**：`fs-service.ts`（打开文件夹弹窗、递归/懒加载目录树、安全读写文件、Chokidar 监听）+ `protocol` 文件操作契约 + 左侧文件树 UI。
  - **验收**：能打开本地任意项目目录，展开文件树并创建/重命名/读取文件，外部修改文件时树自动刷新。
- **Slice 1.2：Monaco 多 Tab 编辑器与基础高亮**
  - **范围**：`features/editor/`（多 Tab 切换、脏状态红点、`Ctrl+S` 保存、内置 TS/JS Worker 高亮与基础语法提示）。
  - **验收**：同时打开多个 TS/JS/MD 文件切换编辑，修改后显示未保存标记，`Ctrl+S` 真实写入磁盘。
- **Slice 1.3：真实交互终端与问题面板骨架**
  - **范围**：`pty-manager.ts`（Windows PowerShell 适配）+ 底部 `xterm.js` 面板（支持输入命令、resize 自适应、清空）。
  - **验收**：在底部终端敲 `dir`、`node -v`、`npm -v` 输出与颜色正常，窗口拉伸终端自动排版。
- **Slice 1.4：模型、密钥与设置中心（Settings & Credentials）**
  - **范围**：`credentials-store.ts`（`ModelRuntime` + `SettingsManager` + Electron `safeStorage` 掩码脱敏）+ `features/settings/`（Providers & API Keys 页、Test Connection 测试、默认模型切换、首次启动 Onboarding 弹窗）。
  - **验收**：在界面填入 API Key 并测试连通性成功，重启应用后 Key 仍可用且前端仅显示脱敏掩码（如 `sk-***1234`）。
- **Slice 1.5：Agent Runtime Chat 闭环接入**
  - **范围**：`packages/agent-runtime`（`session-host.ts` 封装 `createAgentSessionRuntime`、`steering-adapter.ts` 封装 `steer()`/`followUp()`）+ 右侧 Chat 面板（流式 Markdown、代码块、工具执行折叠卡片、Abort 停止按钮）。
  - **验收**：在右侧对当前打开项目提问、让 AI 读取文件并执行安全命令，能流式看到回复与工具卡片，生成中途可打断或纠偏。
- **Slice 1.6：对话多模态图片与外部文本附件**
  - **范围**：`protocol`（扩展 `AgentPromptRequest` 支持 `images` / `attachments` 与模型 `supportsImageInput` 标记）+ `steering-adapter.ts`/`session-host.ts`（对接 `AgentSession` 原生 `prompt(text, { images })` / `steer` / `followUp`、MIME 与体积校验、文本文件安全封装、非视觉模型拦截提示）+ `AiChatPanel`（上传按钮、剪贴板 `Ctrl+V` 截图粘贴、拖拽放入、暂存缩略图与历史消息附件展示；工作区内代码 `@file` 上下文打包仍归属 Slice 3.2）。
  - **验收**：可在输入框选图、粘贴截图或拖入 `.log`/`.txt`/代码片段，发送前可预览与移除；发送后主进程将其安全映射为 Pi `ImageContent[]` 与结构化文本附件，纯文本模型带图发送会明确拒绝或提示。

---

### Phase 2：代码检查闭环与“先审后写”Diff 审查（目标：报错标红 + 改码安全可控）

- **Slice 2.1：项目级 CLI 检查器与统一 Diagnostics 仓库**
  - **范围**：`packages/lsp-manager/src/cli-checker.ts`（运行 `tsc --noEmit` / `eslint` 并解析行列结构化报错）+ `diagnostics-store.ts` + Vitest 单测（针对测试夹具项目）。
  - **验收**：纯 Node 单测对故意写错类型的夹具项目跑出精确 `{ file, line, column, severity, message }` 数组。
- **Slice 2.2：Monaco 报错标红与底部 Problems 面板**
  - **范围**：文件保存或变更后触发 `cli-checker`，前端调用 `monaco.editor.setModelMarkers` 绘制红黄波浪线，悬停显示错误文本，底部 Problems 面板支持点击跳转对应行列。
  - **验收**：在编辑器里故意写一个类型错误并保存，红波浪线和底部 Problems 列表同步出现；改对后红线消失。
- **Slice 2.3：标准 LSP 实时交互（可选优先 TS）**
  - **范围**：`lsp-supervisor.ts` + `lsp-jsonrpc.ts`（对接 `typescript-language-server --stdio`，支持 `didOpen`/`didChange`/`publishDiagnostics`/`definition`/`hover`/`completion`）+ Monaco Provider 注册。
  - **验收**：不用保存，敲错类型立即出红线；`Ctrl+点击` 变量能跨文件跳转到定义 Tab。
- **Slice 2.4：安全拦截、ChangeSet Diff 审查与 Checkpoint 回滚**
  - **范围**：`inline-extensions/safety-guard.ts`（`pi.on("tool_call")` 拦截路径越权与高危命令弹窗确认）+ `checkpoint-store.ts`（任务前快照）+ `Monaco DiffEditor` 审查模式（Accept / Reject / 一键 Rollback）。
  - **验收**：让 AI 修改两个文件并执行命令：高危命令弹出审批卡；文件改动可在双栏 DiffEditor 中查看并成功测试“一键回滚到修改前”。

---

### Phase 3：Trae SOLO 核心亮点对齐（目标：自主构建、内联修改、MCP 与实时预览）

- **Slice 3.1：上下文工程引擎与 `.picode/rules` 规则加载**
  - **范围**：`packages/context-engine`（`rules-loader.ts` 支持 4 种模式 + `AGENTS.md`、`repo-indexer.ts` 基于 Ripgrep/Tree-sitter 检索符号、`context-packer.ts` 预算分配）+ `rules-injector.ts`（`pi.on("before_agent_start")`）+ `compact-anchor.ts`（`pi.on("session_before_compact")`）+ Vitest 单测。
  - **验收**：单测验证规则按 Glob 精准命中，且上下文超预算时优先保留 P0/P1。
- **Slice 3.2：Builder / SOLO 自主模式与 LSP 自愈循环**
  - **范围**：`mode-orchestrator.ts` + `@file/@problems/@rule` 选择器 + 任务规划清单 UI + 改完自动查 `diagnostics-store` 并喂回给 Agent 修复（配置最大自愈轮次熔断）。
  - **验收**：让 Builder 给示例项目新增一个带类型约束的组件/函数，即使 AI 第一遍写错类型，也能自动捕获 TS 报错并在下一轮自行修到 0 报错。
- **Slice 3.3：Inline Edit（`Ctrl+K` 原地内联编辑）**
  - **范围**：`features/editor/inline-edit.ts`（Monaco `addContentWidget` 浮层 + 选区上下文采集 + 原地红绿高亮/Diff 预览 + `Tab` 接受/`Esc` 取消）。
  - **验收**：在编辑器选中一段函数按 `Ctrl+K` 输入“加上边界校验和注释”，原地出预览，按 `Tab` 应用。
- **Slice 3.4：MCP 集成与可视化管理**
  - **范围**：`inline-extensions/mcp-policy.ts`（复用 `createMcpExtension()` + `pi.on("tool_call")` 门禁）+ Settings 中 MCP Servers 配置页（读写 `mcp.json`、展示状态与可用工具）。
  - **验收**：在设置界面配好 1 个真实 MCP Server（如本地文件系统/SQLite/Playwright/GitHub），Agent 在对话中成功调用 MCP 工具并在写操作前弹出审批。
- **Slice 3.5：Live Preview 实时预览联动（SOLO 亮点，时间紧可排在 4.3 之后）**
  - **范围**：中栏嵌入 `WebContentsView`（独立 Partition + `sandbox: true`）展示本地 Dev Server 页面，捕获运行期 Console/PageError 并提供“一键发送给 Agent 修复”。
  - **验收**：在 IDE 内跑起一个前端 Demo，故意制造一个页面渲染报错，能自动捕获堆栈并交给 Agent 修好刷新预览。

---

### Phase 4：AI 全栈升华与求职交付（目标：量化数据 + 可安装成品 + 面试讲稿）

- **Slice 4.1：WASM SQLite Trace 存储与 Insights 看板**
  - **范围**：`telemetry.ts`（基于 `sql.js` / `@sqlite.org/sqlite-wasm` 记录脱敏 Trace）+ `features/insights/` 可视化面板（耗时瀑布、Token 消耗、工具成功率、接受率）。
  - **验收**：执行几轮任务后，Insights Tab 准确展示各轮耗时与 Token 统计图表，且数据库内不含明文 Key。
- **Slice 4.2：Pi 树形历史分支 UI**
  - **范围**：对接 `SessionManager` 树节点与 `AgentSessionRuntime.fork()`/`switchSession()`，在 UI 展示分支历史并支持从任意节点分叉重试。
  - **验收**：同一会话在某一步分叉出两条不同实现路径，可随时切回原分支查看。
- **Slice 4.3：脱离桌面端的离线 Eval Benchmark**
  - **范围**：`evals/tasks/`（准备 5~10 个真实小型 Repo 的 Bug 修复 / 单测补全任务）+ `evals/run-eval.ts`（跑对比实验：基线工具 vs AST 上下文 + LSP 自愈闭环），生成量化结果到 `docs/EVAL_BENCHMARK.md`。
  - **验收**：终端一键跑完评测集，产出真实的 Pass@1、平均轮次、平均 Token 对比表。
- **Slice 4.4：应用打包与求职包装交付**
  - **范围**：配置 `electron-builder` 打包 Windows `.exe`（验证生产包 Monaco Worker 与原生依赖）；完善 `README.md`、架构图、GIF 演示；沉淀一份《核心链路面试复盘》。
  - **验收**：双击打包后的安装版/免安装版独立 `.exe` 能正常打开工作区、跑通一次完整 AI 改代码与报错自愈流程。

---

## 4. Git 提交、排错止损与跨对话交接规范

### 4.1 Git 高频提交规范
每验收完一个 Slice，立刻提交一次：
```bash
git add -A
git commit -m "feat(slice-1.2): add monaco multi-tab editor and dirty state"
```
**严禁把 3 个切片攒在一起不提交**——你的 `git commit` 就是 Vibe Coding 的游戏存档点。

### 4.2 3 轮止损法则（拯救时间的核心习惯）
当出现编译错误、打包异常或逻辑死循环时：
- **第 1 轮**：把完整终端报错堆栈原文贴给 AI，让它定位根因再改。
- **第 2 轮**：如果没修好，要求 AI **禁止继续猜着改代码**，先加日志/最小复现脚本排查假设。
- **第 3 轮**：如果还在拆东墙补西墙，说明当前实现思路或上下文已经污染，**立即执行**：
  ```bash
  git reset --hard HEAD
  ```
  回到上一个干净的 Slice 提交，缩小本次改动范围后重新开始。

### 4.3 开启新对话窗口的冷启动交接
不要指望 AI 记住几天前几十轮聊天里的零碎细节。每次新开会话，只需让它先读：
1. `docs/HANDOFF.md`（当前真实进度、已提交基线、已踩坑汇总与下一切片起步指引）
2. `docs/ARCHITECTURE.md`（总体架构、模块边界与防坑约束）
3. `docs/WORKFLOW.md`（确认当前要执行的单个 Slice 范围）
4. `packages/protocol/src/`（当前真实 TypeBox 契约）

---

## 5. 求职沉淀机制（边开发边攒面试素材）

建议在每完成一个 Phase 后，花 15 分钟在文档或笔记里回答下面 **3 个问题**（最终直接放进简历和面试自我介绍）：
1. **我这阶段解决了什么真实工程问题？**（例如：*Windows 下 Electron 主进程与 `typescript-language-server` 的路径 URI 兼容和增量防抖同步*）
2. **我做了什么技术取舍，为什么不选另一个方案？**（例如：*Trace 用 WASM SQLite 避免打包 ABI 冲突；MCP 复用 Pi 原生扩展并在外层加 `tool_call` 审批门禁*）
3. **有没有量化变化或前后对比？**（例如：*接入 `lsp-manager` 诊断自愈后，在 8 个评测任务上 Pass@1 从 X% 提升到 Y%*）
