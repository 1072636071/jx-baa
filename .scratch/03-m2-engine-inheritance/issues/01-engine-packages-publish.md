# 01 引擎包 packaging-only 发布（annot-jx 侧）

**Status:** ready-for-agent

（无阻塞——可立即开始）

**构建内容：** 外部项目能够 `npm install @ingcreators/annot-editor` 与 `-render` 并成功 import——annot-jx 引擎以普通 npm 包形态对外存在，行为零变更（ADR-0002 / D17 授权的冻结例外）。这是 M2 唯一发生在上游仓库的动作。

**验收标准：**

- [ ] `-editor` / `-render` 补齐发布配置（files / exports / publishConfig）并翻转 private 标记；`-core` 已公开无需动作
- [ ] 发包产物内部互引解析为真实版本号，无 `workspace:*` 残留
- [ ] `npm pack` 产物在干净目录安装并成功 import（安装冒烟）
- [ ] 上游既有测试套件全绿——作为"行为零改动"的证据
- [ ] `-host-ui` 取舍结论（一并发布或明确不发布及理由）记录到本文件评论
- [ ] 真实推送 npm 注册表由用户手动执行后勾选（自动化只做到 dry-run + tarball 验证）

## 评论

（评论与对话历史追加于此，新内容置于最前。）

- 2026-08-26 建票。探明事实：`@ingcreators/annot-core@0.4.0` 已公开；包名沿用上游真实名，改名不属于 packaging-only。
