# dsh-hi3d 技术说明（Instructions）

本文面向维护者与高级用户，记录 `dsh-hi3d` 的机制、配置项、边界表、验证命令与代码结构。日常使用见 [README.md](./README.md)。

## 1. 工作机制

### 1.1 OAuth 2.0 发现与动态注册

1. 读取 RFC 9728 受保护资源元数据：`https://agent.hi3d.ai/.well-known/oauth-protected-resource/mcp`（兜底 `/.well-known/oauth-protected-resource`）。
2. 读取 RFC 8414 授权服务器元数据：`/.well-known/oauth-authorization-server`（兜底 `/.well-known/openid-configuration`）。
   - 2026-12-23 实测返回：
     - `issuer`: `https://agent.hi3d.ai`
     - `authorization_endpoint`: `https://www.hi3d.ai/authorize`
     - `token_endpoint`: `https://www.hi3d.ai/aigc/api/auth/mcp/token`
     - `registration_endpoint`: `https://www.hi3d.ai/aigc/api/auth/mcp/register`
     - `revocation_endpoint`: `https://www.hi3d.ai/aigc/api/auth/mcp/revoke`
     - `scopes_supported`: `["account:read", "generation:create", "task:read"]`
3. 启动本地回环 HTTP 服务（默认 `127.0.0.1:0/callback`），获取实际端口组成 `redirect_uri`。
4. 若未配置静态 `clientId`，调用 `registration_endpoint` 注册公开 PKCE 客户端（`token_endpoint_auth_method: "none"`）。
5. 生成 S256 `code_verifier` / `code_challenge` 与随机 `state`，构造授权 URL（含 RFC 8707 `resource` 参数）。
6. 监听本机回调，同时允许通过 `/hi3d callback <URL|code>` 或 `hi3d_complete_login` 手动提交。
7. 换取 token 后写入 `ctx.credentials` 的 `dsh-hi3d/oauth` 记录（`kind: 'grant'`）。

### 1.2 自动续期与并发控制

- 每次向 `agent.hi3d.ai/mcp` 发送请求前检查 `Date.now() >= expires_at - refreshSkewMs`（默认提前 120 秒）。
- 进程内通过 `inflightRefresh` 合并并发刷新；跨进程通过 `ctx.credentials.modifyRecord()` 串行读写并再次检查最新记录，避免轮换型 `refresh_token` 被覆盖。
- 若服务器返回 HTTP `401`，触发一次强制刷新并重放请求；若刷新返回 `invalid_grant` 或缺少 `refresh_token`，状态切换为 `expired` 并提示重新执行 `/hi3d login`。
- 刷新请求默认不发送 `scope` 参数（遵循 RFC 6749 §6，复用原授权范围）。

### 1.3 MCP Streamable HTTP 协议实现

- 协议版本：`2025-03-26`，握手发送 `initialize` + `notifications/initialized`。
- 响应解析：同时支持 `application/json` 与 `text/event-stream`（多行 `data:` 帧按 `id` 匹配）。
- 会话恢复：自动携带 `Mcp-Session-Id`；若服务端返回 HTTP `404` 且存在会话 ID，自动重置并重新 `initialize` 一次。
- 工具注册：对远端 `inputSchema` 执行安全清洗（移除不受支持关键字、处理 `anyOf`/`type` 的 `null` 联合、剔除悬空 `required` 字段）；工具名按 `[A-Za-z0-9_-]{1,64}` 归一化并在有损或超长时附加 SHA-256 前 12 位哈希。
- 输出契约：严格遵循 DSH `0.3.0-rc.4` 的 `ToolOutputDefinition`（含 `schema` 与 `render`）。

### 1.4 侧边栏面板与同源 API（v0.2.0）

