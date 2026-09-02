# 08 会话删除 + M3 e2e 收口

**Status:** done

**Blocked by:** 07

**构建内容：** 用户可删除某个会话及其全部资产；M3 全链路自动化收口，里程碑状态更新。完成后 M3 即具备关闭条件。

**验收标准：**

- [ ] 删除会话连带资产一并移除；工作台列表即时反映
- [ ] 全链路 e2e：跑一段固定工具序列 → 断言 JSONL 事件序与导出 zip 结构（延续 PRD 测试决策）
- [ ] README 里程碑表标记 M3 完成
- [ ] typecheck / build / lint 底线全绿

## 评论

- 2026-09-02 收口：删除端点 `DELETE /api/sessions/:id` 连带资产一并移除，工作台列表即时刷新；扩展全链路 e2e 新增 `m3-session-log.spec.ts`（JSONL 事件序 + 打码 + zip 解包）共 14/14 绿，工作台 e2e 新增 `m3.spec.ts`（时间线/接管/备注/导出）8/8 绿；README 里程碑表 M3 标完成；typecheck/build/lint + 单测（local-server 23、extension 21）全绿。
- （评论与对话历史追加于此，新内容置于最前。）
