# ADR-0002 — 继任者以冻结维护的上游 npm 包为引擎基座

日期：2026-08-26
状态：已接受（含 D17 修订）
关联：memorial 004（决策 D2 / D3 / D6 / D17）

## 背景

jx-baa 定位为 annot-jx 的全面继任者（D2），而 annot-jx 同时转入维护模式——只修 bug 与必要的能力升级（D3）。新项目的标注编辑 / 渲染 / 导出引擎面临取舍：重写、拷贝，还是直接依赖上游包。

annot-jx 真正难以复刻的资产集中在引擎层：SVG-first 格式与字节级 round-trip 护栏、`CanvasManager`/工具体系/PropertyPanel 编辑内核、数据驱动渲染 + OOXML DrawingML 双表面管线（Office 剪贴板 & PPTX 导出）、ElementTree 屏幕捕获标准。宿主层（PWA 壳、VSCode/桌面宿主）与下游生态（product-docs、playwright fixture、marketing）则相对易造或与本场景无关。

## 决策

**引擎层整体继承（D6）**：经 npm 包把上述引擎作为普通依赖使用；宿主形态（本地 Web 工作台，D7）从零新建；PWA 壳、旧宿主与下游生态留在 annot-jx 世界照常运转。

### D17 修订（2026-08-26）

实施首日发现前提缺口：annot-jx fork 的发布清单仅含 `annot-jx-{annotator,mcp,playwright,product-docs,product-docs-astro,product-docs-xlsx}`，引擎层四包（core/editor/render/host-ui）为 workspace 私有、从未以 `annot-jx-*` 名义发布。修订如下：

- 在标注里程碑（M2）前，先从 annot-jx 以 **packaging-only 方式**发布 `annot-jx-core` / `-editor` / `-render`（视需要 `-host-ui`）——只加发布配置不改行为，属 D3"必要的能力升级"允许范围；
- 此前 workbench 以占位形态推进，不引引擎依赖。

## 否决的替代方案

| 替代方案 | 否决理由 |
| --- | --- |
| 只继承格式标准、实现全量重写 | 数月级重复劳动；round-trip 字节等价等护栏极难追平 |
| 连宿主一起搬（web 壳/gallery/Lit 组件整体迁移） | 把 PWA 时代的路由 / 存储假设拖进新架构，与新太阳（共驾会话）冲突 |
| `file:` 直连上游 packages（D17） | 上游内部互相以 `@ingcreators/* workspace:*` 引用，外部项目无法解析 |

## 影响

- **版本耦合是本决策的代价与前提**：jx-baa 的引擎行为受上游 npm 版本节奏约束——这依赖 annot-jx 维护模式承诺（D3）持续兑现；上游修 bug 即自动受益，上游不再演进也恰好冻结了稳定性。
- 个别引擎 API 带 PWA 场景假设，接入工作台时需要薄适配层（预期在 `workbench` 包内解决，不改上游）。
- 将来若需引擎级行为变更，正确路径是给 annot-jx 提必要的能力升级（D3 允许的范围），而不是 fork 引擎代码。

## 参考

- annot-jx monorepo 布局与三层边界：`../annot-jx/CLAUDE.md`
- memorial 004 context.md（D2/D3/D6/D17 原文）：`../annot-jx/docs/memorial/004-chrome-extension-mcp-browser-ops/context.md`