- `client.js` 为零构建脚本，通过 `window.__ModuleLoader__.load` 加载，注册三个插槽：
  - `sidebar.panellist`（`id: 'dsh-hi3d'`）：左侧栏入口图标与标签。
  - `sidebar.panellist.trailing`（`id: 'dsh-hi3d'`）：不可交互的积分简写徽章 / 登录状态圆点。
  - `main`（`key: 'dsh-hi3d'`）：独立主视图仪表盘（4 个 Tab）。
- `lib/routes.js` 通过 `ctx.connection.fetch.register()` 挂载 `/api/dsh-hi3d/*` 同源接口（`overview`、`status`、`balance`、`capabilities`、`tasks`、`task`、`quote`、`login`、`callback`、`cancel`、`refresh`、`sync`、`logout`）。
- 安全不变量：所有 OAuth token / `refresh_token` / AK+SK 始终留在 Host 进程；`/api/dsh-hi3d/quote` 仅白名单放行 6 个免费 `quote_*` 工具，严禁通过 HTTP 暴露 `create_*` 扣费接口；前端对外链与缩略图均做 `http:` / `https:` 协议白名单校验。

## 2. 配置项

在 `cordis.patch.yml` 的 `dsh-hi3d` 行下通过 `config:` 传入：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `resourceUrl` | `https://agent.hi3d.ai/mcp` | 个人积分 MCP 地址 |
| `authServerUrl` | `https://agent.hi3d.ai` | OAuth 授权服务器兜底地址 |
| `callbackHost` | `127.0.0.1` | 回调监听主机（仅允许回环地址） |
| `callbackPort` | `0` | 回调监听端口，`0` 为自动分配 |
| `callbackPath` | `/callback` | 回调路径 |
| `clientName` | `DeepSeek Harness (dsh-hi3d)` | DCR 注册时提交的客户端名称 |
| `clientId` | `""` | 若填写则跳过 DCR 直接使用静态 `client_id` |
| `scopes` | `["account:read","generation:create","task:read"]` | OAuth 请求权限范围 |
| `includeResourceParam` | `true` | 是否在 authorize/token 请求携带 RFC 8707 `resource` |
| `toolPrefix` | `hi3d` | 动态注册工具前缀（平台版为 `<prefix>_api`） |
| `autoConnect` | `true` | 启动时若存在凭据则自动同步工具 |
| `openBrowser` | `false` | 发起登录时是否尝试调用系统浏览器 |
| `requestTimeoutMs` | `30000` | OAuth 与普通 MCP 请求超时（毫秒） |
| `toolCallTimeoutMs` | `120000` | 3D 工具调用超时（毫秒） |
| `loginTimeoutMs` | `300000` | 等待 OAuth 回调超时（毫秒） |
| `refreshSkewMs` | `120000` | 提前刷新访问令牌的时间窗（毫秒） |
| `allowInsecureLoopbackHttp` | `true` | 是否仅对回环测试地址允许 `http://` |
| `enablePlatformMcp` | `true` | 检测到 AK/SK 引用时是否同步开发者平台 MCP |
| `platformMcpUrl` | `https://mcp.hitem3d.ai/mcp` | 开发者平台 MCP 地址 |
| `platformAccessKeyRef` | `HI3D_ACCESS_KEY` | 开发者 Access Key 凭据引用名 |
| `platformSecretKeyRef` | `HI3D_SECRET_KEY` | 开发者 Secret Key 凭据引用名 |

## 3. 边界表

