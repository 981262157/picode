# Pi-Code 跨对话开发交接文档（Handoff Guide）

> **更新时间**：2026-12-02  
> **Git 基线**：`main` 分支（当前代码最新切片提交：`e07b8de feat(slice-2.2): wire diagnostics into Monaco markers and Problems panel`；工作区仅新增/更新文档后将一并提交）  
> **推荐下一个任务**：**Phase 2 / Slice 2.3：标准 LSP 实时交互（`typescript-language-server --stdio`）**

---

## 1. 当前项目进度总览

### 1.1 已完成并验收提交的里程碑

| 阶段 / 切片 | 核心交付内容 | 对应 Commit | 状态 |
| :--- | :--- | :--- | :--- |
| **Phase 0（0.1–0.4）** | Monorepo 骨架、Pi SDK `1.7.0` 实测、`@picode/protocol` TypeBox 契约、Electron 45 + Monaco + `node-pty` / `sql.js` 探测窗口 | `12365bf`..`1ff7274` | 已完成 |
| **Slice 1.1** | `WorkspaceFsService`（沙箱路径校验 + Chokidar 监听）与左侧懒加载 `FileTree` | `8e9146d` | 已完成 |
| **Slice 1.2** | 多 Tab Monaco 编辑器、独立 Model 与 ViewState 保留、脏状态、`Ctrl+S` 落盘 | `7d2e420` | 已完成 |
| **Slice 1.3** | `PtyManager`（Windows ConPTY）+ 底部 `xterm.js` 真终端 + Problems 面板骨架 | `7141b91` | 已完成 |
| **Slice 1.4 + UI 修正** | `SettingsCenterService`（`ModelRuntime` + 异步 `safeStorage`）、Onboarding 弹窗、VS Code Dark/Light 主题、统一 `titleBarOverlay` 无框标题栏、默认英文 + 可切 `zh-CN` | `5b54ca3`, `ef76512`, `30d4354` | 已完成 |
| **Electron 性能优化** | 主进程并发初始化、主题首屏预读、ConPTY 8ms/32KB 批处理 IPC、`DesktopRuntimeBridge` 懒加载、`React.lazy` + `manualChunks` 代码分割 | `a403a66` | 已完成 |
| **Slice 1.5** | `@picode/agent-runtime`（`PiSessionHost`、`steering-adapter.ts`、`tool-guard.ts`）+ 右侧流式 Chat 面板、工具卡片、打断/Steer/Follow-up | `489aefd` | 已完成 |
| **Slice 1.6** | 对话多模态图片（上传 / `Ctrl+V` 粘贴 / 拖拽）与外部 UTF-8 文本附件、`supportsImageInput` 拦截 | `ffd22bc` | 已完成 |
| **Slice 2.1** | `@picode/lsp-manager`（纯 Node `cli-checker.ts` 解析 `tsc`/`eslint`、`DiagnosticsStore` 聚合、真 TS 夹具项目 Vitest 测试） | `d027b7f` | 已完成 |
| **Slice 2.2** | `DesktopDiagnosticsService`（保存/监听触发与自写去重）、Monaco `setModelMarkers` 红黄波浪线、Problems 列表筛选与点击跳转定位、StatusBar 实时计数、Electron 端到端冒烟闭环 | `e07b8de` | 已完成 |

### 1.2 当前验证基线（已实测全绿）
在工作区根目录 `d:\vscode\picode` 已实测通过：
- `npm run lint`（Biome `check .`，91 个文件 0 错误）
- `npm run build:desktop`（构建 `protocol -> lsp-manager -> agent-runtime -> desktop`）
- `npm run typecheck`（4 个工作区 `tsc --noEmit` 全部通过）
- `npm run test`（Vitest **14 个测试文件、39 项测试** 全部通过）
- `npm run smoke --workspace=@picode/desktop`（真实启动 Electron 检查全工作台 + 终端 + 设置 + AI 流式对话附件 + 写错类型触发 `tsc` 标红 + 点击 Problems 跳至 `Ln 1, Col 14` + 修复清零，退出码 `0`，`consoleErrors: []`）

---

## 2. 已踩过的关键坑与硬性约束（新对话必读）

> 详细原理已同步沉淀进 [ARCHITECTURE.md](./ARCHITECTURE.md) 第 8 节，以下是最容易在新会话触发报错的高频点：

