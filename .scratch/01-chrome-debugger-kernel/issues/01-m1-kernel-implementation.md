# 01 — Implement M1 chrome.debugger kernel

Status: done
Type: task
Created: 2026-08-26

Implement the PRD scope in this directory. Work order:

1. protocol result types + additive optional params (envelope stays v1)
2. pure kernel pieces + vitest unit tests
3. KernelSession state machine
4. content script semantic layer
5. tool wiring in SW (+ manifest permissions)
6. local-server forwards all tools
7. e2e suite + run
8. docs wrap-up

## 评论

- 2026-08-26：全部 8 项工作完成。验证矩阵：`pnpm -r typecheck` ✅ / vitest 21 unit ✅ / build ✅ / biome ✅ / e2e 11/11 ✅（Playwright+dist+relay+MCP stdio 全链路）/ MCP 冒烟 PASS。
- 未确证三项回填至 annot-jx memorial 004 工单 001：① chrome:// 内容级 CDP 被拒（"Cannot access a chrome:// URL"）；② captureBeyondViewport 标准场景可用；③ DevTools 文案转手动 smoke。
- README 里程碑表与 memorial 004 实施记录已更新。
- 自查（jxx-code-review since `1f2aef7`，标准+spec 双维）已完成并修复全部实质发现：
  - spec 维：降级时 fullPage 截图回退视口捕获（带 `degraded` 说明字段）；DevTools 抢占 detach 后 3 次×0.5s 快速自动重试再落降级；删除漂移死常量 KERNEL_ERROR_CODES；NetworkEventLog 归并槽泄漏修复（RingBuffer.push 返回被逐出 id）；恢复 sw onInstalled/onStartup 挂钩。
  - 标准维：用户可见文案统一 "transparency banner"；`thenConsole/thenNetwork` 更名语义化；e2e 无头注释与 CONTEXT.md 措辞对齐（产品无无头路径，测试载具例外已注明）；playwright 产物改道 `.temp/playwright`；tsconfig 职责拆分（src 与 tests 各查一次）；sw 去除 httpAdminBase 二次变换。
  - 记录在案、接受不修的酌情项：CS 与 CDP 兜底两套 role/name 提取逻辑暂不合并（isolated world 边界 + 兜底刻意最小化，留待后续抽取共享索引模块）。
