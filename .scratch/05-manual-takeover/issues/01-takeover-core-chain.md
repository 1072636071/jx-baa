# 人工接管端到端核心链路

**Status:** done

**Blocked by:** 无——可立即开始

**构建内容：** 用户在透明度横幅点「人工接管」→ 内核完全 detach（DevTools 可正常用）→ agent 侧任何需要内核的操作立刻收到结构化 `WAITING_FOR_HUMAN`（含中文提示与恢复指引，而非超时挂死）→ 用户点「恢复共驾」→ 内核重新 attach、横幅恢复原样 → agent 继续工作。✕ 永久退出行为保持不变。贯穿横幅 UI → TAKEOVER/RESUME 消息 → paused 状态机 → 工具错误码全链路，真实 Chrome 手动冒烟即可演示。

**验收标准：**

- [ ] 透明度横幅在已有 ✕ 旁显示「人工接管」按钮，点击后横幅切换为「已接管 — 恢复共驾」状态
- [ ] 点击「人工接管」后该标签页内核完全 detach，页面 DevTools 可正常使用
- [ ] 点击「恢复共驾」后内核重新 attach，横幅恢复原始状态
- [ ] `ensureAttached` 检测到 paused 时返回 `KernelError` with code `WAITING_FOR_HUMAN`，message 与 hint 为中文
- [ ] MCP 工具层将 `WAITING_FOR_HUMAN` 编码为结构化响应（`ok: false, error: { code, message, hint }`）
- [ ] paused 状态优先级高于 degraded；若同时存在，以 paused 为准
- [ ] ✕ 按钮行为不变，仍为永久 USER_DETACHED（跨导航持久）
- [ ] 手动冒烟验证：真实 Chrome 上完成「接管 → 工具等待 → 恢复 → 工具正常」全流程

## 评论

用户批准拆解（2 片），本工单为追踪弹核心链路。

<!-- implementation -->
2026-09-03 实现：新建透明横幅 UI（✕ 永久退出 + 人工接管/恢复共驾，`content/index.ts` 注入，`data-jx-baa` 短值选择器，`aria-label` 无障碍）；横幅消息契约（`cs-protocol.ts` UI_MSG：getState/takeover/resume/optOut/pushState）；内核 paused 状态机 + `ensureAttached` 返回 `WAITING_FOR_HUMAN`（中文 message+hint，优先级 optedOut > paused > degraded），`takeOver/resume/optOut/uiState`；SW 处理横幅消息并推送状态。修复 `recordFor` 误改共享 `EMPTY_RECORD` 的隐患。sw.js 不从 cs-protocol 拉共享 chunk（会断 CS 桥接），消息 kind 在 sw 内联。单测 6 例 + e2e 3 例。

<!-- review -->
2026-09-03 代码审查（双维）：无阻断发现。处置 A 修复后重审通过——SW 三 case 合并 + `.bind(kernel)` + 错误兜底；`notifyBanner` 补 `.catch`；文案对齐规格「已接管 — + 恢复共驾」；删除夸大测试名用例；`uiState` type-only 复用 `BannerState`；no-tab 分支统一报错。全套门禁绿（typecheck/lint/单测 27/e2e 17）。真实 Chrome 手动冒烟保留为人工验证项。

<!-- smoke-fix -->
2026-09-03 手动冒烟发现并修复：外部 `canceled_by_user` 断开（DevTools 关闭 / 托管 Chrome 策略）被当作永久退出，导致部分环境每次 attach 即被锁成 `user-detached`，横幅无法出现。方案3：**只有点横幅 ✕ 才永久退出**；外部断开一律按瞬时处理（有界自动重连，持久则降级只读）。改 `detach.ts` 分类（取消 `user-opted-out` kind）、`kernel-session.ts` handleDetach 移除该分支、`detach.test.ts` 更新断言。扩展 e2e 17/17 绿。待提交。
