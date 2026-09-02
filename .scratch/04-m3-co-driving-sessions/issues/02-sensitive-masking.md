# 02 敏感信息打码

**Status:** done

**评论（新内容置于最前）：**
- 2026-09-02 决定：denylist 定版 = 键名归一化后对 `KEY_BLOCKLIST` 做子串包含匹配（pairing/code/token/cookie/secret/password/apikey/credential 等），并叠加「≥24 位十六进制串」正则与数字/布尔命中键名一并打码；打码在写入层执行，历史日志不受后续清单调整影响（PRD 补充说明）。实现见 `packages/local-server/src/store/masking.ts`，单测 `masking.test.ts` 9 例。

**Blocked by:** 01

**构建内容：** 落盘即安全——配对码、接入令牌、cookie 头值等敏感值在本地服务器写入层被替换为占位符，会话记录可放心长期留存。

**验收标准：**

- [ ] denylist 初始清单定版并记录在本文件评论（至少覆盖：配对码、接入令牌、cookie 头值）
- [ ] 命中键的值整体替换为占位符；未命中键原样保留
- [ ] 单测覆盖每类 denylist 规则及未命中路径
- [ ] 实现注明设计取舍：打码发生在写入层，历史日志不受后续清单调整影响（有意为之）

## 评论

（评论与对话历史追加于此，新内容置于最前。）
