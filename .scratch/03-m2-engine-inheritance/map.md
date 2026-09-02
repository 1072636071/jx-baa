# 03-m2-engine-inheritance — 地图

功能：工作台挂上 annot-jx 引擎，截图可标注、可保存再编辑、可导出（PRD 见同目录）。

## 已做决策

- 2026-09-02 审查修正：实现后核对发现 PRD/issue04 "XMP sidecar" 与引擎实况不符（`exportSVGString` 只产版本标记），更正为"格式版本标记即格式承载"（A1）；并修复跨会话写回——POST `/api/assets` 接收可选 `sessionId`，保存/导出写回产生它的那个会话而非仅 live（B1），多会话 e2e 已覆盖。审查两维度若干无争议项（死代码 `editablePngName`、只写状态 `activeTools`、路径穿越守卫与扩展名解码重复）已收敛。
- 2026-09-02 实施落地：工单 02–05 pending-review，workbench e2e 5/5 绿。依赖桥接（临时）：`-core` link 到 annot-jx 源（发布产物 `exports` 缺 `-editor` 深路径），`-editor`/`-render` 用 vendored tarball；root `pnpm-workspace.yaml` overrides 收敛，发布后切 registry 版本（见该文件注释）。
- 2026-08-26 规格+拆票轮：唯一新增接缝 = npm 包边界；薄适配层放 workbench 包内；包名沿用上游 `@ingcreators/annot-*`（改名不属 packaging-only）；`-host-ui` 是否一并发布延至工单 01 实施时定。
- 2026-08-26 探明事实：`@ingcreators/annot-core@0.4.0` 已公开；`-editor` / `-render` / `-host-ui` 为 workspace 私有。
- 2026-08-26 拆票批准：5 张追踪弹，01 与 02 无相互阻塞（两仓库并行前沿），03 为汇合点。

## 迷雾 / 待定

- 真实 npm 注册表发布由用户手动执行（工单 01 内勾选）。
- 上游发包时 workspace 协议解析的具体机制（publishConfig 或打包前替换）由工单 01 实施定。
