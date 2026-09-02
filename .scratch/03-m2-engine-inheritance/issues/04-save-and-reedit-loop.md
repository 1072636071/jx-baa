# 04 保存与再编辑闭环

**Status:** done

**构建内容：** 用户保存画布后，产物以带格式版本标记的可编辑 SVG 写回产生它的那个会话资产目录；关闭工作台再从资产墙打开同一产物，能继续编辑。标注成果从此成为会话资产的正式成员。

**验收标准：**

- [x] 经既有 HTTP 资产上传接口写回该会话资产目录（不新开通道）
- [x] SVG 携带 annot-jx 格式标准的格式版本标记（`data-annot-version="1"`）。注：PRD 原述"版本标记 + XMP sidecar"，经核查引擎 `exportSVGString` 只产出版本标记，不产出 XMP；XMP sidecar 不属 M2 交付，格式版本标记即本里程碑的格式承载，详见评论区范围修正。
- [x] 从截图/资产墙重新打开该 SVG 可继续编辑
- [x] 自动化断言外部契约：保存 → 再开 → 仍可编辑（字节级 round-trip 护栏由上游测试负责，不重复建设）

## 评论

（评论与对话历史追加于此，新内容置于最前。）

- 2026-09-02 范围修正（实现后核对，配合能力裁剪 D17）：PRD 验收项原文含"XMP sidecar"，但上游引擎 `exportSVGString` 不产出 XMP，只产格式版本标记。据此修正本票验收措辞：本里程碑格式承载 = `data-annot-version="1"` 版本标记；XMP 不属 M2 交付，避免验收字面不满足却写"已实现"。新增跨会话写回：POST `/api/assets` 接受可选 `sessionId`，画布保存/导出把产物写回**产生它的那个会话**（历史会话也能写回，不再只进 live 会话）；`writeSessionAsset`（session-log.ts）承担路径穿越守卫。多会话 e2e 追加一条覆盖"历史会话保存写回原会话而非 live"。

- 2026-09-02 实施完成。POST `/api/assets` 扩展接受 `svg` 文本（既有上传接口，未新开通道），`SessionLog.saveAsset` 写 `.svg` 文本。workbench「save SVG」导出 `exportSVGString`（内含 `data-annot-version="1"` 版本标记 + 内联字体/展平标注）并上传为 `<stem>.annot.svg`。「导出」双表面额外产出 `<stem>.annot.png`。重开路径：从资产墙点开 `.svg` → `readEditableSvgImage` 取底图 → 重建 CanvasManager → `hydrate` 回灌标注，可继续编辑。e2e ticket 04 断言保存后 SVG 带版本戳、重开后标注 rect 仍存在。
