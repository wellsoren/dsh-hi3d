/**
 * OAuth 2.0 + PKCE (S256) + RFC 9728 / RFC 8414 discovery + Dynamic Client
 * Registration (RFC 7591) + token refresh/revocation + loopback callback server.
 *
 * Zero external dependencies — built strictly on Node.js standard libraries.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { isLoopbackHost, validateEndpointUrl } from './config.js'
import { redactText } from './redact.js'

/** Structured OAuth error with stable machine-readable code. */
export class OAuthError extends Error {
  /**
   * @param {string} message
   * @param {string} code
   * @param {{ status?: number, cause?: unknown }} [options]
   */
  constructor(message, code, options = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'OAuthError'
    this.code = code
    this.status = options.status
  }
}

/**
 * Generate a PKCE S256 verifier/challenge pair and CSRF state value.
 * @returns {{ codeVerifier: string, codeChallenge: string, state: string }}
 */
export function createPkceChallenge() {
  const codeVerifier = randomBytes(32).toString('base64url')
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
  const state = randomBytes(24).toString('base64url')
  return { codeVerifier, codeChallenge, state }
}

/**
 * Constant-time string comparison for OAuth `state` validation.
 * @param {string} expected
 * @param {string} actual
 * @returns {boolean}
 */
export function safeEqual(expected, actual) {
  if (typeof expected !== 'string' || typeof actual !== 'string') return false
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(actual, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/**
 * Derive RFC 9728 protected-resource metadata URL candidates for a resource.
 * @param {string} resourceUrl
 * @returns {string[]}
 */
export function protectedResourceMetadataUrls(resourceUrl) {
  const url = new URL(resourceUrl)
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '')
  const candidates = []
  if (path) {
    candidates.push(`${url.origin}/.well-known/oauth-protected-resource${path}`)
  }
  candidates.push(`${url.origin}/.well-known/oauth-protected-resource`)
  return candidates
}

/**
 * Derive RFC 8414 authorization-server metadata URL candidates.
 * @param {string} issuerUrl
 * @returns {string[]}
 */
export function authorizationServerMetadataUrls(issuerUrl) {
  const url = new URL(issuerUrl)
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '')
  const candidates = []
  if (path) {
    candidates.push(`${url.origin}/.well-known/oauth-authorization-server${path}`)
  }
  candidates.push(`${url.origin}/.well-known/oauth-authorization-server`)
  candidates.push(`${url.origin}/.well-known/openid-configuration`)
  return candidates
}

/**
 * Fetch JSON with timeout and clean error reporting.
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {RequestInit} init
 * @param {number} timeoutMs
 * @param {string[]} [secrets]
 */
