# 人工接管端到端核心链路

**Status:** ready-for-agent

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