1. **PowerShell 5.1 命令语法**
   - 本机默认 Shell 为 Windows PowerShell 5.1，**不支持 `&&` 链接命令**。串联检查必须写：
     ```powershell
     npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test
     ```
2. **TypeScript 6.0.3 与 Monorepo 构建顺序**
   - 根仓库使用 `typescript@6.0.3` + `strict` + `noUncheckedIndexedAccess` + `verbatimModuleSyntax`。
   - TS 6.0 **不再隐式加载 `@types/node`**；纯 Node 包或 Electron Main/Preload tsconfig 必须显式配置 `"types": ["node"]`。
   - `electron.vite.config.ts` 中主进程打包 `out/main/index.mjs` 会保持 `@picode/lsp-manager` 和 `@picode/agent-runtime` 为外部依赖（读取各自的 `dist/index.js` / `dist/index.d.ts`）。**凡是修改了 `packages/*` 后，必须先运行 `npm run build:packages`**，再去跑 `apps/desktop` 的 `typecheck` / `build` / `smoke`。
   - 新建工作区包或新增跨包依赖后，务必运行一次 `npm install --prefer-offline --no-audit` 刷新 `node_modules/@picode/*` 软链。
3. **Electron 主进程调用 Node CLI 工具 / Language Server**
   - 在 Electron Main 中 `process.execPath` 指向的是 `electron.exe`，且 Node 22+ 在 Windows 直接 `spawn("xxx.cmd")`（无 `shell: true`）会报 `EINVAL`。
   - 务必复用或参照 `packages/lsp-manager/src/cli-checker.ts` 的 `resolveToolExecutable` 思路：**优先查找 `node_modules/.../bin/*.js` 入口脚本，并配合 `env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }` 用 `process.execPath` 直接启动**。
   - **Slice 2.3 提醒**：目前根 `package.json` 尚未安装 `typescript-language-server`，启动 Slice 2.3 前需确认依赖安装策略，并在 `extraSearchRoots` 中兼容 `app.getAppPath()` 与 `process.resourcesPath`。
4. **Monaco 内置 TS Worker 与自研 Diagnostics 的边界**
   - `apps/desktop/src/renderer/src/monaco-setup.ts` 目前故意开启了 `noSemanticValidation: true`（保留语法校验），避免未接通真实 LSP 前单文件 Worker 因缺 `tsconfig`/`node_modules` 乱报导入红线，干扰 `cli-checker` 的精确标红。
   - `monaco.editor.setModelMarkers` 更新数据是同步的，但 `.monaco-editor .squiggly-error` DOM 装饰是在下一帧（RAF）绘制的。
   - 接入 Slice 2.3 实时 LSP 后，注意区分 `DiagnosticSource`（`"lsp"` 实时编辑单文件 vs `"tsc"` 全项目保存校验），避免同一行报错双倍显示。
5. **契约与全量 Mock 联动检查**
   - `packages/protocol` 统一使用 **TypeBox**（`typebox@1.3.27`），严禁引入 `zod`。
   - 每当扩展 `PicodeBridge` 接口（[ipc.ts](../packages/protocol/src/ipc.ts)）时，记得同步检查 `apps/desktop/src/renderer/src/stores/workspace-store.test.ts` 中完整实现了 `PicodeBridge` 的 Mock 对象，否则 `npm run typecheck` 会立即拦截报错。
6. **Electron 异步 API 与 Windows 路径规范**
   - `safeStorage` 已使用 `Electron 45` 异步方法（`isAsyncEncryptionAvailable` / `encryptStringAsync` / `decryptStringAsync`）。
   - 所有跨进程路径统一用 `@picode/protocol` 中的 `normalizePathSlashes`、`isSameNormalizedPath` 与 `pathToFileUri`（LSP 协议对 Windows 盘符 URI `file:///d:/...` 和大小写非常敏感）。
   - 界面默认语言为 **English**，主题默认 **Dark Modern**，禁止私自恢复早期深蓝风格或中英混杂硬编码。

---

## 3. 核心代码地图（供快速定位，无需全仓库扫描）

