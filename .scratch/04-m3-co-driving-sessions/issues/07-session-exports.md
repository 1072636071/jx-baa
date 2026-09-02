# 07 会话导出三表面

**Status:** done

**Blocked by:** 06
（跨目录前置：其中"带标注步骤导出"子项另需 03-m2-engine-inheritance 的 05 号工单完成）

**构建内容：** 用户可把共驾成果交付出去：整个会话打包为自包含档案（JSONL 日志 + 全部资产）、时间线渲染为一张 PNG 长图、带标注的步骤连同标注一起导出 SVG/PNG。

**验收标准：**

- [ ] 档案 zip 可解压且包含完整日志与全部资产
- [ ] 时间线 PNG 长图由前端画布渲染生成
- [ ] 带标注步骤的 SVG/PNG 导出复用 M2 画布能力（不重写）
- [ ] 任一导出失败时给可读错误

## 评论

- 2026-09-02 决定三表面实现：① 档案 zip = 自写极简 deflate 写入器 `store/zip.ts`（zlib deflateRaw + 表驱动 CRC32，无三方依赖）打包 log.jsonl/notes.jsonl/assets/*，经 `GET /api/sessions/:id/export` 下发；② 时间线 PNG 长图 = 工作台前端 **Canvas 2D 渲染**（缩略图以 dataURL 内联避免跨源污染）→ toDataURL 下载；③ 带标注步骤 SVG/PNG **复用 M2 annot-engine 的 exportSvg/exportPng**（canvas-view 既有，未重写）。任一失败给可读 error。
- （评论与对话历史追加于此，新内容置于最前。）
