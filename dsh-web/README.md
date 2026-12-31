# dsh-web-qwenpaw（可选对话前端）

以 [dsh（DeepSeek Harness）web](https://github.com/deepseek-ai/deepseek-harness) 的视觉与信息架构重写的 QwenPaw 前端：通过 QwenPaw 官方外挂机制 `QWENPAW_CONSOLE_STATIC_DIR` 整站替换 Console，**不修改 QwenPaw 后端**；数据面全部走 QwenPaw 的 REST + SSE 接口，没有 mock 数据。

> 本目录是仓库中的**可选前端源码**，尚未接入 `supervisor` / `build.sh` / 管理台切换开关；接入建议见 [docs/dsh-web-frontend.md](../../docs/dsh-web-frontend.md)。目标内核版本：QwenPaw `2.3.1.post1`（`2.3.1` / `2.3.0.post1` 的 API 基本一致，未逐一验证）。

## 主要特性

- **对话**：SSE 真流式输出（含运行中会话的断线重连：按会话自身的 `user_id/channel` 附加 `materialized_replay` 回放当前步骤）（逐帧增量渲染思考/回答，~20 次/秒刷新）、思考强度与模型统一选择器（会话级持久化）、审批模式（严格 / 智能 / 决策模型 / 自动 / 关闭，ccweb 风格图标菜单）、**Loop 模式选择**（`/api/loops` 内置 默认/任务/目标 + 自定义与插件模式，选择后发送自动附加对应斜杠命令，运行中展示当前 Loop 与状态）、停止生成、断线续接（running 自动 `reconnect`）、附件上传（支持粘贴截图/文件到输入框、拖拽上传与图片缩略图）、斜杠命令补全、待审批卡片（允许 / 拒绝）。
- **阅读体验**：Markdown（marked + DOMPurify）+ highlight.js 代码高亮与「复制代码」、ccweb 风格代码栏；一轮回复结束后，思考过程 / 中间过程说明 / 工具调用合并为一条「已完成，用时 X 分 Y 秒」折叠行，只保留最终回答；`⟦标题｜要点⟧` 摘要自动解析为「本轮摘要」折叠卡片；超长会话按游标分页「加载更早消息」，滚动锚定不跳动。
- **布局**：三栏（侧边栏 / 会话 / 右侧可停靠面板 Files · 概览 · 用量 · 队列 · 轨迹）；侧边栏按「未分组 / 自定义分组 / 定时任务对话 / 与子智能体的对话」分组，已归档折叠收纳；顶部品牌 + 新会话 + 固定入口（插件 / 插件市场 / 自动化任务 / 技能 / 更多）；首页居中品牌 + 输入卡；桌面/移动端自适应（≤860px 侧栏抽屉、右侧面板滑出、无横向溢出、16px 控件避免 iOS 聚焦缩放）。
- **刷新恢复现场**：当前会话写入地址栏 `#/chat/<id>` 与 `localStorage`，刷新后恢复会话与当前页面（`#/models` 等），切换工作区时清空会话选择。
- **管理页面**：文件（树/预览/编辑/上传/项目目录）、终端（xterm.js）、Git 与检查点、定时任务（人类可读调度/下次运行/历史）、技能与技能池、插件与插件市场、MCP、模型（启用/未启用折叠、模型池、本地模型、自定义提供商/测试/发现/OAuth）、智能体（编辑/排序/实时状态/记忆图谱/标签）、渠道（schema 表单、扫码登录、冲突检查、主动发消息）、访问控制（待审批 / 白名单 / 黑名单 / 备注与用户名）、运行模式（顾问 / 编码 / 自定义 Loop 新建编辑复制删除与 Gate 目录）、记忆（运行状态、存储占用、按范围重建索引、撤销嵌入重建、Markdown 编辑）、ACP、环境变量、备份（SSE 进度）、社区、PawApp、导入（Codex/Qoder）、用量统计（Token 用量 + 智能体运行统计）、运行与安全（系统偏好、工具配置与异步开关、安全配置）、Hub 控制台、账号与安全等。
- **外观**：对齐 ccweb 的暖白/陶土色系与圆角排版（`#fff / #f7f7f8 / #d97757`），深色主题随系统或手动切换并持久化。
- **上下文用量弹层**：输入框右下角显示 `累计 tokens · ◔ 上下文百分比`（可点击），点击弹出 ccweb 风格面板：上下文占用进度条、已用/上限、合计/输入/输出/缓存读写/缓存命中率（Data 来自 `/console/chat` turn_usage 与历史 context_state），以及「压缩」（发送 `/compact`）/「新对话」入口。

## 构建

要求 Node.js ≥ 20。

```bash
cd dsh-web
npm ci
npm test             # vitest（jsdom + React Testing Library）
npm run build        # tsc --noEmit && vite build → dist/
```

开发模式（Vite dev server，`/api` 代理到运行中的 QwenPaw）：

```bash
QWENPAW_DEV_TARGET=http://127.0.0.1:8088 npm run dev
```

## 使用方式

### 1. 由 QwenPaw 内核直接托管（推荐，自动兼容 `QWENPAW_BASE_PATH`）

```bash
QWENPAW_CONSOLE_STATIC_DIR="$(pwd)/dist" qwenpaw app --host 127.0.0.1 --port 8088
```

- 控制台静态目录整体替换为 `dist/`，API 仍由 QwenPaw 提供。
- `index.html` 保留 QwenPaw 子路径改写所需的三个占位 token：
  `<base href="/" />`、`<meta name="qwenpaw-base-path" content="" />`、`window.__qpBase = "";`。
  QwenPaw `2.3.1.post1` 的 `ConsoleIndexResponse` 会把它们改写成部署前缀，因此可直接挂载在 fnOS Gateway 的 `/app/qwenpaw/web/` 下（资源引用为相对路径 `./assets/...`）。
- 如果通过 `qwenpaw app` 启动时内核自带的 Console 目录优先，请确认 `QWENPAW_CONSOLE_STATIC_DIR` 指向本目录的 `dist` 绝对路径。

### 2. 独立反代（`serve.mjs` 示例）

`serve.mjs` 只负责「静态目录 + `/api` 反向代理（SSE 透传）」，不是管理服务，不走 fnOS 统一网关，不支持 WebSocket：

```bash
npm run build
node serve.mjs
# 默认 http://127.0.0.1:18877 → QwenPaw http://127.0.0.1:8088（根路径）
```

fnOS 风格子路径（QwenPaw 内核回环端口以控制台实际值为准）：

```bash
QWENPAW_UPSTREAM=http://127.0.0.1:18080 \
QWENPAW_UPSTREAM_BASE=/app/qwenpaw/web \
DSH_WEB_ASSUME_NO_AUTH=1 \
node serve.mjs
```

- 默认仅监听 `127.0.0.1`；`HOST=0.0.0.0` 会暴露到局域网，请自行评估。
- 代理通过回环访问 QwenPaw，而回环属于 QwenPaw 的免鉴权白名单；`DSH_WEB_ASSUME_NO_AUTH=1` 只是让 SPA 跳过登录门（`/api/auth/status` 返回 `enabled:false`）。**公网/多用户场景不要这样做**，改用 QwenPaw 自身鉴权入口或由上游改写其状态。
- 可用环境变量：`PORT`、`HOST`、`DSH_WEB_DIST`、`QWENPAW_UPSTREAM`、`QWENPAW_UPSTREAM_BASE`、`DSH_WEB_ASSUME_NO_AUTH`。

## 测试

`npm test` 使用 Vitest（jsdom + React Testing Library）运行 `test/` 下的回归：

- `app-auth.test.tsx`：开启鉴权且无本地令牌时显示登录页，而不是停在「正在连接…」；
- `files-panel.test.tsx`：快速切换文件时丢弃迟到的旧读取，保存使用当前文件的路径 / 内容 / ETag；
- `chat-history-switch.test.tsx`：切换会话后加载失败不保留上一会话消息；缓存命中时恢复该会话自己的 `lastTurnId`，分叉目标正确；
- `loop-picker.test.tsx`：选择 Loop 模式（如「任务」）后发送自动附加 `/mission` 前缀，发送后选择器复位为「默认」；
- `usage-popover.test.tsx`：点击上下文用量指示器弹出统计卡片（已用 / 合计 / 输入 / 输出 / 缓存命中 / 上下文管理）。
- `qq-chat-identity.test.tsx`：QQ 等非 console 会话用自身的 `user_id` / `channel` 重连与发送（`expected_chat_id` 校验通过，可加载运行中的步骤）。

CI（`.github/workflows/ci.yml` 的 `dsh-web` job）会执行 `npm ci`、`npm test`、`npm run build` 并校验构建产物里的 base-path 占位 token。

## 目录结构

```
dsh-web/
├── index.html           入口（保留 QwenPaw base-path 占位 token）
├── serve.mjs            可选独立静态/反代示例（HTTP + SSE）
├── public/hero-paw.svg  首页点阵爪印背景
├── src/
│   ├── api/             client.ts（请求/GET 缓存/SSE 解析）· qwenpaw.ts（API 封装）
│   ├── lib/             chatModel.ts（历史+SSE 折叠）· format.ts（Markdown）· highlight.ts · uuid.ts
│   ├── components/      Sidebar · ChatPage · RightDock · Pages · PagesMore · Icons · ErrorBoundary
│   └── styles/          app.css（ccweb 主题/布局/响应式）· dsh/（MIT 主题令牌，见 THIRD_PARTY_NOTICES.md）
└── THIRD_PARTY_NOTICES.md
```

## 边界与已知限制

- 队列重排：QwenPaw 后端只有暂停 / 恢复 / 移除 / 清空，没有重排接口。
- Hub 控制台部分只读细节依赖独立 `qwenpaw hub` 控制面；普通运行时实例会显示说明。
- 渠道平台专属的二次确认交互存在差异（公共流程已实现：二维码获取/轮询/凭据合并/确认自动保存）。
- 备份不支持按单个文件/目录选择恢复范围（备份接口本身不支持；检查点恢复支持 `files` 过滤）。
- 本目录未改动 fnOS `supervisor`、`patches/` 与管理台 `web/`，也尚未加入随包 FPK；如何随包分发/切换见 [docs/dsh-web-frontend.md](../../docs/dsh-web-frontend.md)。
- 视觉上复用 dsh 的 MIT 主题令牌与信息架构，但组件是按 QwenPaw API 重写的等价视图，不是 dsh 源码级 1:1 移植（dsh 客户端插件依赖 `ctx.remote` 协议与 `__DSH_BOOT__` 模块图）。

## 许可与致谢

- 本目录代码随仓库以 Apache-2.0 许可发布；
- 主题令牌与基础样式来自 [`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness)（MIT，Copyright (c) 2026 DeepSeek），详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)；
- 后端为 [`agentscope-ai/QwenPaw`](https://github.com/agentscope-ai/QwenPaw)（Apache-2.0），仅通过其公开 HTTP API 与静态托管机制接入；
- 运行时依赖：React（MIT）、marked（MIT）、DOMPurify（Apache-2.0 OR MPL-2.0）、highlight.js（BSD-3-Clause）、@xterm/xterm 与 @xterm/addon-fit（MIT）。
