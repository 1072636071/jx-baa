# jx-baa — Browser Automation Assistant

jx-baa（**B**rowser **A**utomation **A**ssistant）是一个自动化操作浏览器的工具项目。

## 项目定位

- 自动化操作浏览器：导航、点击、填表、读取页面内容等
- 面向需要真实浏览器环境的自动化场景（登录态、动态渲染页面等）

## 仓库约定

工程技能配置见 [AGENTS.md](./AGENTS.md)（与 `CODEBUDDY.md` 保持一致）：

| 约定 | 说明 |
|---|---|
| Issue tracker | 本地 markdown，存放于 `.scratch/<NN>-<feature>/`，规则见 `docs/agents/issue-tracker.md` |
| Triage 标签 | `needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human` / `wontfix`，见 `docs/agents/triage-labels.md` |
| 领域文档 | 单一上下文：根 `CONTEXT.md` + `docs/adr/`，消费者规则见 `docs/agents/domain.md` |
| 临时文件 | 脚本放 `.temp/scripts/`，其他输出/日志分类放 `.temp/` 子目录 |

## 远程仓库

- origin: <https://github.com/1072636071/jx-baa.git>（分支 `main`）
