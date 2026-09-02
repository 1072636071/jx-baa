# 人工接管（Manual Takeover）

Status: ready-for-agent
Created: 2026-09-02

## 问题陈述

当前透明度横幅上的 ✕ 按钮是**永久 opt-out**——一旦用户点击，该标签页将永远退出人机共驾，agent 无法再操作，除非用户刷新页面或重启浏览器。这过于粗暴：用户往往只是想**临时**接管页面（比如填写敏感信息、处理一个 agent 搞不定的复杂交互），操作完后希望 agent 继续协助。

缺少临时暂停/恢复机制，导致：
- 用户不敢轻易点 ✕，因为知道恢复很麻烦
- agent 在不该操作的时候继续操作，增加用户焦虑
- 产品体验不连贯，缺乏"人机协作"的流畅感

## 解决方案

在透明度横幅上增加**「人工接管」**按钮。点击后：
1. 该标签页进入 **paused** 状态（内核 detach，但记录保留）
2. Agent 侧收到结构化状态 `WAITING_FOR_HUMAN`，停止操作并等待
3. 横幅变为**「已接管 — 恢复共驾」**状态，用户可随时点击恢复
4. 恢复后，agent 自动重新 attach，继续工作

与现有 ✕（永久退出）并存：✕ 用于"彻底不需要 agent"，人工接管用于"暂时我来"。

## 用户故事

1. 作为终端用户，当 agent 正在操作页面但我需要临时干预时，我想要点击横幅上的「人工接管」按钮，以便我能安全地手动操作而不被 agent 打断。
2. 作为终端用户，当我手动操作完成后，我想要点击「恢复共驾」按钮，以便 agent 能继续协助我完成剩余任务。
3. 作为 agent 开发者，当用户触发人工接管时，我想要收到明确的 `WAITING_FOR_HUMAN` 状态而非模糊的超时或错误，以便我能优雅地暂停并提示用户。
4. 作为终端用户，当我误点了「人工接管」后，我想要无需刷新页面就能恢复共驾，以便不中断工作流。
5. 作为终端用户，当我决定彻底不再需要 agent 时，我想要继续使用 ✕ 按钮永久退出，以便该标签页不再被调试。
6. 作为 agent 开发者，当用户恢复共驾后，我想要内核自动重新 attach 并恢复之前的会话上下文，以便无缝继续操作。
7. 作为终端用户，在人工接管状态下，我想要页面保持完全响应（没有调试器占用），以便我能正常使用 DevTools 或其他扩展。
8. 作为产品经理，我想要人工接管和永久退出的行为在文档中有明确区分，以便用户理解两者的不同后果。

## 实现决策

- **状态机扩展**：KernelSession 的 tab 记录中增加 `paused: boolean` 字段，与现有的 `attached`、`optedOut` 并列。`paused` 是软状态（可恢复），`optedOut` 是硬状态（需刷新）。
- **横幅 UI 变更**：content script 的 transparency banner 在已有 ✕ 按钮旁增加「人工接管」按钮。点击后 banner 内容切换为「已接管 — [恢复共驾]」，同时隐藏 ✕（或保留但降级为次要）。
- **消息协议**：content script → service worker 新增 `TAKEOVER` 和 `RESUME` 消息种类，由 service worker 转发给 KernelSession。
- **工具层行为**：`ensureAttached(tabId)` 检测到 `paused === true` 时，返回 `KernelError` with code `WAITING_FOR_HUMAN`（而非 `NOT_CONNECTED` 或 `USER_DETACHED`）。MCP 层将此编码为结构化响应，agent 可识别并进入等待循环。
- **恢复机制**：用户点击「恢复共驾」后，KernelSession 清除 `paused` 标志，重新执行 `chrome.debugger.attach`，触发 banner 重新注入（content script 监听 attach 事件）。
- **与 DevTools 降级的关系**：`paused` 状态优先级高于 `degraded`。如果用户同时开了 DevTools 并触发人工接管，以人工接管为准（完全 detach，不是降级只读）。
- **Seam**：使用现有的 transparency banner 作为 UI seam，KernelSession 状态机作为逻辑 seam。测试通过 e2e 覆盖：模拟点击横幅按钮 → 验证工具返回 `WAITING_FOR_HUMAN` → 模拟恢复 → 验证工具恢复正常。

## 测试决策

- **好测试的标准**：只测外部行为（点击按钮后工具返回值变化），不测内部状态字段。通过现有的 `browser_*` 工具链在 e2e 中模拟完整流程。
- **测试模块**：
  - `packages/extension/e2e/` 或等效位置：端到端测试「点击接管 → 工具等待 → 点击恢复 → 工具继续」
  - `packages/extension/src/kernel/` 单元测试：验证 `paused` 状态转换不破坏现有 `attached`/`optedOut` 逻辑
- **先例**：参考现有 e2e 中 `NOT_CONNECTED` 和 `USER_DETACHED` 的测试模式（mcp-smoke.mjs 中的断言结构）。

## 超出范围

- 多标签页同时接管：本规格只处理单标签页级别的暂停/恢复，不引入全局"暂停所有标签页"的概念。
- 接管期间的屏幕录制/会话记录：接管期间内核已 detach，不捕获操作，恢复后重新记录。
- 自动恢复（超时恢复）：必须由用户显式点击恢复，agent 不会自动抢回控制权。
- 移动端适配：横幅 UI 变更暂不考虑移动端 Chrome 的响应式布局。

## 补充说明

- **文案统一**：按钮文案使用中文（与当前 UI 汉化保持一致）。建议：「人工接管」/「恢复共驾」。
- **无障碍**：接管和恢复按钮需有 `aria-label`，确保读屏软件可识别。
- **遥测（可选）**：可在 service worker 中记录 `takeover_count` 和 `resume_count` 到 storage，用于后续分析用户干预频率。