async function fetchJson(fetchImpl, url, init, timeoutMs, secrets = []) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('request timed out')), timeoutMs)
  const signal = init.signal
    ? AbortSignal.any([init.signal, controller.signal])
    : controller.signal
  try {
    const res = await fetchImpl(url, { ...init, signal })
    const raw = await res.text()
    let data = undefined
    if (raw.length > 0) {
      try {
        data = JSON.parse(raw)
      } catch {
        data = undefined
      }
    }
    return { res, raw, data }
  } catch (err) {
    throw new OAuthError(
      `Network request failed: ${redactText(err, secrets)}`,
      'OAUTH_NETWORK_ERROR',
      { cause: err },
    )
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Discover OAuth Protected Resource + Authorization Server metadata.
 * Falls back cleanly to `authServerUrl` when protected-resource discovery is absent.
 * @param {{ resourceUrl: string, authServerUrl: string, requestTimeoutMs: number, allowInsecureLoopbackHttp: boolean }} config
 * @param {typeof fetch} [fetchImpl]
 * @param {AbortSignal} [signal]
 */
export async function discoverOAuthMetadata(config, fetchImpl = fetch, signal) {
  let issuer = config.authServerUrl
  let resourceName = undefined
  let resourceScopes = undefined

  for (const metaUrl of protectedResourceMetadataUrls(config.resourceUrl)) {
    try {
      const { res, data } = await fetchJson(fetchImpl, metaUrl, { method: 'GET', signal }, config.requestTimeoutMs)
      if (res.ok && data && typeof data === 'object') {
        if (Array.isArray(data.authorization_servers) && typeof data.authorization_servers[0] === 'string') {
          issuer = validateEndpointUrl(data.authorization_servers[0], 'authorization_server', config.allowInsecureLoopbackHttp)
        }
        if (typeof data.resource_name === 'string') resourceName = data.resource_name
        if (Array.isArray(data.scopes_supported)) resourceScopes = data.scopes_supported.filter(s => typeof s === 'string')
        break
      }
    } catch {
      // try next candidate
    }
  }

  let asMeta = undefined
  let lastError = undefined
  for (const metaUrl of authorizationServerMetadataUrls(issuer)) {
    try {
      const { res, data } = await fetchJson(fetchImpl, metaUrl, { method: 'GET', signal }, config.requestTimeoutMs)
      if (res.ok && data && typeof data === 'object' && typeof data.authorization_endpoint === 'string' && typeof data.token_endpoint === 'string') {
        asMeta = data
        break
      }
      lastError = new OAuthError(`Metadata endpoint returned HTTP ${res.status}`, 'OAUTH_DISCOVERY_FAILED', { status: res.status })
    } catch (err) {
      lastError = err
    }
  }

  if (!asMeta) {
    throw lastError ?? new OAuthError('Failed to discover OAuth authorization server metadata', 'OAUTH_DISCOVERY_FAILED')
  }

  return {
    issuer: validateEndpointUrl(asMeta.issuer ?? issuer, 'issuer', config.allowInsecureLoopbackHttp),
    authorization_endpoint: validateEndpointUrl(asMeta.authorization_endpoint, 'authorization_endpoint', config.allowInsecureLoopbackHttp),
    token_endpoint: validateEndpointUrl(asMeta.token_endpoint, 'token_endpoint', config.allowInsecureLoopbackHttp),
    registration_endpoint: typeof asMeta.registration_endpoint === 'string'
      ? validateEndpointUrl(asMeta.registration_endpoint, 'registration_endpoint', config.allowInsecureLoopbackHttp)
      : undefined,
    revocation_endpoint: typeof asMeta.revocation_endpoint === 'string'
      ? validateEndpointUrl(asMeta.revocation_endpoint, 'revocation_endpoint', config.allowInsecureLoopbackHttp)
      : undefined,
    scopes_supported: Array.isArray(asMeta.scopes_supported)
      ? asMeta.scopes_supported.filter(s => typeof s === 'string')
      : (resourceScopes ?? []),
    code_challenge_methods_supported: Array.isArray(asMeta.code_challenge_methods_supported)
      ? asMeta.code_challenge_methods_supported
      : [],
    grant_types_supported: Array.isArray(asMeta.grant_types_supported)
      ? asMeta.grant_types_supported
      : [],
    resource_name: resourceName,
  }
}

/**
 * Perform RFC 7591 Dynamic Client Registration for a public PKCE client.
 * @param {string} registrationEndpoint
 * @param {{ clientName: string, redirectUri: string, scopes: string[], timeoutMs: number }} opts
 * @param {typeof fetch} [fetchImpl]
 * @param {AbortSignal} [signal]
 */
export async function registerDynamicClient(registrationEndpoint, opts, fetchImpl = fetch, signal) {
  const payload = {
    client_name: opts.clientName,
    redirect_uris: [opts.redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...(opts.scopes.length > 0 ? { scope: opts.scopes.join(' ') } : {}),
  }
  const { res, raw, data } = await fetchJson(
    fetchImpl,
    registrationEndpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal,
    },
    opts.timeoutMs,
  )
  if (!res.ok || !data || typeof data.client_id !== 'string' || data.client_id.length === 0) {
    const detail = data?.error_description || data?.error || raw.slice(0, 300)
    throw new OAuthError(
      `Dynamic client registration failed (HTTP ${res.status}): ${redactText(detail)}`,
      'OAUTH_DCR_FAILED',
      { status: res.status },
    )
  }
  return {
    client_id: data.client_id,
    client_name: typeof data.client_name === 'string' ? data.client_name : opts.clientName,
    redirect_uris: Array.isArray(data.redirect_uris) ? data.redirect_uris : [opts.redirectUri],
    token_endpoint_auth_method: typeof data.token_endpoint_auth_method === 'string'
      ? data.token_endpoint_auth_method
      : 'none',
  }
}

/**
 * Build the OAuth 2.0 authorization URL with PKCE S256 parameters.
 * @param {{
 *   authorizationEndpoint: string,
 *   clientId: string,
 *   redirectUri: string,
 *   scopes: string[],
 *   state: string,
 *   codeChallenge: string,
 *   resourceUrl?: string,
 *   includeResourceParam?: boolean,
 * }} opts
 * @returns {string}
 */
export function buildAuthorizeUrl(opts) {
  const url = new URL(opts.authorizationEndpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', opts.clientId)
  url.searchParams.set('redirect_uri', opts.redirectUri)
  if (opts.scopes.length > 0) url.searchParams.set('scope', opts.scopes.join(' '))
  url.searchParams.set('state', opts.state)
  url.searchParams.set('code_challenge', opts.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  if (opts.includeResourceParam && opts.resourceUrl) {
    url.searchParams.set('resource', opts.resourceUrl)
  }
  return url.toString()
}

/**
 * Parse a token endpoint response into normalized grant fields.
 * @param {any} data
 * @param {string} raw
 * @param {number} status
 * @param {string[]} secrets
 */
function parseTokenResponse(data, raw, status, secrets) {
  if (status < 200 || status >= 300 || !data || typeof data.access_token !== 'string' || data.access_token.length === 0) {
    const errCode = typeof data?.error === 'string' ? data.error : 'OAUTH_TOKEN_ERROR'
    const errDesc = data?.error_description || data?.message || raw.slice(0, 300)
    throw new OAuthError(
      `Token request failed (HTTP ${status}, ${errCode}): ${redactText(errDesc, secrets)}`,
      errCode === 'invalid_grant' ? 'OAUTH_INVALID_GRANT' : 'OAUTH_TOKEN_ERROR',
      { status },
    )
  }
  const now = Date.now()
  const expiresIn = typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) && data.expires_in > 0
    ? data.expires_in
    : undefined
  return {
    access_token: data.access_token,
    refresh_token: typeof data.refresh_token === 'string' && data.refresh_token.length > 0 ? data.refresh_token : undefined,
    token_type: typeof data.token_type === 'string' && data.token_type.length > 0 ? data.token_type : 'Bearer',
    scope: typeof data.scope === 'string' ? data.scope : undefined,
    expires_at: expiresIn !== undefined ? now + expiresIn * 1000 : undefined,
    obtained_at: now,
  }
}

/**
 * Exchange an authorization code + PKCE verifier for tokens.
 * @param {string} tokenEndpoint
 * @param {{
 *   clientId: string,
 *   code: string,
 *   redirectUri: string,
 *   codeVerifier: string,
 *   resourceUrl?: string,
 *   includeResourceParam?: boolean,
 *   timeoutMs: number,
 * }} opts
 * @param {typeof fetch} [fetchImpl]
 * @param {AbortSignal} [signal]
 */
export async function exchangeAuthorizationCode(tokenEndpoint, opts, fetchImpl = fetch, signal) {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: opts.clientId,
    code: opts.code,
    redirect_uri: opts.redirectUri,
    code_verifier: opts.codeVerifier,
  })
  if (opts.includeResourceParam && opts.resourceUrl) {
    form.set('resource', opts.resourceUrl)
  }
  const secrets = [opts.code, opts.codeVerifier]
  const { res, raw, data } = await fetchJson(
    fetchImpl,
    tokenEndpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString(),
      signal,
    },
    opts.timeoutMs,
    secrets,
  )
  return parseTokenResponse(data, raw, res.status, secrets)
}

