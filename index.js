/**
 * dsh-hi3d — Connect Hi3D to DeepSeek Harness via OAuth 2.0 (PKCE + DCR +
 * automatic refresh_token renewal) for personal-credits MCP (`agent.hi3d.ai/mcp`)
 * and optional Platform API key MCP (`mcp.hitem3d.ai/mcp`).
 *
 * Host integrations:
 * - `ctx.tools`: management tools (`hi3d_status`, `hi3d_login`, `hi3d_complete_login`,
 *   `hi3d_refresh`, `hi3d_logout`, `hi3d_sync_tools`, `hi3d_call`) + dynamically
 *   discovered Hi3D MCP 3D tools.
 * - `ctx.credentials`: persists OAuth grant under `dsh-hi3d/oauth` with serialized
 *   `modifyRecord` updates so concurrent refreshes never lose rotated tokens.
 * - `ctx.authorization` (optional): registers native OAuth flow for UI surfaces.
 * - `ctx.commands` (optional): registers `/hi3d` slash command for chat-driven auth.
 */
import { normalizeConfig } from './lib/config.js'
import { redactText } from './lib/redact.js'
import { createHi3dRoutes } from './lib/routes.js'
import { extractMcpText } from './lib/schema.js'
import { createHi3dManager } from './lib/session.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'dsh-hi3d'

/** Required DSH services; `authorization` and `commands` attach opportunistically. */
export const inject = ['tools', 'credentials']

const JSON_OBJECT_OUTPUT = {
  schema: {
    type: 'object',
    properties: {},
    additionalProperties: true,
  },
  render(_args, value) {
    return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
  },
}

/** Build the `/hi3d` command help text. */
function helpText() {
  return [
    'Hi3D 插件命令：',
    '- /hi3d status              查看授权状态、过期时间与已接入工具',
    '- /hi3d login               发起 OAuth 2.0 授权登录（自动 PKCE + DCR）',
    '- /hi3d callback <URL|code> 远程浏览器场景下粘贴回调 URL 或授权码完成登录',
    '- /hi3d cancel              取消进行中的授权等待',
    '- /hi3d refresh             立即使用 refresh_token 刷新访问令牌',
    '- /hi3d sync                重新连接 Hi3D MCP 并刷新 3D 工具列表',
    '- /hi3d tools               列出当前已注册的 Hi3D MCP 工具',
    '- /hi3d logout              吊销令牌、清除本地凭据并卸载动态工具',
  ].join('\n')
}

/** Format status snapshot cleanly for slash command output. */
function formatStatus(st) {
  const lines = [
    `Hi3D 状态: ${st.status}`,
    `个人积分 MCP: ${st.resourceUrl}`,
    `已登录: ${st.signedIn ? '是' : '否'}${st.hasRefreshToken ? '（支持自动续期）' : ''}`,
  ]
  if (st.expiresAt) {
    lines.push(`令牌过期时间: ${st.expiresAt}（剩余 ${st.expiresInSec} 秒）`)
  }
  if (st.scope) lines.push(`授权范围: ${st.scope}`)
  if (st.pendingLogin) {
    lines.push(`等待回调: ${st.pendingLogin.redirectUri}`)
  }
  if (st.platformApi.enabled) {
    lines.push(`开发者 API MCP: ${st.platformApi.configured ? '已配置 AK/SK' : `未配置（环境变量 ${st.platformApi.accessKeyRef} / ${st.platformApi.secretKeyRef}）`}`)
  }
  if (st.personalMcpError) lines.push(`个人 MCP 异常: ${st.personalMcpError}`)
  if (st.platformApi.error) lines.push(`开发者 MCP 异常: ${st.platformApi.error}`)
  if (st.lastError) lines.push(`最近错误: ${st.lastError}`)
  lines.push(`已注册动态工具数: ${st.tools.length}`)
  if (st.tools.length > 0) {
    for (const t of st.tools) {
      lines.push(`  - ${t.name} (${t.source}: ${t.rawName})`)
    }
  }
  return lines.join('\n')
}

/**
 * Cordis plugin entry point.
 * @param {any} ctx
 * @param {Record<string, unknown>} [rawConfig]
 */
