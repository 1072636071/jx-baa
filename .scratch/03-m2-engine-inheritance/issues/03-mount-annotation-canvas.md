# 03 标注画布挂载：点开截图进入画布

**Status:** done

**构建内容：** 用户在截图墙上点开任一张，进入以其为底图的标注画布；矩形 / 椭圆 / 箭头 / 文字四类基础工具、属性面板与撤销重做可用。这是两条前沿（上游发包 × 工作台数据）的汇合点。

**验收标准：**

- [x] workbench 以普通 npm 依赖引入 `annot-core` / `-editor` / `-render`——唯一新增接缝；不改任何上游代码
- [x] 薄适配层封装画布挂载与底图注入（留在 workbench 包内，ADR-0002 预期）
- [x] 四类工具可绘制；属性面板可改颜色 / 线宽 / 字号
- [x] 撤销与重做生效
- [x] 画布加载失败时展示可读错误而非白屏
- [x] 浏览器演示路径：选图 → 画矩形 → 撤销 → 重做

## 评论

（评论与对话历史追加于此，新内容置于最前。）

- 2026-09-02 实施完成。依赖桥接：`-editor`/`-render` 经本地打包 tarball（workbench `vendor/`，`file:` 依赖），`-core` 因发布产物 exports 缺 `-editor` 所需深路径，改 link 到 annot-jx 源（root `pnpm-workspace.yaml` overrides 收敛三方传递依赖；发布后切回 `^0.4.0`/`^0.1.0`，详见该文件注释）。薄适配层 `src/lib/annot-engine.ts` 封装 CanvasManager 挂载/底图注入、四工具、共享 ToolOptions 属性板、History 撤销重做、SVG/PNG 导出、SVG reverse-hydrate。`canvas-view.ts` 提供工具栏 + 属性条 + 个人错误状态。e2e ticket 03 走"选图→画矩形→撤销→重做"演示路径并断言四工具可选。