| 场景 | 当前行为 | 备注 |
| --- | --- | --- |
| 网页内置 `GPT-6 Astra` Agent | 不支持 | 未经官方 API/MCP 开放，不做逆向反代 |
| 2D 文生图与编辑模型 | 已支持（实测同步） | `agent.hi3d.ai/mcp` 提供 `quote_image_generation` / `create_image_generation` |
| 首次 OAuth 登录与同意页 | 需用户浏览器操作 | 不可自动化跳过验证码或授权确认 |
| 真实 OAuth 授权与 `refresh_token` 续期 | 已验证（2026-12-23） | 访问令牌有效期约 1 小时，调用 `hi3d_refresh` 实测成功 |
| 远程主机无浏览器 / 回调无法直达 | 支持 `/hi3d callback <URL|code>` | `state` 若存在必须通过 `timingSafeEqual` 校验 |
| `openBrowser: true` 且无 `DISPLAY`/`WAYLAND_DISPLAY` | 安全跳过并返回原因 | 不会导致登录流程报错中断 |
| 并发刷新同一 `refresh_token` | 进程内合流 + `modifyRecord` 串行 | 防止覆盖已轮换令牌 |
| `access_token` 提前过期 | 自动用 `refresh_token` 续期 | 默认提前 120 秒 |
| 上游返回 HTTP `401` | 最多强制刷新并重试 1 次 | 避免死循环 |
| 上游 MCP 会话返回 HTTP `404` | 自动重新 `initialize` 并重试 1 次 | 保持长会话可用 |
| 真实扣费生成调用 | 尚未验证 | 仅实测了只读接口 `get_capabilities` / `get_balance` |
| macOS / Windows 浏览器唤起 | 尚未验证 | 代码已实现分支，未在对应系统实机测试 |
| 异常与工具输出中的凭据 | 自动脱敏为 `[redacted]` | 覆盖 Bearer/Basic/query/JSON 密钥字段 |

## 4. 验证命令

```bash
# 1. 运行全部单元与集成测试（使用临时目录中的假夹具）
cd /home/sgyy/workspace/plugins/dsh-hi3d
DSH_HI3D_TEST_TMP=/home/sgyy/workspace/temp/dsh-hi3d npm test

# 2. 校验 DSH 0.3.0-rc.4 工具输出 JSON Schema 兼容性
node --input-type=module -e "
import { assertSupportedJsonSchema } from '/usr/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-tools/lib/index.js';
import { apply } from './index.js';
const tools = new Map();
apply({
  logger: { info(){}, warn(){}, error(){}, debug(){} },
  credentials: { async readRecord(){}, async describeRecord(){ return { configured:false, writable:true }; }, async modifyRecord(){}, async deleteRecord(){}, async resolve(){} },
  tools: { register(d) { tools.set(d.name, d); return () => tools.delete(d.name); } },
  inject() {},
  effect(fn) { return fn(); },
}, { autoConnect: false });
for (const [name, def] of tools) {
  assertSupportedJsonSchema(def.output.schema);
  console.log('schema OK:', name);
}
"

# 3. 校验 DSH profile 配置回归
dsh --profile web --dump-config >/dev/null && echo "config OK"
```

## 5. 代码结构

```text
dsh-hi3d/
├── index.js                  # Cordis 插件入口：核心工具、authorization flow、/hi3d 命令
├── lib/
│   ├── config.js             # 默认配置、回环/HTTPS 校验与规范化
│   ├── redact.js             # 密钥与 URL 敏感参数脱敏
│   ├── schema.js             # 工具名归一化、JSON Schema 清洗、MCP 内容文本投影
│   ├── oauth.js              # RFC 9728/8414 发现、DCR、PKCE、回调服务、换票/刷新/吊销
│   ├── mcp.js                # 零依赖 Streamable HTTP MCP 客户端（JSON/SSE/重试）
│   ├── store.js              # ctx.credentials 适配器（modifyRecord 串行读写）
│   ├── routes.js             # /api/dsh-hi3d/* 同源 API 路由（只读查询与授权生命周期）
│   └── session.js            # Hi3dManager 状态机与动态工具生命周期
├── client.js                 # 零构建侧边栏入口、角标与主仪表盘面板
├── test/
│   ├── oauth.test.mjs
│   ├── mcp.test.mjs
│   ├── schema-and-store.test.mjs
│   ├── routes.test.mjs
│   └── plugin.test.mjs
├── locale/
│   ├── zh.json
│   └── en.json
├── cordis.patch.yml          # DSH loader patch
├── icon.svg
├── package.json
├── README.md / README.en.md
├── Instructions.md / Instructions.en.md
└── LICENSE
```
