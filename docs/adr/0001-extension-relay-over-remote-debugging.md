# ADR-0001 — 扩展中继（WS relay × chrome.debugger）作为唯一操控通道

日期：2026-08-26
状态：已接受
关联：memorial 004（决策 D1 / D8 / D9，调查工单 001）；annot-jx memorial 003 ADR-001（被本决策部分推翻的前任路线）

## 背景

jx-baa 定位为「人机共驾浏览器工作台」（memorial 004-D2/D4），要求 agent 在用户日常真实 Chrome 中执行操作。前任方案（annot-jx-mcp 0.4.0）走 Chrome 144+ 审批模式 CDP attach（003-D3），存在结构性天花板：

- 每次连接需人工弹窗批准 + 自动化横幅，且仅默认 context；
- 无 `page.route`/网络拦截、无 page 级 tracing；
- 依赖 Chrome ≥144 的 `chrome://inspect/#remote-debugging` 审批开关；
- Chrome 136 起默认 profile 的 `--remote-debugging-port` 已被封死——官方在系统性收紧端口路线。

用户决策（004-D1）：新项目以自研 MV3 扩展为 v1 唯一操控通道，不做 CDP attach 回退。

## 决策

1. **链路拓扑 = 进程内 WS relay**（D8）：stdio MCP server 进程内起仅绑 `127.0.0.1` 的 WebSocket 服务；扩展 service worker 主动外连保持长连；首连凭一次性配对码换长期 token。
2. **操控内核 = chrome.debugger 主干 + content script 辅读**（D9）：长驻 debugger 会话；重活走 CDP 受限白名单域（`Input.*` 可信输入、`Fetch`/`Network` 网络观察、`Page.captureScreenshot{captureBeyondViewport}` 全页截图、`Accessibility`/`DOMSnapshot` aria 树）；content script 负责低延迟语义定位、auto-wait 就绪判定与页面高亮，并在 DevTools 打开期或不可附目标上降级为只读通道。

## 否决的替代方案

| 替代方案 | 否决理由 |
| --- | --- |
| CDP 审批模式 attach（前任 003-D3 路线） | 每连弹窗 + 能力天花板（无网络拦截/多 context）；Chrome 136+ 端口封锁趋势下属被官方收窄的通道 |
| Native Messaging | 需编译/注册 manifest 与多平台启动器，安装摩擦大 |
| 纯 content script | 合成事件 isTrusted=false 易被风控拦截；看不到网络层；全页截图只能滚动拼接——四大核心能力残废 |
| HTTP 轮询/SSE | 延迟抖动、页面侧反向推送别扭 |

## 影响

- **调试横幅不可避免且不可隐藏**（唯一开关 `--silent-debugger-extension-api` 不在允许范围）：产品上将其重新定位为"透明横幅"；工程上采用长驻会话策略避免频繁 attach/detach 反复触发横幅（detach 后横幅残留至手动关闭）。
- **DevTools 单客户端互斥**：必须实现 `onDetach` 自动重连 + DevTools 打开期自动降级纯 content-script 只读模式。
- **MV3 SW 生命周期纪律**：WS 心跳 <30s 保活（Chrome 116+）、活动 debugger 会话自身保活（118+）；状态全部持久化（chrome.storage/IndexedDB）、事件监听顶层同步注册、所有 debugger 调用带重试与会话重建。
- 先例背书：Claude in Chrome 生产使用 `debugger` 权限；@playwright/mcp `--extension` 扩展桥为最接近的官方形态。

## 参考

- chrome.debugger API 与受限域白名单：<https://developer.chrome.com/docs/extensions/reference/api/debugger>
- MV3 SW lifecycle（Chrome 116 WS 保活 / 118 debugger 保活）：<https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle#timeouts>
- Chrome 136 封锁 remote-debugging-port：<https://developer.chrome.com/blog/remote-debugging-port>
- @playwright/mcp extension 模式：<https://playwright.dev/mcp/configuration/browser-extension>
- Claude in Chrome（debugger 权限生产先例）：<https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome>
- 调查工单全文：`../annot-jx/docs/memorial/004-chrome-extension-mcp-browser-ops/sub-task/001-extension-kernel-feasibility.md`
