# dsh-hi3d

**通过 OAuth 2.0（PKCE + 动态注册 + 自动续期）把 Hi3D 3D 生成 MCP 接入 DeepSeek Harness。**

> 当前版本：`0.2.0` ｜ 已验证平台：Linux x64（Node.js `v24.22.3`、DSH `0.3.0-rc.4`）｜ macOS / Windows 尚未验证

---

## 简介与作用

DSH 内置的 MCP 客户端当前不支持 OAuth 登录，直接连接 Hi3D 个人积分 MCP（`https://agent.hi3d.ai/mcp`）会持续返回 `401`。`dsh-hi3d` 补齐了 OAuth 2.0 授权流程、令牌安全持久化与自动续期，并在登录后自动同步 Hi3D 远端 3D 工具；如同时配置了平台 AK/SK，也可接入开发者 API MCP（`https://mcp.hitem3d.ai/mcp`）。

- **接入前**：直接配 `https://agent.hi3d.ai/mcp` → 启动报 `401` 反复重连，无法使用网页端个人积分。
- **接入后**：执行 `/hi3d login` 点一次浏览器授权 → 插件保存 `grant` 记录并在到期前或遇到 `401` 时自动用 `refresh_token` 续期 → 远端 3D 工具自动注册到 `ctx.tools`。

核心能力：

1. **OAuth 2.0 + PKCE（S256）+ 动态客户端注册（DCR）**：自动发现 Hi3D 元数据并注册公开客户端，无需手动申请 OAuth Client Secret。
2. **自动续期与并发安全**：令牌存储在 `ctx.credentials`（键 `dsh-hi3d/oauth`），通过 `modifyRecord` 串行更新，防止多进程刷新丢失轮换后的 `refresh_token`。
3. **本机自动回调 + 远程手动粘贴双模式**：本机浏览器自动完成回调；若 DSH 跑在远程主机，可用 `/hi3d callback <回调URL>` 粘贴完成登录。
4. **零依赖 Streamable HTTP MCP 客户端**：支持 JSON 与 SSE 响应、`Mcp-Session-Id` 会话保持、分页 `tools/list`、`404` 自动重建会话与 `401` 自动刷新重试。
5. **可选开发者平台 AK/SK 双通道**：配置 `HI3D_ACCESS_KEY` / `HI3D_SECRET_KEY` 后，同步挂载 `hi3d_api_*` 工具以使用平台端独有能力（如贴图、刺绣）。
6. **侧边栏状态面板**：左侧栏新增 **Hi3D** 入口（带积分余额/登录态角标），一页查看登录态、积分余额、免费报价试算、工具与模型能力速查、近期 MCP 任务与单 `task_id` 下载链接刷新。

---

## 适用场景

- 想直接复用 `hi3d.ai` 网页端账号与个人积分，在 DSH 对话中调用 Hi3D 3D 工具。
- 在无桌面的 Linux 服务器上运行 DSH Web，通过远程浏览器完成一次 OAuth 授权后长期自动续期使用。
- 需要统一管理 Hi3D 登录状态、刷新令牌、吊销退出与工具重同步（`/hi3d` 命令与 `hi3d_*` 管理工具）。
- 同时拥有 `platform.hi3d.ai` 开发者 API 积分，希望在同一个插件里调用个人积分与平台 API 两个 MCP 端点。

---

## 如何安装和使用

### 安装

方式 A（DSH 插件面板）：在 Plugins 面板中输入本机路径 `/home/sgyy/workspace/plugins/dsh-hi3d` 或 GitHub 仓库地址进行安装。

方式 B（`plugin_manager` 工具 / CLI）：

```bash
dsh plugin install /home/sgyy/workspace/plugins/dsh-hi3d
```

> 安装后请重载插件或重启 DSH，再进行下一步验证。

### 验证（无需真实账号与积分）

在插件目录运行单元测试（全部使用假凭据与模拟 OAuth/MCP 响应，不消耗积分）：

```bash
cd /home/sgyy/workspace/plugins/dsh-hi3d
npm test
```

检查当前 profile 配置回归（退出码应为 `0`）：

```bash
dsh --profile web --dump-config >/dev/null && echo "config OK"
```

### 日常使用

点击左侧栏 **Hi3D** 入口即可打开可视化状态面板：
- **概览与登录**：查看登录状态、授权范围、令牌倒计时、发起 OAuth 授权、粘贴远程回调 URL、立即续期、同步工具、退出登录、常用对话指令模板与主站快捷链接。
- **积分与报价**：查看当前可用积分、固定单价表与只读**免费报价试算器**（绝不调用扣费接口）。
- **工具与能力**：按分类筛选和搜索已同步工具，查看 2D/3D 模型清单、参数映射与大小限制。
- **资产与任务**：查看近期 MCP 任务、按 `task_id` 查询并免费刷新下载链接，并提供主站资产库直达入口。

在 DSH 对话框中输入斜杠命令：

```text
/hi3d status                  # 查看登录状态、过期时间与已注册工具
/hi3d login                   # 发起 OAuth 2.0 授权并获取授权链接
/hi3d callback <URL或code>    # 远程浏览器无法访问 127.0.0.1 时粘贴回调 URL 完成登录
/hi3d refresh                 # 立即手动刷新 access_token
/hi3d sync                    # 重新连接 MCP 并同步远端 3D 工具列表
/hi3d logout                  # 尝试吊销令牌、删除本地凭据并卸载动态工具
```

