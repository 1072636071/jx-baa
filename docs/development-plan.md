# jx-baa 开发计划书

> 状态快照截至 2026-08-26。本文回答"现在在哪、接下来按什么顺序走、每步怎么算完成"；能力的分层视图见 [capability-roadmap.md](./capability-roadmap.md)。
> 术语遵循根目录 [CONTEXT.md](../CONTEXT.md)；里程碑定义以 [README](../README.md#里程碑) 与 `.scratch/` 各 PRD 为准。

## 一、项目定位

jx-baa 是 annot-jx 的全面继任者：**人机共驾浏览器工作台**。AI agent 通过 MCP 工具在用户的日常真实 Chrome 里操作（导航 / 点击 / 填表 / 观察），人始终可见、随时接管。三条红线贯穿全程：禁 CDP 远程调试通道；中继仅绑 `127.0.0.1`；桥接扩展是唯一操控通道。

## 二、当前状态快照

| 项 | 状态 |
|---|---|
| M0 中继地基 | ✅ 已交付（`1f2aef7`） |
| M1 chrome.debugger 内核 | ✅ 已交付（`d416d72`）——八工具全真实落地，e2e 11/11 绿，双维 review 处置完毕 |
| M2 引擎继承与标注画布 | ✅ 已交付（workbench e2e 5/5 绿）——引擎经本地 tarball 桥接进 workbench；**registry 真实发布仍待工单01人工** |
| M3 共驾会话一等实体 | ✅ 已交付（`9de7cd4`）——写入层/打码/接管事件/只读端点/时间线/标记备注/三表面导出/删除，8 张工单 done |
| M4 人工接管 | ✅ 已交付（`2ec4abe`）——透明横幅（✕ 永久退出 + 人工接管/恢复共驾）、paused 状态机、`WAITING_FOR_HUMAN` 结构化错误、e2e 3 例；**真实 Chrome 手动冒烟待人工** |
| annot-jx 侧 memorial 回填 | ✅ 工单 001 三项实测结论 + context.md M1 实施记录 |

## 三、里程碑计划

### M2 — 引擎继承与标注画布（下一个实施目标）

规格：`.scratch/03-m2-engine-inheritance/PRD.md`

| # | 工单 | 阻塞于 | 要点 |
|---|---|---|---|
| 01 | 引擎包 packaging-only 发布（annot-jx 侧） | 无 | `-editor`/`-render` 补发布配置；tarball 干净安装冒烟；**registry 真实推送由用户手动执行** |
| 02 | 会话索引 + 截图墙 | 无 | local-server 只读端点 + 工作台第一个真实视图 |
| 03 | 标注画布挂载 | 01, 02 | npm 包边界进 workbench（唯一新接缝）；四工具+属性面板+撤销重做 |
| 04 | 保存与再编辑闭环 | 03 | 可编辑 SVG 落会话资产目录，重开可续编 |
| 05 | 导出双表面 + e2e 收口 | 04 | SVG/PNG 导出；全链路用例；README 更新 |

验收门槛：M2 全链路 e2e 绿（开会话→画布→标注→保存→重开→导出）；typecheck / build / lint 底线绿；上游测试套件作为"行为零改动"证据。

### M3 — 共驾会话一等实体（M2 后启动）

规格：`.scratch/04-m3-co-driving-sessions/PRD.md`

写入层是唯一源头，其后三条并行支线：

| # | 工单 | 阻塞于 |
|---|---|---|
| 01 | 会话日志写入层（begin/end 对、边界事件、原子追加） | 无 |
| 02 | 敏感信息打码（denylist 清单实施时定版） | 01 |
| 03 | 人工接管事件（popup 急停 + 横幅关闭分类） | 01 |
| 04 | 会话只读端点三件套 | 01 |
| 05 | 时间线视图（步骤+缩略+展开+轮询刷新） | 04 |
| 06 | 接管标记与人工备注 | 03, 05 |
| 07 | 导出三表面（zip 档案 / PNG 长图 / 带标注 SVG·PNG）※跨目录前置 M2#05 | 06 |
| 08 | 会话删除 + e2e 收口 | 07 |

验收门槛：固定工具序列跑完后 JSONL 事件序与导出结构符合契约；打码单测覆盖；README 标记 M3 完成。

### 已完成里程碑

- **M0**（回填规格 `.scratch/02-m0-relay-foundation/PRD.md`）：monorepo、relay+配对码+令牌、MCP stdio 八工具骨架、扩展连通、急停开关。
- **M1**（规格+实施记录 `.scratch/01-chrome-debugger-kernel/`）：长驻 KernelSession（onDetach 分类 / DevTools 降级 / 快速重试）、snapshot/click/type/console/network 落地、三档 screenshot、500 容量环形缓冲观察、21 单测 + 11 e2e。

## 四、执行顺序与并行前沿

```mermaid
flowchart LR
    subgraph now[当前前沿 · 可并行]
        A[M2-01 上游发包]
        B[M2-02 截图墙]
    end
    A --> C[M2-03 画布挂载]
    B --> C
    C --> D[M2-04 保存闭环]
    D --> E[M2-05 导出收口]
    E --> F{用户决策点}
    F --> G[M3 写入层]
    G --> H1[M3-02 打码]
    G --> H2[M3-03 接管事件]
    G --> H3[M3-04 只读端点]
    H3 --> I[M3-05 时间线]
    H2 --> J[M3-06 标记+备注]
    I --> J
    J --> K[M3-07 导出三表面]
    K --> L[M3-08 删除+收口]
```

推进方式：按 `/jxx-implement` 逐票领取、票间清理上下文（每张票按单个新上下文窗口的体量裁剪）。无日历排期——节奏由人决定，依赖边即顺序。

## 五、质量门槛与验证策略

| 层 | 手段 | 既有先例 |
|---|---|---|
| 协议 / 纯逻辑 | vitest 单测 | 内核 ring-buffer / detach 分类 21 例 |
| 本地服务器行为 | vitest（Node 侧行为，不启浏览器） | M3 写入层 / 打码 / 导出沿用 |
| 扩展内核 | Playwright 全链路 e2e（persistent context 加载 dist → 配对 → MCP stdio） | M1 的 11 用例 |
| 工作台 UI | Playwright 断言关键渲染结果（不测组件内部状态） | M2-02 / M3-05 起 |
| 上游引擎 | annot-jx 自带 round-trip 护栏测试，本项目不重复建设 | packaging-only 安装冒烟 |

提交门槛统一为：`pnpm -r typecheck` + `pnpm build` + `pnpm lint` 绿；涉行为变更须带对应层验证。

## 六、风险登记与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 上游版本耦合（ADR-0002 明示代价） | 引擎演进受 annot-jx 维护节奏约束 | 引擎级需求走 annot-jx 必要能力升级（D3），绝不 fork；锁兼容版本范围 |
| npm 发布人工环节遗漏 | M2-03 无法开工 | 发布动作独立成票且 dry-run + tarball 冒烟先行；真实推送在工单内显式勾选 |
| D16③ 手动冒烟未做 | 真实日常 Chrome 场景（登录态、DevTools 占用文案③、人工接管演练）未覆盖 | 不阻塞 M2/M3 开发；作为发布前检查单保留给用户 |
| MV3 SW 生命周期坑（休眠重启丢态） | 运行中状态丢失 | 既定纪律：状态落 storage.session、监听顶层同步注册、心跳 <30s——新工单一律沿用 |
| chrome:// 等受限目标 | 内容级操作必然失败 | 结构化错误语义已落地（DOM_SNAPSHOT_FAILED 等），产品上不承诺、不重试轰炸 |

## 七、待用户决策事项

1. **push**：M1（`d416d72`）与 M2 全量 commit 仍在本地，未推送远端。
2. **npm registry 真实发布**：`@ingcreators/annot-editor` / `-render` 尚未发布；M2 目前以本地 tarball 桥接运行（workbench 依赖 `link:`/`file:` + root `overrides`），发布后按 0002 与 `pnpm-workspace.yaml` 注释切回 `^0.1.0`。
3. **D16③ 手动冒烟**：日常 Chrome 加载 `packages/extension/dist` 配对真连的四项演练。
4. **M3 启动令**：8 张工单就绪，说一声即领票。
5. **workbench dev 冒烟**：`pnpm --filter @jx-baa/workbench dev` 起本地 UI，连 `pnpm --filter @jx-baa/local-server dev`（亦可先经工作台浏览器完成截图标注全流程验证）。

## 八、工作方式约定

- 计划与工单全部本地 markdown 化（`.scratch/<NN>-<feature>/`），规则见 `docs/agents/issue-tracker.md`。
- 追踪弹式垂直切片：每票切穿所有层、可独立演示；阻塞边即执行顺序。
- 代码 / 注释 / 提交信息英文，对用户沟通中文；术语不得漂移出 CONTEXT.md。
- agent 行为边界：CAPTCHA / 支付类页面停手；透明横幅是特性不做隐藏；急停开关不可移除。
