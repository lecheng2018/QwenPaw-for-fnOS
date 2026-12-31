# dsh Web 风格对话前端（可选）

[`dsh-web/`](../dsh-web) 是仓库附带的另一套 QwenPaw 对话前端（React 18 + Vite 6 + TypeScript，约 0.83 MB 源码，构建后 `dist/` 约 1.4 MB），以 dsh web 的视觉与信息架构重写，通过 QwenPaw 官方外挂机制 `QWENPAW_CONSOLE_STATIC_DIR` 替换 Console，不修改 QwenPaw 后端。

本改动**新增 `dsh-web/` 源码、测试与说明文档**：未修改 `supervisor/`、`patches/`、`build.sh`、`manifest` 与管理台 `web/`，不影响当前发布链路。CI 新增独立的 `dsh-web` job（`npm ci` / `npm test` / `npm run build`），并把该 job 加入 `candidate` 的前置依赖。功能清单、构建与运行方式见 [dsh-web/README.md](../dsh-web/README.md)。

## 与现有部署链路的关系

| 项 | 现状 |
| --- | --- |
| 目标内核 | QwenPaw `2.3.1.post1`（API / SSE 契约与 `patches/qwenpaw-2.3.1.post1-base-path` 一致） |
| 宿主方式 A | 启动内核时设置 `QWENPAW_CONSOLE_STATIC_DIR=<dsh-web/dist 绝对路径>`；静态资源整体由本前端提供，`/api` 仍由内核提供 |
| 宿主方式 B | `dsh-web/serve.mjs` 独立静态目录 + `/api` 反代（HTTP + SSE），默认仅监听 `127.0.0.1`；不经 fnOS 统一网关，不支持 WebSocket |
| 子路径 | 前端 `index.html` 保留 QwenPaw 的三个 base-path 占位 token（`<base href="/" />`、`<meta name="qwenpaw-base-path" content="" />`、`window.__qpBase = "";`），由内核 `ConsoleIndexResponse` 按 `QWENPAW_BASE_PATH` 改写；资源引用为 Vite 相对路径 `./assets/...` |
| 未验证 | 未在 fnOS Gateway + 真机入口下实测（本次未改动网关/内核启动参数）；本地以 QwenPaw `2.3.1.post1` 根路径验证页面、API、SSE |
| 自动化保障 | `dsh-web/test/` 21 个回归用例 / 11 个测试文件（鉴权首登、文件切换竞态、会话切换清理、缓存分叉目标、Loop 模式发送前缀与自定义 Loop 选择、上下文用量弹层、QQ 会话身份重连/发送、刷新后已用计时锚定、中文标签映射、思考折叠与搜索工具摘要、流式 reasoning 先于消息类型到达的归类、纯附件发送与创建失败保留附件、消息时间/复制与上下键历史）；CI `dsh-web` job 执行依赖安装、单元测试、类型检查与构建 |

## 若后续要接入随包（建议拆分实施）

1. **构建与打包**：`build.sh` 增加构建/白名单步骤：`npm ci --prefix dsh-web && npm run build --prefix dsh-web`，将 `dsh-web/dist` 以只读文件写入包内（如 `app/www/dsh-web/`），必要时生成预压缩兄弟文件；`audit-fpk.sh` 增加对应校验。发布包中不含 `dsh-web/node_modules`。
2. **内核启动**：`supervisor` 启动 QwenPaw 时按配置追加 `QWENPAW_CONSOLE_STATIC_DIR=<安装目录>/app/www/dsh-web`。注意与现有 `QWENPAW_BASE_PATH` 机制兼容：该 env 直接替换 Console 静态目录，base-path 改写仍由内核完成；切换后需重启内核。
3. **管理台开关**：在 `web/`（Vue 管理台）增加「对话前端：官方 Console / dsh Web」选项及持久化配置；修改走既有配置事务与并发互斥，保存后按现有重启流程生效。
4. **回归**：`scripts/test-console-static.py` 已覆盖官方 Console 的 base-path 改写；接入后补充对 `dsh-web/dist/index.html` 三个占位 token 的改写断言，以及 gateway/浏览器冒烟（发送一条消息、SSE 流式响应、静态资源与深链）。
5. **回退**：配置回到官方 Console 或移除 env 后重启内核即可；不涉及上游数据格式变更。

在以上接线完成前，`dsh-web` 仅作为可选前端源码与参考实现；直接运行方式见 [dsh-web/README.md](../dsh-web/README.md)。