export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig)
  const manager = createHi3dManager({ ctx, config })
  const logger = ctx.logger ?? { info() {}, warn() {}, error() {}, debug() {} }
  let disposed = false

  // 1. Register core management tools
  const coreTools = [
    {
      name: 'hi3d_status',
      description: 'Check Hi3D OAuth login status, token expiration, connected MCP servers, and registered 3D tools (never exposes secrets).',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      host: 'independent',
      output: JSON_OBJECT_OUTPUT,
      async execute() {
        return await manager.getStatus()
      },
    },
    {
      name: 'hi3d_login',
      description: 'Start Hi3D OAuth 2.0 login (PKCE + Dynamic Client Registration) for personal credits MCP (https://agent.hi3d.ai/mcp). Returns an authorization URL for the user to approve in a browser. If the browser is on another machine, pass the redirected URL or code to hi3d_complete_login.',
      parameters: {
        type: 'object',
        properties: {
          open_browser: {
            type: 'boolean',
            description: 'Attempt to open the authorization URL in a local browser (default from plugin config).',
          },
        },
        additionalProperties: false,
      },
      host: 'independent',
      output: JSON_OBJECT_OUTPUT,
      async execute(args, exec) {
        const started = await manager.startLogin({
          openBrowser: typeof args?.open_browser === 'boolean' ? args.open_browser : undefined,
          signal: exec?.signal,
        })
        return {
          status: 'authorizing',
          authorizeUrl: started.authorizeUrl,
          redirectUri: started.redirectUri,
          browserOpened: started.browserOpened,
          browserNote: started.browserNote,
          expiresInSec: started.expiresInSec,
          nextStep: 'Open authorizeUrl in your browser and approve Hi3D access. If your browser runs on another computer and redirects to an unreachable 127.0.0.1 URL, copy that URL and run `/hi3d callback <url>` (or call hi3d_complete_login).',
        }
      },
    },
    {
      name: 'hi3d_complete_login',
      description: 'Complete a pending Hi3D OAuth login using the callback URL or authorization code copied from the browser.',
      parameters: {
        type: 'object',
        properties: {
          callback: {
            type: 'string',
            description: 'Full redirected URL (http://127.0.0.1:<port>/callback?code=...&state=...) or raw authorization code.',
          },
        },
        required: ['callback'],
        additionalProperties: false,
      },
      host: 'independent',
      output: JSON_OBJECT_OUTPUT,
      async execute(args, exec) {
        return await manager.submitCallback(String(args?.callback ?? ''), { signal: exec?.signal })
      },
    },
    {
      name: 'hi3d_refresh',
      description: 'Force refresh the stored Hi3D OAuth access token using refresh_token and persist the rotated credentials.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      host: 'independent',
      output: JSON_OBJECT_OUTPUT,
      async execute(_args, exec) {
        const updated = await manager.refreshTokens({ force: true, signal: exec?.signal })
        return {
          status: 'refreshed',
          expiresAt: updated.expires_at ? new Date(updated.expires_at).toISOString() : null,
          hasRefreshToken: Boolean(updated.refresh_token),
          scope: updated.scope ?? null,
        }
      },
    },
    {
      name: 'hi3d_sync_tools',
      description: 'Reconnect to Hi3D MCP server(s), run tools/list, and refresh dynamically registered 3D tools.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      host: 'independent',
      output: JSON_OBJECT_OUTPUT,
      async execute(_args, exec) {
        return await manager.syncTools(exec?.signal)
      },
    },
    {
      name: 'hi3d_logout',
      description: 'Revoke Hi3D OAuth tokens (best-effort), delete local stored credentials, and remove dynamic Hi3D MCP tools.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      host: 'independent',
      output: JSON_OBJECT_OUTPUT,
      async execute() {
        return await manager.logout()
      },
    },
    {
      name: 'hi3d_call',
      description: 'Invoke a Hi3D MCP tool by raw tool name on either personal-credits OAuth MCP (source: "personal") or Platform API key MCP (source: "platform").',
      parameters: {
        type: 'object',
        properties: {
          tool: { type: 'string', description: 'Raw upstream MCP tool name returned by hi3d_sync_tools.' },
          arguments: { type: 'object', description: 'Tool arguments object.', additionalProperties: true },
          source: { type: 'string', enum: ['personal', 'platform'], description: 'Target Hi3D MCP endpoint (default: personal).' },
        },
        required: ['tool'],
        additionalProperties: false,
      },
      host: 'independent',
      timeoutMs: config.toolCallTimeoutMs,
      output: {
        schema: {
          type: 'object',
          properties: {
            source: { type: 'string' },
            tool: { type: 'string' },
            content: { type: 'array', items: {} },
            structuredContent: {},
          },
          required: ['source', 'tool', 'content'],
          additionalProperties: true,
        },
        render(_args, value) {
          const val = /** @type {any} */ (value)
          return [{ type: 'text', text: extractMcpText(val?.content, val?.tool ?? 'hi3d_call') }]
        },
      },
      async execute(args, exec) {
        return await manager.callRawTool({
          tool: String(args?.tool ?? ''),
          args: (args?.arguments && typeof args.arguments === 'object') ? args.arguments : {},
          source: args?.source === 'platform' ? 'platform' : 'personal',
          signal: exec?.signal,
        })
      },
    },
  ]

  for (const def of coreTools) {
    ctx.tools.register(def)
  }

  // 2. Register native DSH authorization flow when `ctx.authorization` is available
  ctx.inject(['authorization'], (authCtx) => {
    authCtx.authorization.registerFlow({
      key: manager.credentialKey,
      label: 'Hi3D (Personal Credits OAuth)',
      methods: [{ id: 'oauth', label: 'Sign in with Hi3D (Browser OAuth + PKCE)' }],
      async run(session) {
        const started = await manager.startLogin({
          signal: session.signal,
          commit: record => session.commit(record),
        })
        session.notify({
          message: '请在浏览器中打开下方链接授权 Hi3D 账户。若 DSH 运行在远程主机且回调页无法打开，请将跳转后的完整 URL 粘贴到下方输入框。',
          url: started.authorizeUrl,
        })

        const promptAbort = new AbortController()
        const onCancel = () => promptAbort.abort()
        session.signal?.addEventListener('abort', onCancel, { once: true })

        const manualPromise = session.prompt({
          kind: 'text',
          message: '如浏览器与 DSH 不在同一台机器，请粘贴回调 URL 或授权码（本机自动回调时无需填写）：',
          placeholder: `${started.redirectUri}?code=...&state=...`,
          signal: promptAbort.signal,
        }).then(async (value) => {
          return await manager.submitCallback(value, {
            commit: record => session.commit(record),
            signal: session.signal,
          })
        })
        // Prevent unhandled rejection when loopback callback wins the race and aborts the prompt.
        manualPromise.catch(() => {})

        try {
          await Promise.race([started.active.waitResult, manualPromise])
          promptAbort.abort()
        } catch (err) {
          promptAbort.abort()
          await manager.cancelLogin()
          throw err
        } finally {
          session.signal?.removeEventListener('abort', onCancel)
        }
      },
    })
  })

  // 3. Register `/hi3d` slash command when `ctx.commands` is available
  ctx.inject(['commands'], (cmdCtx) => {
    cmdCtx.commands.register({
      name: 'hi3d',
      description: '管理 Hi3D OAuth 自动续期登录与 3D MCP 工具同步',
      recordInput: false,
      input: { hint: 'status | login | callback <url|code> | refresh | sync | tools | cancel | logout' },
      async handler(invocation) {
        const raw = String(invocation.rawInput ?? '').trim()
        const [subRaw = 'status', ...rest] = raw.split(/\s+/)
        const sub = subRaw.toLowerCase()
        const arg = rest.join(' ').trim()
        try {
          if (sub === 'help' || sub === '-h' || sub === '--help') {
            return { kind: 'success', text: helpText() }
          }
          if (sub === 'status') {
            return { kind: 'success', text: formatStatus(await manager.getStatus()) }
          }
          if (sub === 'login') {
            const started = await manager.startLogin({ signal: invocation.signal })
            const lines = [
              '已发起 Hi3D OAuth 2.0 授权登录：',
              `授权链接: ${started.authorizeUrl}`,
              `回调地址: ${started.redirectUri}`,
              started.browserOpened
                ? '已尝试打开本机浏览器。'
                : `未自动打开浏览器（${started.browserNote ?? '手动打开'}），请复制上方授权链接在浏览器中打开。`,
              '如浏览器与 DSH 不在同一台机器，授权完成后请把地址栏里的回调 URL 粘贴执行：/hi3d callback <回调URL>',
            ]
            return { kind: 'success', text: lines.join('\n') }
          }
          if (sub === 'callback') {
            if (!arg) {
              return { kind: 'error', text: '用法：/hi3d callback <回调URL或授权码>' }
            }
            const res = await manager.submitCallback(arg, { signal: invocation.signal })
            return {
              kind: 'success',
              text: [
                'Hi3D 登录成功！凭据已保存至 dsh-credentials。',
                `支持自动续期: ${res.hasRefreshToken ? '是' : '否'}`,
                `过期时间: ${res.expiresAt ?? '未提供'}`,
                `已同步动态工具数: ${res.tools.length}`,
                ...(res.personalError ? [`MCP 同步提示: ${res.personalError}`] : []),
              ].join('\n'),
            }
          }
          if (sub === 'cancel') {
            const cancelled = await manager.cancelLogin()
            return { kind: 'success', text: cancelled ? '已取消进行中的 Hi3D 授权等待。' : '当前没有进行中的授权等待。' }
          }
          if (sub === 'refresh') {
            const updated = await manager.refreshTokens({ force: true, signal: invocation.signal })
            return {
              kind: 'success',
              text: `Hi3D 访问令牌已刷新。新过期时间: ${updated.expires_at ? new Date(updated.expires_at).toISOString() : '未提供'}`,
            }
          }
          if (sub === 'sync' || sub === 'tools') {
            const res = await manager.syncTools(invocation.signal)
            const lines = [`Hi3D 工具同步完成，共 ${res.tools.length} 个动态工具：`]
            for (const t of res.tools) lines.push(`- ${t.name} (${t.source}: ${t.rawName})`)
            if (res.personalError) lines.push(`个人 MCP 提示: ${res.personalError}`)
            if (res.platformError) lines.push(`开发者 MCP 提示: ${res.platformError}`)
            return { kind: 'success', text: lines.join('\n') }
          }
          if (sub === 'logout') {
            const res = await manager.logout()
            return {
              kind: 'success',
              text: `已退出 Hi3D 登录并清除本地凭据与动态工具（服务端吊销: ${res.revokedOnServer ? '成功' : '跳过/未确认'}）。`,
            }
          }
          return { kind: 'error', text: `未知子命令 "${sub}"。\n${helpText()}` }
        } catch (err) {
          return { kind: 'error', text: redactText(err) }
        }
      },
    })
  })

  // 3b. Register authenticated same-origin HTTP routes for the sidebar dashboard panel
  ctx.inject(['connection'], (connCtx) => {
    const routes = createHi3dRoutes({ manager, logger })
    const disposers = []
    for (const route of routes) {
      disposers.push(connCtx.connection.fetch.register(route))
    }
    connCtx.effect(() => () => {
      for (const dispose of disposers) {
        void Promise.resolve(dispose?.()).catch(() => {})
      }
    }, 'dsh-hi3d: api routes')
    logger.debug?.(`dsh-hi3d: registered ${routes.length} dashboard API routes`)
  })

  // 4. Optional startup auto-connect when saved grant or Platform AK/SK exists
  if (config.autoConnect) {
    queueMicrotask(async () => {
      if (disposed) return
      try {
        const res = await manager.syncTools()
        if (disposed) return
        if (res.tools.length > 0) {
          logger.info(`dsh-hi3d: auto-connected and registered ${res.tools.length} MCP tool(s)`)
        }
      } catch (err) {
        logger.debug?.(`dsh-hi3d: startup sync skipped: ${redactText(err)}`)
      }
    })
  }

  // 5. Clean disposal on unload
  ctx.effect(() => () => {
    disposed = true
    void manager.dispose()
  }, 'dsh-hi3d: cleanup')
}
