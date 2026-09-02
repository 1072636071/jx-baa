# 05 导出双表面 + 全链路 e2e 收口

**Status:** done

**构建内容：** 用户可一键把标注导出为 SVG（交付源文件）与 PNG（贴图用）两种表面；M2 全链路自动化用例收口，里程碑状态更新。完成后 M2 即具备关闭条件。

**验收标准：**

- [x] 画布导出按钮产出 SVG 与 PNG 两文件并存入会话资产目录
- [x] Playwright 全链路用例全绿：开会话 → 进画布 → 标注 → 保存 → 重开 → 导出
- [x] README 里程碑表标记 M2 完成
- [x] typecheck / build / lint 底线全绿

## 评论

（评论与对话历史追加于此，新内容置于最前。）

- 范围备忘：本票只接 SVG / PNG 双表面；Office 剪贴板与 PPTX 管线明确不在 M2。

- 2026-09-02 实施完成。canvas「export SVG + PNG」一键产出 `<stem>.annot.svg` + `<stem>.annot.png` 并写入会话资产目录。全链路 e2e（`packages/workbench/tests/e2e/m2.spec.ts`）5/5 绿：开会话 → 画布 → 标注 → 取消重做 → 保存 → 重开仍可编辑 → 导出。README 里程碑表与 development-plan 状态快照标记 M2 完成；typecheck / build / lint 全绿；M1 扩展 e2e 11/11 无回归。
