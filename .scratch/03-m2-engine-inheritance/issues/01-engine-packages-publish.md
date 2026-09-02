# 01 引擎包 packaging-only 发布（annot-jx 侧）

**Status:** ready-for-human

（自动化部分已完成，仅剩「真实推送 npm 注册表」人工步骤。）

**构建内容：** 外部项目能够 `npm install @ingcreators/annot-editor` 与 `-render` 并成功 import——annot-jx 引擎以普通 npm 包形态对外存在，行为零变更（ADR-0002 / D17 授权的冻结例外）。这是 M2 唯一发生在上游仓库的动作。

**验收标准：**

- [x] `-editor` / `-render` 补齐发布配置（files / exports / publishConfig）并翻转 private 标记；`-core` 已公开无需动作
- [x] 发包产物内部互引解析为真实版本号，无 `workspace:*` 残留
- [x] `npm pack` 产物在干净目录安装并成功 import（安装冒烟）
- [x] 上游既有测试套件全绿——作为"行为零改动"的证据
- [x] `-host-ui` 取舍结论（一并发布或明确不发布及理由）记录到本文件评论
- [ ] 真实推送 npm 注册表由用户手动执行后勾选（自动化只做到 dry-run + tarball 验证）

## 评论

（评论与对话历史追加于此，新内容置于最前。）

- 2026-09-02 状态更新。自动化部分（验收前 5 项）已完成并验证通过，勾选确认；仅剩「真实推送 npm 注册表」需用户手动执行，工单由 `ready-for-agent` 转入 `ready-for-human`。

- 2026-08-26 实施（打包结论）。已完成 `@ingcreators/annot-editor` / `-render` packaging-only 配置；`-host-ui` 决定不发布：宿主壳（画布容器）由 workbench 自建，M2 仅需 `-editor`/`-render`/`-core`；`-host-ui` 依赖 `annot-jx-annotator`/`-product-docs`/`-doc`/`-capture`/`-embed-protocol` 等未发布私有包，发布其将拖入远超 M2 的未释出依赖闭包。`-render` 运行时依赖收缩为仅 `-core`（`-doc` 仅被 deep `pptx/document-pptx.ts` 引用，M2 不接线 PPTX，故移至 devDependencies——packaging-only 决策）。验证：`pnpm pack` 将 `workspace:*` 解析为真实版本（core 0.4.0 / render 0.1.0，无残留）；clean-dir `pnpm install` 两 tarball 后 esbuild bundle import `CanvasManager`/`ShapeTool`/`ArrowTool`/`TextTool`/`History`/`getPngDataUrl`/`exportSVGString`/`renderImageRecord` 成功；editor+render 上游测试 544/544 绿（行为零改动证据）。真实推送 npm 注册表为人工步骤（见本票验收末项）。


- 2026-08-26 建票。探明事实：`@ingcreators/annot-core@0.4.0` 已公开；包名沿用上游真实名，改名不属于 packaging-only。


