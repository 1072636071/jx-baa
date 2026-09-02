# jx-baa — Browser Automation Assistant

jx-baa（**B**rowser **A**utomation **A**ssistant）是一个自动化操作浏览器的工具项目。

## 项目定位

- 自动化操作浏览器：导航、点击、填表、读取页面内容等

- 面向需要真实浏览器环境的自动化场景（登录态、动态渲染页面等）

- 人机共驾：AI agent 在用户日常真实 Chrome 里操作，人随时可见、可接管

- annot-jx 的全面继任者——规划与决策记录见 `annot-jx/docs/memorial/004-chrome-extension-mcp-browser-ops/`（决策 D1–D17）

## 架构

```
┌──────────┐  stdio(MCP)  ┌─────────────────────────────┐
│ AI agent │ ◄──────────► │ local-server                │
└──────────┘              │ ├─ MCP stdio 入口           │
┌──────────┐  HTTP/assets │ ├─ WS relay (127.0.0.1)    │◄─┐ 工具调用
│ workbench│ ◄──────────► │ ├─ 会话存储(文件)           │  │ / 事件
└──────────┘              │ └─ 静态托管(later)          │  │
                          └─────────────────────────────┘  ▼
                                    ┌───────────────────────────────┐
                                    │ extension（用户真实 Chrome）   │
                                    │ SW ⇄ chrome.debugger /        │
                                    │ content scripts（内核，M1）    │
                                    └───────────────────────────────┘
```

| 包                       | 职责                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| `packages/protocol`     | zod 消息 schema，各端共享                                                                              |
| `packages/local-server` | WS relay（配对码握手）、资产上传、会话文件日志、MCP stdio 八个 `browser_*` 工具                                         |
| `packages/extension`    | 薄 MV3 扩展：chrome.debugger 内核（长驻会话、可信输入、快照、全页截图、console/network 观察、DevTools 降级）+ SW 保活连接（<30s 心跳） |
| `packages/workbench`    | 人用 UI：会话列表 · 截图墙 · annot-jx 引擎标注画布（M2，ADR-0002）                                                 |

## 里程碑

| 里程碑     | 范围                                                                                                                                                       |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0（已完成） | monorepo 骨架、relay+配对、MCP stdio 八工具、扩展连通、工作台占位                                                                                                            |
| M1（已完成） | chrome.debugger 内核：可信输入、aria 快照、全页截图、网络/console 观察、DevTools 打开期自动降级只读；e2e 全链路绿                                                                           |
| M2（已完成） | 引擎继承：via annot-jx 三包（本地 tarball 桥接至上游发布）→ 工作台会话列表 · 截图墙 · 标注画布（四工具 + 属性板 + 撤销重做）· 可编辑 SVG 保存/再编辑闭环 · SVG/PNG 导出；workbench e2e 5/5 绿                      |
| M3（已完成） | 共驾会话一等实体：JSONL 会话日志 + 写入层敏感打码 + 接管/急停事件入线 · 只读会话端点（列表/日志分页/资产/备注/删除）· 时间线视图（步骤+缩略图+展开+轮询+接管标记+人工备注）· 三表面导出（自包含 zip 档案 / 时间线 PNG 长图 / M2 画布标注 SVG·PNG 复用） |

## 开发

```bash
pnpm install
pnpm typecheck                      # 全部包
pnpm build                          # 全部包

pnpm --filter @jx-baa/extension test       # 内核单元测试（vitest）
pnpm --filter @jx-baa/extension e2e        # 全链路 e2e：加载 dist 的 Chromium ⇄ relay ⇄ MCP stdio
pnpm --filter @jx-baa/local-server dev     # 启动 relay（打印配对码）
pnpm --filter @jx-baa/workbench dev        # 占位 UI
```

加载扩展：`chrome://extensions` → 开发者模式 → *加载已解压* → 选 `packages/extension/dist`。点工具栏图标，输入服务端打印的配对码连接。

## 仓库约定

工程技能配置见 [AGENTS.md](./AGENTS.md)（与 `CODEBUDDY.md` 保持一致）：

| 约定            | 说明                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------ |
| Issue tracker | 本地 markdown，存放于 `.scratch/<NN>-<feature>/`，规则见 `docs/agents/issue-tracker.md`                                      |
| Triage 标签     | `needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human` / `wontfix`，见 `docs/agents/triage-labels.md` |
| 领域文档          | 单一上下文：根 `CONTEXT.md` + `docs/adr/`，消费者规则见 `docs/agents/domain.md`                                                  |
| 临时文件          | 脚本放 `.temp/scripts/`，其他输出/日志分类放 `.temp/` 子目录                                                                       |

## 文档

- [开发计划书](./docs/development-plan.md) — 当前状态、里程碑计划、执行顺序、风险与待决事项

- [能力规划图](./docs/capability-roadmap.md) — 能力分层演进、按里程碑的能力矩阵、依赖关系与非目标

- `CONTEXT.md` — 统一语言（共驾会话 / 配对码 / 透明横幅……）

- `docs/adr/0001-extension-relay-over-remote-debugging.md` — 为什么用扩展中继而非 CDP 远程调试通道

- `docs/adr/0002-inherit-engine-via-frozen-upstream-packages.md` — 为什么引擎来自冻结维护的 annot-jx 包（含 D17 修订）

- 完整决策日志：`../annot-jx/docs/memorial/004-chrome-extension-mcp-browser-ops/context.md`

## 远程仓库

- origin: <https://github.com/1072636071/jx-baa.git>（分支 `main`）