/**
 * Refresh an access token using a stored refresh_token.
 * Preserves the old refresh_token if the server omits a rotated one.
 * @param {string} tokenEndpoint
 * @param {{
 *   clientId: string,
 *   refreshToken: string,
 *   scopes?: string[],
 *   resourceUrl?: string,
 *   includeResourceParam?: boolean,
 *   timeoutMs: number,
 * }} opts
 * @param {typeof fetch} [fetchImpl]
 * @param {AbortSignal} [signal]
 */
export async function refreshAccessToken(tokenEndpoint, opts, fetchImpl = fetch, signal) {
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: opts.clientId,
    refresh_token: opts.refreshToken,
  })
  if (typeof opts.scope === 'string' && opts.scope.trim()) {
    form.set('scope', opts.scope.trim())
  }
  if (opts.includeResourceParam && opts.resourceUrl) {
    form.set('resource', opts.resourceUrl)
  }
  const secrets = [opts.refreshToken]
  const { res, raw, data } = await fetchJson(
    fetchImpl,
    tokenEndpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString(),
      signal,
    },
    opts.timeoutMs,
    secrets,
  )
  const parsed = parseTokenResponse(data, raw, res.status, secrets)
  return {
    ...parsed,
    refresh_token: parsed.refresh_token ?? opts.refreshToken,
  }
}

