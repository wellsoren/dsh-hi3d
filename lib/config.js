/**
 * Configuration defaults and strict validation for dsh-hi3d.
 */

export const DEFAULT_CONFIG = Object.freeze({
  resourceUrl: 'https://agent.hi3d.ai/mcp',
  authServerUrl: 'https://agent.hi3d.ai',
  callbackHost: '127.0.0.1',
  callbackPort: 0,
  callbackPath: '/callback',
  clientName: 'DeepSeek Harness (dsh-hi3d)',
  clientId: '',
  scopes: Object.freeze(['account:read', 'generation:create', 'task:read']),
  includeResourceParam: true,
  toolPrefix: 'hi3d',
  autoConnect: true,
  openBrowser: false,
  requestTimeoutMs: 30_000,
  toolCallTimeoutMs: 120_000,
  loginTimeoutMs: 300_000,
  refreshSkewMs: 120_000,
  allowInsecureLoopbackHttp: true,
  platformMcpUrl: 'https://mcp.hitem3d.ai/mcp',
  platformAccessKeyRef: 'HI3D_ACCESS_KEY',
  platformSecretKeyRef: 'HI3D_SECRET_KEY',
  enablePlatformMcp: true,
})

export const CREDENTIAL_SCOPE = 'dsh-hi3d'
export const CREDENTIAL_ID = 'oauth'
export const CREDENTIAL_KEY = `${CREDENTIAL_SCOPE}/${CREDENTIAL_ID}`

/**
 * Check whether a hostname resolves strictly to loopback.
 * @param {string} hostname
 * @returns {boolean}
 */
export function isLoopbackHost(hostname) {
  const normalized = String(hostname || '').toLowerCase()
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1' || normalized === '[::1]'
}

/**
 * Validate an endpoint URL: HTTPS required, except loopback HTTP when allowed.
 * @param {string} rawUrl
 * @param {string} label
 * @param {boolean} allowLoopbackHttp
 * @returns {string}
 */
export function validateEndpointUrl(rawUrl, label, allowLoopbackHttp = true) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    throw new TypeError(`dsh-hi3d: ${label} must be a non-empty URL string`)
  }
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new TypeError(`dsh-hi3d: ${label} is not a valid URL: ${rawUrl}`)
  }
  if (parsed.protocol === 'https:') return parsed.toString().replace(/\/+$/, parsed.pathname === '/' ? '' : '/')
  if (parsed.protocol === 'http:' && allowLoopbackHttp && isLoopbackHost(parsed.hostname)) {
    return parsed.toString().replace(/\/+$/, parsed.pathname === '/' ? '' : '/')
  }
  throw new TypeError(`dsh-hi3d: ${label} must use https:// (or loopback http:// for local tests)`)
}

/**
 * Normalize a positive integer config value.
 * @param {unknown} value
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function normalizeInt(value, fallback, min, max) {
  if (value === undefined || value === null) return fallback
  const num = Number(value)
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new TypeError(`dsh-hi3d: expected integer in [${min}, ${max}], got ${String(value)}`)
  }
  return num
}

/**
 * Normalize and validate user config merged with defaults.
 * @param {Record<string, unknown>} [raw]
 */
export function normalizeConfig(raw = {}) {
  const input = (raw && typeof raw === 'object') ? raw : {}
  const allowInsecureLoopbackHttp = input.allowInsecureLoopbackHttp ?? DEFAULT_CONFIG.allowInsecureLoopbackHttp
  const callbackHost = typeof input.callbackHost === 'string' && input.callbackHost.trim()
    ? input.callbackHost.trim()
    : DEFAULT_CONFIG.callbackHost
  if (!isLoopbackHost(callbackHost)) {
    throw new TypeError(`dsh-hi3d: callbackHost must be a loopback address (127.0.0.1, localhost, or ::1), got ${callbackHost}`)
  }
  const rawPath = typeof input.callbackPath === 'string' && input.callbackPath.trim()
    ? input.callbackPath.trim()
    : DEFAULT_CONFIG.callbackPath
  const callbackPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`

  const toolPrefixRaw = typeof input.toolPrefix === 'string' && input.toolPrefix.trim()
    ? input.toolPrefix.trim()
    : DEFAULT_CONFIG.toolPrefix
  const toolPrefix = toolPrefixRaw.replace(/[^A-Za-z0-9_-]/g, '_') || 'hi3d'

  let scopes = [...DEFAULT_CONFIG.scopes]
  if (Array.isArray(input.scopes) && input.scopes.length > 0) {
    scopes = input.scopes.map(s => String(s).trim()).filter(Boolean)
  } else if (typeof input.scopes === 'string' && input.scopes.trim()) {
    scopes = input.scopes.trim().split(/\s+/).filter(Boolean)
  }

  return {
    resourceUrl: validateEndpointUrl(input.resourceUrl ?? DEFAULT_CONFIG.resourceUrl, 'resourceUrl', Boolean(allowInsecureLoopbackHttp)),
    authServerUrl: validateEndpointUrl(input.authServerUrl ?? DEFAULT_CONFIG.authServerUrl, 'authServerUrl', Boolean(allowInsecureLoopbackHttp)),
    callbackHost,
    callbackPort: normalizeInt(input.callbackPort, DEFAULT_CONFIG.callbackPort, 0, 65535),
    callbackPath,
    clientName: typeof input.clientName === 'string' && input.clientName.trim() ? input.clientName.trim() : DEFAULT_CONFIG.clientName,
    clientId: typeof input.clientId === 'string' ? input.clientId.trim() : DEFAULT_CONFIG.clientId,
    scopes,
    includeResourceParam: input.includeResourceParam ?? DEFAULT_CONFIG.includeResourceParam,
    toolPrefix,
    autoConnect: input.autoConnect ?? DEFAULT_CONFIG.autoConnect,
    openBrowser: input.openBrowser ?? DEFAULT_CONFIG.openBrowser,
    requestTimeoutMs: normalizeInt(input.requestTimeoutMs, DEFAULT_CONFIG.requestTimeoutMs, 1000, 300_000),
    toolCallTimeoutMs: normalizeInt(input.toolCallTimeoutMs, DEFAULT_CONFIG.toolCallTimeoutMs, 1000, 900_000),
    loginTimeoutMs: normalizeInt(input.loginTimeoutMs, DEFAULT_CONFIG.loginTimeoutMs, 10_000, 900_000),
    refreshSkewMs: normalizeInt(input.refreshSkewMs, DEFAULT_CONFIG.refreshSkewMs, 0, 3_600_000),
    allowInsecureLoopbackHttp: Boolean(allowInsecureLoopbackHttp),
    platformMcpUrl: validateEndpointUrl(input.platformMcpUrl ?? DEFAULT_CONFIG.platformMcpUrl, 'platformMcpUrl', Boolean(allowInsecureLoopbackHttp)),
    platformAccessKeyRef: typeof input.platformAccessKeyRef === 'string' && input.platformAccessKeyRef.trim()
      ? input.platformAccessKeyRef.trim()
      : DEFAULT_CONFIG.platformAccessKeyRef,
    platformSecretKeyRef: typeof input.platformSecretKeyRef === 'string' && input.platformSecretKeyRef.trim()
      ? input.platformSecretKeyRef.trim()
      : DEFAULT_CONFIG.platformSecretKeyRef,
    enablePlatformMcp: input.enablePlatformMcp ?? DEFAULT_CONFIG.enablePlatformMcp,
  }
}
