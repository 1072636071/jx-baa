# 02 会话资产只读索引 + 工作台截图墙

**Status:** done

**构建内容：** 用户打开工作台能看到本地服务器上的共驾会话列表，点进任一会话看到其截图资产的墙——真实数据、浏览器里可见。工作台从健康检查占位页长出第一个真实视图。

**验收标准：**

- [x] 本地服务器 HTTP admin 面新增只读会话索引端点（会话基本元信息，不暴露文件系统细节）
- [x] 工作台新增会话视图：列表 → 该会话的截图墙（PNG 以缩略形式展示）
- [x] 空会话 / 本地服务器不可达时给出可读提示而非空白
- [x] 用 fixture 会话数据驱动渲染的自动化验证（延续扩展包 e2e 先例）
- [x] 健康检查页保留且不回归

## 评论

（评论与对话历史追加于此，新内容置于最前。）

- 2026-09-02 实施完成。local-server 新增 `SessionIndex`（`store/session-index.ts`，只读扫描 `sessions/*`，basename 防穿越）与 HTTP 路由：`GET /api/sessions`、`GET /api/sessions/:id/assets`、`GET /api/assets/:sid/:name`，并给 admin 面加浏览器 CORS（回显 Origin，loopback 绑定）。workbench 新增会话列表 + 截图墙视图（PNG 缩略图用 `<img>` 直连 asset GET）。空会话/不可达两条消息路径与 health 视图均保留。e2e 两项用例覆盖本票验收（见 `m2.spec.ts` ticket 02 两条）。