/**
 * Best-effort RFC 7009 token revocation. Never throws on network errors.
 * @param {string | undefined} revocationEndpoint
 * @param {{ clientId: string, token: string, tokenTypeHint?: 'access_token' | 'refresh_token', timeoutMs: number }} opts
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<boolean>}
 */
export async function revokeToken(revocationEndpoint, opts, fetchImpl = fetch) {
  if (!revocationEndpoint || !opts.token) return false
  const form = new URLSearchParams({
    token: opts.token,
    client_id: opts.clientId,
  })
  if (opts.tokenTypeHint) form.set('token_type_hint', opts.tokenTypeHint)
  try {
    const { res } = await fetchJson(
      fetchImpl,
      revocationEndpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      },
      opts.timeoutMs,
      [opts.token],
    )
    return res.ok
  } catch {
    return false
  }
}

/**
 * Parse manual callback input (full redirect URL, query string, or bare code).
 * Validates OAuth `state` whenever present and rejects provider errors cleanly.
 * @param {string} rawInput
 * @param {string} expectedState
 * @returns {{ code: string, state?: string }}
 */
export function parseCallbackInput(rawInput, expectedState) {
  const trimmed = String(rawInput ?? '').trim()
  if (!trimmed) {
    throw new OAuthError('Callback input is empty', 'OAUTH_INVALID_CALLBACK')
  }

  let params
  if (trimmed.includes('://') || trimmed.startsWith('?')) {
    try {
      const parsed = trimmed.includes('://')
        ? new URL(trimmed)
        : new URL(`http://127.0.0.1/callback${trimmed}`)
      params = parsed.searchParams
    } catch {
      throw new OAuthError('Callback URL could not be parsed', 'OAUTH_INVALID_CALLBACK')
    }
  } else if (trimmed.includes('code=') || trimmed.includes('error=')) {
    params = new URLSearchParams(trimmed)
  } else {
    // Bare code pasted directly by user (remote browser flow)
    return { code: trimmed }
  }

  const err = params.get('error')
  if (err) {
    const desc = params.get('error_description') || err
    throw new OAuthError(`Authorization denied by server (${err}): ${redactText(desc)}`, 'OAUTH_ACCESS_DENIED')
  }

  const state = params.get('state')
  if (state !== null && !safeEqual(expectedState, state)) {
    throw new OAuthError('OAuth state mismatch; possible CSRF or stale callback URL', 'OAUTH_STATE_MISMATCH')
  }

  const code = params.get('code')
  if (!code || code.trim() === '') {
    throw new OAuthError('Callback URL does not contain an authorization code', 'OAUTH_INVALID_CALLBACK')
  }
  return { code: code.trim(), state: state ?? undefined }
}

/** Escape HTML special chars before writing to a callback page. */
function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * Start a loopback-only HTTP server to catch the OAuth redirect callback.
 * Resolves `waitForCallback` when a valid matching callback arrives, or rejects
 * on error/timeout/close.
 * @param {{ host: string, port: number, path: string, expectedState: string, timeoutMs: number }} opts
 */