- **契约层 `packages/protocol/src/`**
  - `ipc.ts`：`IPC_CHANNELS` 与 `PicodeBridge`
  - `lsp.ts`：`DiagnosticItemSchema`、`DiagnosticsSnapshotSchema`、`RunProjectCheckRequestSchema`
  - `path-utils.ts`：`normalizePathSlashes`、`pathToFileUri`、`isSameNormalizedPath`
  - `agent.ts` / `events.ts` / `settings.ts` / `workspace.ts` / `terminal.ts`
- **语言诊断层 `packages/lsp-manager/src/`**
  - `cli-checker.ts`：`parseTscOutput`、`parseEslintJsonOutput`、`resolveToolExecutable`、`runCliChecks`
  - `diagnostics-store.ts`：`DiagnosticsStore`（`replaceSourceDiagnostics`、`setFileDiagnostics`、`runProjectChecks`、`queryFile`、`formatForAgent`）
- **AI 运行时层 `packages/agent-runtime/src/`**
  - `session-host.ts`：`PiSessionHost`
  - `settings-service.ts`：`SettingsCenterService`
  - `steering-adapter.ts`：`dispatchSessionInput`、`abortSessionRun`
  - `inline-extensions/tool-guard.ts`：基础工具路径/命令拦截（Slice 2.4 将扩展为完整 `safety-guard`）
- **桌面端主进程 & Preload `apps/desktop/src/`**
  - `main/index.ts`：窗口创建、`TitleBarOverlay`、生命周期管理与 **内建真实 Electron E2E Smoke (`--smoke-exit`)**
  - `main/ipc-handlers.ts`：所有 IPC Handler 注册与 TypeBox 入参解析
  - `main/diagnostics-service.ts`：`DesktopDiagnosticsService`（协调 `DiagnosticsStore`、自写防重与文件监听）
  - `main/fs-service.ts` / `main/pty-manager.ts` / `main/credentials-store.ts` / `main/runtime-bridge.ts`
  - `preload/index.ts`：`contextBridge` 暴露 `window.picodeBridge`
- **桌面端渲染层 `apps/desktop/src/renderer/src/`**
  - `App.tsx` / `monaco-setup.ts` / `i18n/en.ts` / `i18n/zh-cn.ts`
  - `stores/`：`workspace-store.ts`（含 `revealLocation`/`pendingReveal`）、`diagnostics-store.ts`、`chat-store.ts`、`settings-store.ts`
  - `features/editor/`：`CodeEditorPane.tsx`、`diagnostics-markers.ts`、`EditorTabs.tsx`
  - `features/terminal/`：`TerminalView.tsx`、`ProblemsView.tsx`
  - `features/workbench/`：`TitleBar.tsx`、`BottomPanel.tsx`、`StatusBar.tsx`
  - `features/ai-panel/`：`AiChatPanel.tsx`、`MarkdownView.tsx`、`ToolCallCard.tsx`、`attachment-utils.ts`

---

## 4. 下一对话框冷启动开场指令模板（建议直接复制使用）

```markdown
请先阅读以下文档与契约文件恢复上下文，不要全仓漫无目的扫描：
1. `docs/HANDOFF.md`
2. `docs/ARCHITECTURE.md`
3. `docs/WORKFLOW.md`（重点看 Phase 2 / Slice 2.3）
4. `packages/protocol/src/lsp.ts` 与 `packages/protocol/src/ipc.ts`

本轮任务：**严格只完成 Phase 2 / Slice 2.3（标准 LSP 实时交互：`typescript-language-server --stdio`）**，不要提前实现 Slice 2.4 或 Phase 3。

要求：
1. 先给出简短修改计划与涉及文件，确认 `typescript-language-server` 安装与 `ELECTRON_RUN_AS_NODE=1` 启动方案；
2. 遵循模块边界（`@picode/lsp-manager` 保持纯 Node.js）与 Windows `file:///d:/...` URI 规范；
3. 处理好 `"lsp"` 实时 `publishDiagnostics` 与 `"tsc"` 项目级检查的同步去重；
4. 实现跨文件 `definition` 跳转、悬停 `hover` 与自动补全 `completion` 在 Monaco 中的注册与点击跳转；
5. 补全 Vitest 单测（以及 Electron Smoke 校验），跑通 `npm run lint`、`npm run build:desktop`、`npm run typecheck`、`npm run test`、`npm run smoke --workspace=@picode/desktop` 后单切片提交。
```
