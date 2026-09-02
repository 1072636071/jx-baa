# CONTEXT.md — jx-baa 统一语言

> 本文件是仓库的唯一领域上下文。术语一经定义，issue 标题、代码命名、文档输出都应使用这里的词，不要漂移到同义词。
> 决策背景见 `docs/adr/`；完整 grill 记录见 `../annot-jx/docs/memorial/004-chrome-extension-mcp-browser-ops/context.md`。

## 核心概念

| 术语 | 英文 | 定义 |
|---|---|---|
| 共驾会话 | co-driving session | 人与 agent 同时面向同一真实 Chrome 的有界交互过程：agent 经扩展执行操作，人观察并可随时接管。系统的一等实体，落盘为事件流 + 资产。 |
| 桥接扩展 | bridge extension | 用户装在日常 Chrome 里的薄 MV3 扩展：service worker 维持与本地 server 的长连，页面内执行由内核完成。它是唯一的操控通道（ADR-0001）。 |
| 本地服务器 | local-server | 与用户同机的 Node 进程：WS relay + MCP stdio 入口 + 会话存储 +（后续）工作台静态托管，四职一进程。 |
| 中继 | relay | local-server 内仅绑 `127.0.0.1` 的 WebSocket 服务。扩展主动外连；MCP 工具调用与页面侧事件共用这条总线。 |
| 配对码 | pairing code | 首次握手的一次性凭据：server 启动时打印，用户在扩展侧输入换取长期 token。 |
| 接入令牌 | token | 配对成功后签发的随机长期凭据，分存于扩展 storage 与 server 配置文件；校验 WS Origin 必须为本扩展。 |
| 内核 | kernel | 扩展内的执行层：chrome.debugger 主干（CDP 白名单域干重活）+ content script 辅读（语义定位/auto-wait/高亮）。DevTools 打开期降级为纯 content-script 只读。 |
| 透明横幅 | transparency banner | chrome.debugger 附着时的原生 per-tab 提示条。产品上视作特性而非缺陷：人始终知道 agent 正在看哪个标签页。附着态提供「人工接管」与「✕ 永久退出」两个动作。 |
| 人工接管 | manual takeover / paused | 用户经横幅临时接管页面：内核完全 detach（DevTools 可用、无自动重连），agent 侧收到 `WAITING_FOR_HUMAN` 并停手。软状态，可经「恢复共驾」恢复。 |
| 恢复共驾 | resume | 用户在横幅上点击「恢复共驾」后，内核清除 paused 标志并重新 attach，agent 继续操作。仅手动触发，agent 不自动抢回控制权。 |
| 永久退出 | permanent opt-out | 用户点横幅 ✕：该标签页永久退出共驾（`USER_DETACHED`，跨导航持久），需刷新页面或经 popup 重连才能恢复。优先级高于人工接管。 |
| 急停开关 | kill switch | 扩展 popup 上"暂停 / 断开 agent"的物理开关。人机仲裁的最后防线。 |
| 工作台 | workbench | 人用的本地 Web UI：共驾会话时间线、截图墙、标注画布（M2 起挂 annot-jx 引擎）。 |
| 会话日志 | event log | 共驾会话的有序 JSONL 事件流（操作/截图/快照/网络条目），与会话资产同目录。 |
| 资产 | asset | 会话产出的二进制工件：PNG 截图、editable SVG 标注产物（携 `data-annot-version` 与 XMP sidecar，格式继承 annot-jx 标准）。 |

## 明确避免的说法

- **"远程调试"** —— 指 `--remote-debugging-port` / `chrome://inspect` 审批 attach 那条被否决的路线（ADR-0001），不要用它描述本项目的扩展中继。
- **"无头浏览器"** —— jx-baa 产品不含无头路径；无头属于 annot-jx-mcp 的职责。（例外：仓库自动化测试可用 Chromium headless 加载扩展做验证，这只是测试载具，不构成产品能力。）
- **"自动化脚本"** —— 本项目的操控主体是 MCP 工具调用下的 agent，不是录制回放脚本。

## 决策速查

| # | 一句话 |
|---|---|
| D1/D8/D9 | 扩展为唯一操控通道；进程内 WS relay；chrome.debugger 主干 + content script 辅读（→ ADR-0001） |
| D6/D17 | 引擎层整体继承自 annot-jx；发布集缺口以 packaging-only 发布补齐（→ ADR-0002） |
| D10–D13 | v1 八个 `browser_*` 工具；配对码+token 安全模型；last-input-wins + 急停；会话=JSONL 事件流+资产 |