export async function startLoopbackCallbackServer(opts) {
  if (!isLoopbackHost(opts.host)) {
    throw new OAuthError(`Refusing to bind OAuth callback server to non-loopback host: ${opts.host}`, 'OAUTH_UNSAFE_HOST')
  }
  let settled = false
  let resolveCb
  let rejectCb
  const waitForCallback = new Promise((resolve, reject) => {
    resolveCb = resolve
    rejectCb = reject
  })

  const renderPage = (ok, title, body) => `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:12vh auto;padding:24px;line-height:1.5;color:#111}
.card{border:1px solid ${ok ? '#b7eb8f' : '#ffccc7'};background:${ok ? '#f6ffed' : '#fff2f0'};border-radius:10px;padding:20px}</style>
</head><body><div class="card"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(body)}</p></div></body></html>`

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${opts.host}`)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (reqUrl.pathname !== opts.path) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not Found')
      return
    }
    if (settled) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(renderPage(true, 'Hi3D 授权已处理', '此回调已处理完毕，可关闭本标签页并返回 DeepSeek Harness。'))
      return
    }
    try {
      const errorParam = reqUrl.searchParams.get('error')
      if (errorParam) {
        const desc = reqUrl.searchParams.get('error_description') || errorParam
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(renderPage(false, 'Hi3D 授权未完成', `服务端返回错误：${desc}`))
        settled = true
        clearTimeout(timer)
        rejectCb(new OAuthError(`Authorization denied (${errorParam}): ${redactText(desc)}`, 'OAUTH_ACCESS_DENIED'))
        return
      }
      const state = reqUrl.searchParams.get('state') || ''
      if (!safeEqual(opts.expectedState, state)) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(renderPage(false, 'Hi3D 授权校验失败', 'state 参数不匹配，请重新发起授权。'))
        return
      }
      const code = reqUrl.searchParams.get('code') || ''
      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(renderPage(false, 'Hi3D 授权缺少 code', '回调 URL 未包含授权码，请重试。'))
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(renderPage(true, 'Hi3D 授权成功', '已收到授权码，正在完成登录。你可以关闭此页面并返回 DeepSeek Harness。'))
      settled = true
      clearTimeout(timer)
      resolveCb({ code, state })
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Internal Error')
      settled = true
      clearTimeout(timer)
      rejectCb(err)
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port, opts.host, () => {
      server.removeListener('error', reject)
      resolve(undefined)
    })
  })

  const address = server.address()
  const actualPort = (address && typeof address === 'object') ? address.port : opts.port
  const redirectHost = opts.host === '::1' ? '[::1]' : opts.host
  const redirectUri = `http://${redirectHost}:${actualPort}${opts.path}`

  const timer = setTimeout(() => {
    if (settled) return
    settled = true
    rejectCb(new OAuthError('OAuth login timed out waiting for callback', 'OAUTH_TIMEOUT'))
    server.close()
  }, opts.timeoutMs)
  timer.unref?.()

  const close = async () => {
    clearTimeout(timer)
    if (!settled) {
      settled = true
      rejectCb(new OAuthError('OAuth login cancelled', 'OAUTH_CANCELLED'))
    }
    if (server.listening) {
      await new Promise(resolve => server.close(() => resolve(undefined)))
    }
  }

  return { redirectUri, port: actualPort, waitForCallback, close }
}

/**
 * Best-effort open an authorization URL in the local default browser without
 * shell interpolation. Skips safely in headless environments.
 * @param {string} url
 * @returns {Promise<{ opened: boolean, reason?: string }>}
 */
export async function openBrowserUrl(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return { opened: false, reason: 'invalid URL' }
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))) {
    return { opened: false, reason: 'refused non-HTTPS URL' }
  }

  let cmd
  let args
  if (process.platform === 'darwin') {
    cmd = 'open'
    args = [parsed.toString()]
  } else if (process.platform === 'win32') {
    cmd = 'rundll32'
    args = ['url.dll,FileProtocolHandler', parsed.toString()]
  } else {
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      return { opened: false, reason: 'no GUI display detected (headless host)' }
    }
    cmd = 'xdg-open'
    args = [parsed.toString()]
  }

  return await new Promise((resolve) => {
    execFile(cmd, args, { timeout: 5000 }, (err) => {
      if (err) resolve({ opened: false, reason: err.message })
      else resolve({ opened: true })
    })
  })
}
