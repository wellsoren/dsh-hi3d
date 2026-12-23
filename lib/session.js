/**
 * Hi3D OAuth session & MCP tool lifecycle manager.
 * Coordinates:
 * - Single-flight OAuth PKCE + DCR interactive login (loopback + manual paste fallback)
 * - Serialized single-flight refresh_token renewal via `ctx.credentials.modifyRecord`
 * - Dynamic discovery and registration of personal-credits MCP tools (`agent.hi3d.ai/mcp`)
 * - Optional Platform API key MCP tool sync (`mcp.hitem3d.ai/mcp`) when AK/SK refs are set
 * - Clean disposal and complete secret redaction
 */
import { createMcpClient } from './mcp.js'
import {
  OAuthError,
  buildAuthorizeUrl,
  createPkceChallenge,
  discoverOAuthMetadata,
  exchangeAuthorizationCode,
  openBrowserUrl,
  parseCallbackInput,
  refreshAccessToken,
  registerDynamicClient,
  revokeToken,
  startLoopbackCallbackServer,
} from './oauth.js'
import { redactText, safeUrl } from './redact.js'
import { extractMcpText, normalizeToolName, sanitizeInputSchema } from './schema.js'
import { createGrantStore } from './store.js'

/**
 * Create the Hi3D manager coordinating OAuth, MCP, and dynamic DSH tools.
 * @param {{
 *   ctx: any,
 *   config: ReturnType<import('./config.js').normalizeConfig>,
 *   fetchImpl?: typeof fetch,
 *   openBrowserImpl?: (url: string) => Promise<{ opened: boolean, reason?: string }>,
 * }} deps
 */