也可直接让模型调用内置管理工具：`hi3d_status`、`hi3d_login`、`hi3d_complete_login`、`hi3d_refresh`、`hi3d_sync_tools`、`hi3d_logout`、`hi3d_call`。

### 卸载

在 Plugins 面板卸载 `dsh-hi3d`，或先执行 `/hi3d logout` 清理 `dsh-hi3d/oauth` 凭据记录后再卸载。

---

## 依赖和环境

- **Node.js**：`>=22.19.0 || >=24.0.0`（已验证 `v24.22.3`）
- **DeepSeek Harness**：`>=0.3.0-rc.4 <0.4.0`（已验证 `0.3.0-rc.4`）
- **运行时 npm 依赖**：无（纯 Node 标准库 ESM 实现）
- **宿主服务**：必需 `tools`、`credentials`；可选 `authorization`、`commands`
- **平台验证范围**：Linux x64 已通过单元测试、schema 校验、配置回归及 Hi3D 真实 OAuth 元数据/DCR 探测；macOS 与 Windows 尚未验证
- **可选凭据**：如需启用开发者平台 MCP，请通过环境变量或 DSH 凭据存储提供 `HI3D_ACCESS_KEY` 与 `HI3D_SECRET_KEY`（假示例：`HI3D_ACCESS_KEY=ak_demo_xxx`、`HI3D_SECRET_KEY=sk_demo_yyy`）

---

## 边界和限制

- **不接入网页内置聊天模型**：`hi3d.ai` 的 `GPT-6 Astra` Agent 未通过官方 API/MCP 开放；本插件不反代任何网页私有接口。
- **2D 生图已通过官方 MCP 实测可用**：授权 `agent.hi3d.ai/mcp` 后，实测返回 `quote_image_generation` / `create_image_generation` 工具（支持 `Nano-Banana 2`、`Nano-Banana-Pro`、`Seedream v5.5`、`GPT Image 2.6 Flare`、`GPT Image 2.6 Sunburst`）。
- **不跳过首次人工授权**：OAuth 首次登录与同意页仍需你本人在浏览器中完成；插件只负责之后的自动续期。
- **仅接入 MCP 协议工具**：若某个能力仅存在于网页工作台而未出现在 `agent.hi3d.ai/mcp` 或 `mcp.hitem3d.ai/mcp` 的 `tools/list` 中，则不会自动出现。
- **尚未验证项目**：真实扣费生成调用、长期 `refresh_token` 过期周期、macOS / Windows 平台浏览器自动拉起尚未实测。
- **逃生口**：若某个新工具未能自动注册，可直接用 `hi3d_call` 按原始工具名调用；也可在 `cordis.patch.yml` 中按需调整 `enablePlatformMcp` 或 `autoConnect`。

完整边界表、配置项与内部机制见 [Instructions.md](./Instructions.md)（英文：[Instructions.en.md](./Instructions.en.md)）。

---

## 性能与安全

- **实测数据**：21 项单元测试全部通过，总耗时约 `657 ms`；实时 OAuth 元数据发现与 DCR 探测返回 HTTP `200` 并成功签发公开 `client_id`（`token_endpoint_auth_method: "none"`），零积分消耗。
- **失败策略**：回调服务器仅绑定回环地址（默认 `127.0.0.1`），拒绝非回环 `callbackHost`；严格校验证书协议（仅允许 `https://` 或测试用回环 `http://`）；使用 `timingSafeEqual` 校验 OAuth `state`；遇到 `401` 最多自动刷新重试一次；遇到 `404` 会话失效最多自动重建会话一次。
- **密钥处理**：令牌仅写入 DSH `ctx.credentials`；所有报错、日志、工具返回值和 URL 展示均自动脱敏 `access_token`、`refresh_token`、`code`、`Bearer`/`Basic` 头；打开浏览器使用 `execFile` 而非 shell 拼接。

---

## 注意事项

- **升级插件**：升级后请重载插件或重启 DSH；已保存的 `dsh-hi3d/oauth` 记录会保留，无需重新登录。
- **凭据轮换与退出**：若在 Hi3D 官网修改密码或撤销授权，执行 `/hi3d logout` 后再 `/hi3d login` 重新授权。
- **远程 DSH Web 场景**：浏览器打开 `http://127.0.0.1:<port>/callback?...` 显示无法访问时，不要刷新，直接复制地址栏完整 URL 执行 `/hi3d callback <URL>` 即可。
- **与其它插件配合**：如同时安装了 `dsh-secret-redaction`，双方不会冲突；如同时用 `@deepseek-ai/dsh-mcp-client` 手动配置了 `mcp.hitem3d.ai/mcp`，建议将本插件 `enablePlatformMcp` 设为 `false` 避免重复注册。
- **测试数据**：本仓库所有测试仅使用假凭据夹具，严禁将真实 AK/SK 或 token 提交到仓库或贴入对话。

---

## 感谢

- 感谢 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供的 `ctx.credentials`、`ctx.authorization`、`ctx.tools` 与 `ctx.commands` 能力接缝。
- 感谢 [Hi3D](https://www.hi3d.ai/) 开放标准化的 OAuth 2.0 个人积分 MCP（`https://agent.hi3d.ai/mcp`）与开发者 API 文档（[docs.hi3d.ai](https://docs.hi3d.ai/)）。

---

## 开源许可

本项目采用 [MIT](./LICENSE) 许可协议开源。
