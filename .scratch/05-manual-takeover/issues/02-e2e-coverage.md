# e2e 自动化覆盖

**Status:** done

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

<!-- implementation -->
2026-09-03 实现：`tests/e2e/m4-manual-takeover.spec.ts` 3 例——接管→WAITING_FOR_HUMAN→恢复→再操作；重复接管/恢复；接管态点 ✕ → 永久 USER_DETACHED。横幅点击用 DOM 合成点击（Playwright 物理点击与已 attach 的 chrome.debugger 冲突致 context 关闭）。同步更新 CONTEXT.md 术语（人工接管/恢复共驾/永久退出）。

<!-- review -->
2026-09-03 代码审查：e2e 3 例 + 完整扩展套件 17/17 绿，验收命中。置 done 待提交。