export function createHi3dManager({ ctx, config, fetchImpl = fetch, openBrowserImpl = openBrowserUrl }) {
  const logger = ctx.logger ?? { info() {}, warn() {}, error() {}, debug() {} }
  const store = createGrantStore(ctx.credentials)

  /** @type {'unconfigured' | 'authorizing' | 'authorized' | 'expired' | 'error'} */
  let authStatus = 'unconfigured'
  let lastError = undefined
  let lastRefreshedAt = undefined
  let lastSyncedAt = undefined
  let cachedMetadata = undefined
  /** @type {{ data: any, fetchedAt: number } | undefined} */
  let cachedAccount = undefined
  /** @type {{ data: any, fetchedAt: number } | undefined} */
  let cachedCapabilities = undefined
  /** @type {Promise<any> | undefined} */
  let inflightRefresh = undefined
  /** @type {any} */
  let pendingLogin = undefined

  /** @type {Map<string, { rawName: string, source: 'personal' | 'platform', dispose: () => void }>} */
  const dynamicTools = new Map()
  /** @type {Array<{ name: string, description?: string, source: 'personal' | 'platform' }>} */
  let discoveredMeta = []
  let personalMcpError = undefined
  let platformMcpError = undefined

  /** Obtain OAuth server metadata (cached for process lifetime). */
  async function getMetadata(signal) {
    if (cachedMetadata) return cachedMetadata
    cachedMetadata = await discoverOAuthMetadata(config, fetchImpl, signal)
    return cachedMetadata
  }

  /**
   * Check whether a grant's access token is expired or within the refresh skew window.
   * @param {any} grant
   * @returns {boolean}
   */
  function isExpiring(grant) {
    if (!grant || typeof grant.expires_at !== 'number') return false
    return Date.now() >= grant.expires_at - config.refreshSkewMs
  }

  /**
   * Perform serialized single-flight token refresh (in-process + `modifyRecord`).
   * @param {{ force?: boolean, signal?: AbortSignal }} [opts]
   */
  async function refreshTokens({ force = false, signal } = {}) {
    if (inflightRefresh) return await inflightRefresh
    inflightRefresh = (async () => {
      const current = await store.read()
      if (!current) {
        authStatus = 'unconfigured'
        throw new OAuthError('Not signed in to Hi3D. Run /hi3d login first.', 'OAUTH_NOT_SIGNED_IN')
      }
      if (!force && !isExpiring(current)) {
        authStatus = 'authorized'
        return current
      }
      if (!current.refresh_token) {
        authStatus = 'expired'
        throw new OAuthError('Hi3D access token expired and no refresh_token is available. Please run /hi3d login.', 'OAUTH_NO_REFRESH_TOKEN')
      }
      const meta = await getMetadata(signal).catch(() => undefined)
      const tokenEndpoint = current.token_endpoint || meta?.token_endpoint
      if (!tokenEndpoint) {
        throw new OAuthError('Cannot refresh token: missing token_endpoint metadata', 'OAUTH_DISCOVERY_FAILED')
      }

      const updated = await store.modify(async (latest) => {
        if (!latest) return undefined
        // Another process may have already rotated & refreshed the token while waiting for the lock.
        if (!force && !isExpiring(latest) && latest.access_token !== current.access_token) {
          return undefined
        }
        const rt = latest.refresh_token
        if (!rt) {
          throw new OAuthError('Missing refresh_token during renewal', 'OAUTH_NO_REFRESH_TOKEN')
        }
        const refreshed = await refreshAccessToken(
          latest.token_endpoint || tokenEndpoint,
          {
            clientId: latest.client_id || config.clientId,
            refreshToken: rt,
            resourceUrl: config.resourceUrl,
            includeResourceParam: config.includeResourceParam,
            timeoutMs: config.requestTimeoutMs,
          },
          fetchImpl,
          signal,
        )
        return {
          ...latest,
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token ?? rt,
          token_type: refreshed.token_type ?? latest.token_type ?? 'Bearer',
          scope: refreshed.scope ?? latest.scope,
          expires_at: refreshed.expires_at,
          obtained_at: refreshed.obtained_at,
        }
      })

      if (!updated) {
        authStatus = 'unconfigured'
        throw new OAuthError('Credential record disappeared during token refresh', 'OAUTH_NOT_SIGNED_IN')
      }
      authStatus = 'authorized'
      lastError = undefined
      lastRefreshedAt = new Date().toISOString()
      return updated
    })()

    try {
      return await inflightRefresh
    } catch (err) {
      lastError = redactText(err)
      if (err instanceof OAuthError && (err.code === 'OAUTH_INVALID_GRANT' || err.code === 'OAUTH_NO_REFRESH_TOKEN')) {
        authStatus = 'expired'
      } else {
        authStatus = 'error'
      }
      throw err
    } finally {
      inflightRefresh = undefined
    }
  }

  /**
   * Ensure a usable access token exists, refreshing automatically if expiring.
   */
  async function getValidGrant(signal) {
    const grant = await store.read()
    if (!grant) {
      authStatus = 'unconfigured'
      return undefined
    }
    if (isExpiring(grant)) {
      return await refreshTokens({ force: false, signal })
    }
    authStatus = 'authorized'
    return grant
  }

  // Personal credits MCP client (OAuth Bearer + automatic refresh on 401)
  const personalClient = createMcpClient({
    url: config.resourceUrl,
    clientName: 'dsh-hi3d',
    clientVersion: '0.1.0',
    fetchImpl,
    requestTimeoutMs: config.requestTimeoutMs,
    toolCallTimeoutMs: config.toolCallTimeoutMs,
    getAuthHeader: async () => {
      const grant = await getValidGrant()
      if (!grant) return undefined
      const secrets = [grant.access_token]
      if (grant.refresh_token) secrets.push(grant.refresh_token)
      return {
        header: `${grant.token_type || 'Bearer'} ${grant.access_token}`,
        secrets,
      }
    },
    onUnauthorized: async () => {
      try {
        await refreshTokens({ force: true })
        return true
      } catch (err) {
        logger.warn(`dsh-hi3d: automatic token refresh after 401 failed: ${redactText(err)}`)
        return false
      }
    },
  })

  // Optional Platform API key MCP client (Basic AK:SK)
  const platformClient = createMcpClient({
    url: config.platformMcpUrl,
    clientName: 'dsh-hi3d-platform',
    clientVersion: '0.1.0',
    fetchImpl,
    requestTimeoutMs: config.requestTimeoutMs,
    toolCallTimeoutMs: config.toolCallTimeoutMs,
    getAuthHeader: async () => {
      if (!config.enablePlatformMcp) return undefined
      const basic = await store.resolvePlatformBasicAuth(config.platformAccessKeyRef, config.platformSecretKeyRef)
      if (!basic) return undefined
      return { header: basic.header, secrets: basic.secrets }
    },
  })

  /** Remove all dynamically registered Hi3D MCP tools. */
  function clearDynamicTools() {
    for (const entry of dynamicTools.values()) {
      try {
        entry.dispose()
      } catch {
        // ignore dispose errors on teardown
      }
    }
    dynamicTools.clear()
    discoveredMeta = []
  }

  /**
   * Build a ToolDefinition wrapping an upstream MCP tool call.
   * Matches DSH 0.3.0-rc.4 mandatory `output` schema contract.
   */
  function wrapMcpTool(publicName, rawName, description, inputSchema, source) {
    const client = source === 'platform' ? platformClient : personalClient
    const sourceLabel = source === 'platform' ? 'Hi3D Platform API' : 'Hi3D Personal Credits'
    return {
      name: publicName,
      description: `[${sourceLabel}] ${description || rawName}`,
      parameters: sanitizeInputSchema(inputSchema),
      host: 'independent',
      timeoutMs: config.toolCallTimeoutMs,
      output: {
        schema: {
          type: 'object',
          properties: {
            content: { type: 'array', items: {} },
            structuredContent: {},
          },
          required: ['content'],
          additionalProperties: true,
        },
        render(_args, value) {
          const val = /** @type {any} */ (value)
          return [{ type: 'text', text: extractMcpText(val?.content, publicName) }]
        },
      },
      async execute(args, exec) {
        const result = await client.callTool(rawName, /** @type {any} */ (args) ?? {}, exec?.signal)
        const content = Array.isArray(result?.content) ? result.content : [{ type: 'text', text: JSON.stringify(result ?? null) }]
        if (result?.isError === true) {
          throw new Error(redactText(extractMcpText(content, publicName)))
        }
        /** @type {Record<string, unknown>} */
        const canonical = { content }
        if (result?.structuredContent !== undefined) {
          canonical.structuredContent = result.structuredContent
        }
        return canonical
      },
    }
  }

  /**
   * Discover tools from connected MCP server(s) and swap registered tools atomically.
   */
  async function syncTools(signal) {
    /** @type {Array<{ publicName: string, rawName: string, description: string, inputSchema: unknown, source: 'personal' | 'platform' }>} */
    const collected = []
    personalMcpError = undefined
    platformMcpError = undefined

    const grant = await store.read()
    if (grant) {
      try {
        await getValidGrant(signal)
        const tools = await personalClient.listTools(signal)
        for (const t of tools) {
          collected.push({
            publicName: normalizeToolName(config.toolPrefix, t.name),
            rawName: t.name,
            description: t.description || '',
            inputSchema: t.inputSchema,
            source: 'personal',
          })
        }
        authStatus = 'authorized'
        lastError = undefined
      } catch (err) {
        personalMcpError = redactText(err)
        logger.warn(`dsh-hi3d: personal MCP sync failed: ${personalMcpError}`)
      }
    } else {
      personalClient.reset()
    }

    if (config.enablePlatformMcp) {
      const basic = await store.resolvePlatformBasicAuth(config.platformAccessKeyRef, config.platformSecretKeyRef)
      if (basic) {
        try {
          const tools = await platformClient.listTools(signal)
          const prefix = `${config.toolPrefix}_api`
          for (const t of tools) {
            collected.push({
              publicName: normalizeToolName(prefix, t.name),
              rawName: t.name,
              description: t.description || '',
              inputSchema: t.inputSchema,
              source: 'platform',
            })
          }
        } catch (err) {
          platformMcpError = redactText(err, basic.secrets)
          logger.warn(`dsh-hi3d: platform MCP sync failed: ${platformMcpError}`)
        }
      } else {
        platformClient.reset()
      }
    }

    // Deduplicate public names defensively
    const unique = new Map()
    for (const item of collected) {
      if (!unique.has(item.publicName)) unique.set(item.publicName, item)
    }

    clearDynamicTools()
    for (const item of unique.values()) {
      const def = wrapMcpTool(item.publicName, item.rawName, item.description, item.inputSchema, item.source)
      try {
        const dispose = ctx.tools.register(def)
        dynamicTools.set(item.publicName, { rawName: item.rawName, source: item.source, dispose })
        discoveredMeta.push({ name: item.publicName, rawName: item.rawName, description: item.description, source: item.source })
      } catch (err) {
        logger.warn(`dsh-hi3d: failed to register tool ${item.publicName}: ${redactText(err)}`)
      }
    }

    lastSyncedAt = new Date().toISOString()
    return {
      tools: [...discoveredMeta],
      personalError: personalMcpError,
      platformError: platformMcpError,
    }
  }

  /** Cancel any in-flight interactive login attempt. */
  async function cancelLogin() {
    if (!pendingLogin) return false
    const active = pendingLogin
    pendingLogin = undefined
    if (authStatus === 'authorizing') {
      const grant = await store.read()
      authStatus = grant ? 'authorized' : 'unconfigured'
    }
    await active.server.close()
    return true
  }

  /**
   * Finish a pending OAuth login using an authorization code (from loopback or manual paste).
   * @param {string} code
   * @param {{ commit?: (record: any) => Promise<void>, signal?: AbortSignal }} [opts]
   */
  async function finalizeLogin(active, code, opts = {}) {
    if (active.completed) {
      return await active.completionPromise
    }
    active.completed = true
    active.completionPromise = (async () => {
      try {
        const tokenData = await exchangeAuthorizationCode(
          active.meta.token_endpoint,
          {
            clientId: active.clientId,
            code,
            redirectUri: active.redirectUri,
            codeVerifier: active.codeVerifier,
            resourceUrl: config.resourceUrl,
            includeResourceParam: config.includeResourceParam,
            timeoutMs: config.requestTimeoutMs,
          },
          fetchImpl,
          opts.signal,
        )
        const grant = {
          type: 'oauth',
          issuer: active.meta.issuer,
          resource: config.resourceUrl,
          client_id: active.clientId,
          redirect_uri: active.redirectUri,
          token_endpoint: active.meta.token_endpoint,
          revocation_endpoint: active.meta.revocation_endpoint,
          access_token: tokenData.access_token,
          refresh_token: tokenData.refresh_token,
          token_type: tokenData.token_type,
          scope: tokenData.scope ?? config.scopes.join(' '),
          expires_at: tokenData.expires_at,
          obtained_at: tokenData.obtained_at,
        }
        if (typeof opts.commit === 'function') {
          await opts.commit({ kind: 'grant', payload: grant })
        } else {
          await store.write(grant)
        }
        authStatus = 'authorized'
        lastError = undefined
        personalClient.reset()
        const syncResult = await syncTools(opts.signal)
        return {
          status: 'authorized',
          issuer: grant.issuer,
          scope: grant.scope,
          expiresAt: grant.expires_at ? new Date(grant.expires_at).toISOString() : null,
          hasRefreshToken: Boolean(grant.refresh_token),
          tools: syncResult.tools,
          personalError: syncResult.personalError,
        }
      } finally {
        if (pendingLogin === active) pendingLogin = undefined
        await active.server.close()
      }
    })()
    return await active.completionPromise
  }

  /**
   * Begin an OAuth 2.0 PKCE + DCR login session.
   * Starts a loopback callback server, registers a dynamic client if needed,
   * optionally opens the browser, and keeps the session pending for either
   * automatic loopback callback OR manual `/hi3d callback <url-or-code>`.
   * @param {{ openBrowser?: boolean, signal?: AbortSignal, commit?: (record: any) => Promise<void> }} [opts]
   */
  async function startLogin(opts = {}) {
    if (pendingLogin) {
      await cancelLogin()
    }
    const meta = await getMetadata(opts.signal)
    const { codeVerifier, codeChallenge, state } = createPkceChallenge()

    const server = await startLoopbackCallbackServer({
      host: config.callbackHost,
      port: config.callbackPort,
      path: config.callbackPath,
      expectedState: state,
      timeoutMs: config.loginTimeoutMs,
    })

    let clientId = config.clientId
    try {
      if (!clientId) {
        if (!meta.registration_endpoint) {
          throw new OAuthError(
            'Authorization server does not advertise registration_endpoint and no static clientId is configured',
            'OAUTH_NO_CLIENT_ID',
          )
        }
        const registered = await registerDynamicClient(
          meta.registration_endpoint,
          {
            clientName: config.clientName,
            redirectUri: server.redirectUri,
            scopes: config.scopes,
            timeoutMs: config.requestTimeoutMs,
          },
          fetchImpl,
          opts.signal,
        )
        clientId = registered.client_id
      }
    } catch (err) {
      await server.close()
      throw err
    }

    const authorizeUrl = buildAuthorizeUrl({
      authorizationEndpoint: meta.authorization_endpoint,
      clientId,
      redirectUri: server.redirectUri,
      scopes: config.scopes,
      state,
      codeChallenge,
      resourceUrl: config.resourceUrl,
      includeResourceParam: config.includeResourceParam,
    })

    const active = {
      meta,
      clientId,
      redirectUri: server.redirectUri,
      state,
      codeVerifier,
      authorizeUrl,
      server,
      createdAt: Date.now(),
      completed: false,
      completionPromise: undefined,
      waitResult: undefined,
    }
    pendingLogin = active
    authStatus = 'authorizing'
    lastError = undefined

    // Background listener resolves automatically if the browser reaches loopback.
    active.waitResult = server.waitForCallback
      .then(async ({ code }) => {
        if (active.completed) return await active.completionPromise
        return await finalizeLogin(active, code, { commit: opts.commit, signal: opts.signal })
      })
      .catch((err) => {
        if (pendingLogin === active) pendingLogin = undefined
        if (active.completed && active.completionPromise) {
          return active.completionPromise
        }
        if (!active.completed) {
          lastError = err?.code === 'OAUTH_CANCELLED' ? undefined : redactText(err)
          if (authStatus === 'authorizing') authStatus = 'unconfigured'
        }
        throw err
      })
    // Prevent unhandled rejection when caller uses fire-and-forget + manual callback.
    active.waitResult.catch(() => {})

    const shouldOpen = opts.openBrowser ?? config.openBrowser
    const browserResult = shouldOpen
      ? await openBrowserImpl(authorizeUrl)
      : { opened: false, reason: 'openBrowser disabled' }

    return {
      authorizeUrl,
      redirectUri: server.redirectUri,
      clientId,
      browserOpened: browserResult.opened,
      browserNote: browserResult.reason,
      expiresInSec: Math.round(config.loginTimeoutMs / 1000),
      active,
    }
  }

  /**
   * Complete a pending login from a pasted callback URL or bare authorization code.
   * @param {string} rawInput
   * @param {{ commit?: (record: any) => Promise<void>, signal?: AbortSignal }} [opts]
   */
  async function submitCallback(rawInput, opts = {}) {
    if (!pendingLogin) {
      throw new OAuthError('No OAuth login is currently pending. Run /hi3d login first.', 'OAUTH_NO_PENDING_LOGIN')
    }
    const active = pendingLogin
    const parsed = parseCallbackInput(rawInput, active.state)
    return await finalizeLogin(active, parsed.code, opts)
  }

  /**
   * Revoke tokens (best-effort), clear local grant, and drop dynamic tools.
   */
  async function logout() {
    await cancelLogin()
    const current = await store.read()
    let revoked = false
    if (current) {
      const endpoint = current.revocation_endpoint || cachedMetadata?.revocation_endpoint
      if (endpoint && current.client_id) {
        if (current.refresh_token) {
          revoked = await revokeToken(endpoint, {
            clientId: current.client_id,
            token: current.refresh_token,
            tokenTypeHint: 'refresh_token',
            timeoutMs: config.requestTimeoutMs,
          }, fetchImpl)
        }
        if (current.access_token) {
          const ok = await revokeToken(endpoint, {
            clientId: current.client_id,
            token: current.access_token,
            tokenTypeHint: 'access_token',
            timeoutMs: config.requestTimeoutMs,
          }, fetchImpl)
          revoked = revoked || ok
        }
      }
      await store.clear()
    }
    personalClient.reset()
    clearDynamicTools()
    cachedAccount = undefined
    cachedCapabilities = undefined
    lastRefreshedAt = undefined
    authStatus = 'unconfigured'
    lastError = undefined
    return { loggedOut: true, revokedOnServer: revoked }
  }

  /**
   * Call a tool directly on personal or platform MCP endpoint.
   * @param {{ tool: string, args?: Record<string, unknown>, source?: 'personal' | 'platform', signal?: AbortSignal }} req
   */
  async function callRawTool({ tool, args = {}, source = 'personal', signal }) {
    if (!tool || typeof tool !== 'string') {
      throw new Error('dsh-hi3d: `tool` name is required')
    }
    const client = source === 'platform' ? platformClient : personalClient
    const result = await client.callTool(tool, args, signal)
    const content = Array.isArray(result?.content) ? result.content : [{ type: 'text', text: JSON.stringify(result ?? null) }]
    if (result?.isError === true) {
      throw new Error(redactText(extractMcpText(content, tool)))
    }
    return {
      source,
      tool,
      content,
      ...(result?.structuredContent !== undefined ? { structuredContent: result.structuredContent } : {}),
    }
  }

  /** Parse structured JSON payload from an MCP tool result safely. */
  function parseMcpJsonResult(res) {
    if (res?.structuredContent && typeof res.structuredContent === 'object') {
      return res.structuredContent
    }
    const text = extractMcpText(res?.content ?? [], res?.tool ?? 'hi3d')
    try {
      return JSON.parse(text)
    } catch {
      return { raw: text }
    }
  }

  const FREE_QUOTE_TOOLS = new Set([
    'quote_generation',
    'quote_image_generation',
    'quote_texture',
    'quote_split',
    'quote_multicolor',
    'quote_relief',
  ])

  /** Fetch personal account context (user_id, nickname, available_points) with short cache. */
  async function getAccountContext({ force = false, signal } = {}) {
    const grant = await store.read()
    if (!grant) return null
    if (!force && cachedAccount && Date.now() - cachedAccount.fetchedAt < 15_000) {
      return cachedAccount.data
    }
    const res = await callRawTool({ tool: 'get_account_context', args: {}, source: 'personal', signal })
    const data = parseMcpJsonResult(res)
    cachedAccount = { data, fetchedAt: Date.now() }
    return data
  }

  /** Fetch capabilities & model defaults with 5-minute cache. */
  async function getCapabilities({ force = false, signal } = {}) {
    const grant = await store.read()
    if (!grant) return null
    if (!force && cachedCapabilities && Date.now() - cachedCapabilities.fetchedAt < 300_000) {
      return cachedCapabilities.data
    }
    const res = await callRawTool({ tool: 'get_capabilities', args: {}, source: 'personal', signal })
    const data = parseMcpJsonResult(res)
    cachedCapabilities = { data, fetchedAt: Date.now() }
    return data
  }

  /** List recent MCP tasks (read-only). */
  async function listTasks({ limit = 20, signal } = {}) {
    const grant = await store.read()
    if (!grant) return { tasks: [] }
    const safeLimit = Math.min(50, Math.max(1, Math.trunc(Number(limit) || 20)))
    const res = await callRawTool({ tool: 'list_tasks', args: { limit: safeLimit }, source: 'personal', signal })
    return parseMcpJsonResult(res)
  }

  /** Query one task by id, optionally refreshing preview/download links (free). */
  async function queryTask({ taskId, refreshOutputs = false, signal }) {
    const cleanId = String(taskId ?? '').trim()
    if (!cleanId) throw new Error('task_id is required')
    const tool = refreshOutputs ? 'get_task_outputs' : 'get_task'
    const res = await callRawTool({ tool, args: { task_id: cleanId }, source: 'personal', signal })
    return parseMcpJsonResult(res)
  }

  /** Execute a strictly read-only free quote tool (never calls create_*). */
  async function runFreeQuote({ kind, params = {}, signal }) {
    const toolName = String(kind ?? '').trim()
    if (!FREE_QUOTE_TOOLS.has(toolName)) {
      throw new Error(`Unsupported or non-free quote tool: ${toolName}`)
    }
    const safeParams = (params && typeof params === 'object' && !Array.isArray(params)) ? params : {}
    const res = await callRawTool({ tool: toolName, args: safeParams, source: 'personal', signal })
    return parseMcpJsonResult(res)
  }

  /** Safe read-only view of effective plugin configuration (no secrets). */
  function getConfigSummary() {
    return {
      resourceUrl: safeUrl(config.resourceUrl),
      authServerUrl: safeUrl(config.authServerUrl),
      callbackHost: config.callbackHost,
      callbackPort: config.callbackPort,
      callbackPath: config.callbackPath,
      toolPrefix: config.toolPrefix,
      autoConnect: config.autoConnect,
      openBrowser: config.openBrowser,
      refreshSkewMs: config.refreshSkewMs,
      requestTimeoutMs: config.requestTimeoutMs,
      toolCallTimeoutMs: config.toolCallTimeoutMs,
      enablePlatformMcp: config.enablePlatformMcp,
      platformMcpUrl: safeUrl(config.platformMcpUrl),
      scopes: [...config.scopes],
    }
  }

  /**
   * Return a secret-free status snapshot safe for tools, commands, and logs.
   */
  async function getStatus() {
    const grant = await store.read()
    const platformAuth = config.enablePlatformMcp
      ? await store.resolvePlatformBasicAuth(config.platformAccessKeyRef, config.platformSecretKeyRef)
      : undefined
    const expiresAt = grant?.expires_at
    const expiresInSec = typeof expiresAt === 'number' ? Math.round((expiresAt - Date.now()) / 1000) : null
    if (pendingLogin) {
      authStatus = 'authorizing'
    } else if (!grant) {
      if (authStatus === 'authorized') authStatus = 'unconfigured'
    } else if (isExpiring(grant) && !grant.refresh_token) {
      authStatus = 'expired'
    } else if (authStatus === 'unconfigured') {
      authStatus = 'authorized'
    }
    return {
      status: authStatus,
      credentialKey: store.key,
      resourceUrl: safeUrl(config.resourceUrl),
      authServerUrl: safeUrl(config.authServerUrl),
      signedIn: Boolean(grant),
      hasRefreshToken: Boolean(grant?.refresh_token),
      scope: grant?.scope ?? null,
      expiresAt: typeof expiresAt === 'number' ? new Date(expiresAt).toISOString() : null,
      expiresInSec,
      pendingLogin: pendingLogin
        ? {
            redirectUri: pendingLogin.redirectUri,
            authorizeUrl: safeUrl(pendingLogin.authorizeUrl),
            startedAt: new Date(pendingLogin.createdAt).toISOString(),
          }
        : null,
      platformApi: {
        enabled: config.enablePlatformMcp,
        url: safeUrl(config.platformMcpUrl),
        configured: Boolean(platformAuth),
        accessKeyRef: config.platformAccessKeyRef,
        secretKeyRef: config.platformSecretKeyRef,
        error: platformMcpError ?? null,
      },
      personalMcpError: personalMcpError ?? null,
      lastError: lastError ?? null,
      lastRefreshedAt: lastRefreshedAt ?? null,
      lastSyncedAt: lastSyncedAt ?? null,
      tools: [...discoveredMeta],
    }
  }

  /** Dispose resources cleanly on plugin unload. */
  async function dispose() {
    await cancelLogin()
    clearDynamicTools()
    personalClient.reset()
    platformClient.reset()
  }

  return {
    credentialKey: store.key,
    getStatus,
    startLogin,
    submitCallback,
    cancelLogin,
    refreshTokens,
    syncTools,
    logout,
    callRawTool,
    getAccountContext,
    getCapabilities,
    listTasks,
    queryTask,
    runFreeQuote,
    getConfigSummary,
    dispose,
  }
}
