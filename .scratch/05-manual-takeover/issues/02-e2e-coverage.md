# e2e 自动化覆盖

**Status:** ready-for-agent

**Blocked by:** 01

**构建内容：** 接管→WAITING_FOR_HUMAN→恢复→正常 的完整流程进入 e2e 套件（复用 mcp-smoke 的断言模式），外加「✕ 与人工接管并存时 ✕ 优先」的回归保护。此后回归不依赖人手点横幅。

**验收标准：**

- [ ] e2e 覆盖「点击接管按钮 → 工具返回 WAITING_FOR_HUMAN → 点击恢复 → 工具恢复正常」的断言链
- [ ] e2e 覆盖「接管状态下点击 ✕ → 状态变为永久 USER_DETACHED（✕ 优先于恢复）」
- [ ] e2e 覆盖「恢复共驾后再次接管 → 仍能正常恢复」的重复性断言
- [ ] 所有新 e2e 在 CI 中通过（或本地 `pnpm test:e2e` 通过）
- [ ] 更新 CONTEXT.md 或相关文档，记录人工接管与永久退出的术语区分

## 评论

用户批准拆解（2 片），本工单阻塞于 01-takeover-core-chain。
