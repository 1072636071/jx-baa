# 03-m2-engine-inheritance — 地图

功能：工作台挂上 annot-jx 引擎，截图可标注、可保存再编辑、可导出（PRD 见同目录）。

## 已做决策

- 2026-08-26 规格+拆票轮：唯一新增接缝 = npm 包边界；薄适配层放 workbench 包内；包名沿用上游 `@ingcreators/annot-*`（改名不属 packaging-only）；`-host-ui` 是否一并发布延至工单 01 实施时定。
- 2026-08-26 探明事实：`@ingcreators/annot-core@0.4.0` 已公开；`-editor` / `-render` / `-host-ui` 为 workspace 私有。
- 2026-08-26 拆票批准：5 张追踪弹，01 与 02 无相互阻塞（两仓库并行前沿），03 为汇合点。

## 迷雾 / 待定

- 真实 npm 注册表发布由用户手动执行（工单 01 内勾选）。
- 上游发包时 workspace 协议解析的具体机制（publishConfig 或打包前替换）由工单 01 实施定。
