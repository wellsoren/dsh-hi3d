/**
 * Minimal zero-dependency Streamable HTTP MCP client.
 * Supports JSON and SSE (`text/event-stream`) responses, `Mcp-Session-Id`,
 * protocol initialization, `tools/list` pagination, `tools/call`, HTTP 401
 * refresh retry hook, and automatic session re-init on HTTP 404.
 */
import { redactText } from './redact.js'

const PROTOCOL_VERSION = '2025-03-26'

/** Structured MCP error with HTTP/JSON-RPC context. */
export class McpClientError extends Error {
  /**
   * @param {string} message
   * @param {string} code
   * @param {{ status?: number, rpcCode?: number, cause?: unknown }} [options]
   */
  constructor(message, code, options = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'McpClientError'
    this.code = code
    this.status = options.status
    this.rpcCode = options.rpcCode
  }
}

/**
 * Parse an SSE response body and locate the JSON-RPC message matching `expectedId`
 * (or the last JSON-RPC message if `expectedId` is undefined).
 * @param {string} body
 * @param {number | string | undefined} expectedId
 * @returns {any}
 */
export function parseSseJsonRpc(body, expectedId) {
  const lines = body.split(/\r?\n/)
  /** @type {string[]} */
  let dataLines = []
  let lastParsed = undefined

  const flush = () => {
    if (dataLines.length === 0) return undefined
    const joined = dataLines.join('\n').trim()
    dataLines = []
    if (!joined || joined === '[DONE]') return undefined
    try {
      const parsed = JSON.parse(joined)
      lastParsed = parsed
      if (expectedId !== undefined && parsed && typeof parsed === 'object' && parsed.id === expectedId) {
        return parsed
      }
    } catch {
      // ignore non-JSON keepalive data frames
    }
    return undefined
  }

  for (const line of lines) {
    if (line === '') {
      const hit = flush()
      if (hit !== undefined) return hit
      continue
    }
    if (line.startsWith(':')) continue
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }
  const hit = flush()
  if (hit !== undefined) return hit
  return lastParsed
}

/**
 * Create a Streamable HTTP MCP client instance.
 * @param {{
 *   url: string,
 *   clientName?: string,
 *   clientVersion?: string,
 *   getAuthHeader: () => Promise<{ header: string, secrets?: string[] } | undefined>,
 *   onUnauthorized?: () => Promise<boolean>,
 *   fetchImpl?: typeof fetch,
 *   requestTimeoutMs?: number,
 *   toolCallTimeoutMs?: number,
 * }} opts
 */
export function createMcpClient(opts) {
  const fetchImpl = opts.fetchImpl ?? fetch
  const clientInfo = {
    name: opts.clientName ?? 'dsh-hi3d',
    version: opts.clientVersion ?? '0.1.0',
  }
  const requestTimeoutMs = opts.requestTimeoutMs ?? 30_000
  const toolCallTimeoutMs = opts.toolCallTimeoutMs ?? 120_000

  let nextId = 1
  let sessionId = undefined
  let initialized = false
  let serverInfo = undefined
  let protocolVersion = PROTOCOL_VERSION

  /**
   * Low-level JSON-RPC POST with 401 refresh and 404 session recovery.
   */
  async function postRpc(payload, { timeoutMs, signal, allowAuthRetry = true, allowSessionRetry = true, isNotification = false }) {
    const auth = await opts.getAuthHeader()
    const secrets = auth?.secrets ?? []
    /** @type {Record<string, string>} */
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    }
    if (auth?.header) headers.Authorization = auth.header
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    if (protocolVersion) headers['MCP-Protocol-Version'] = protocolVersion

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('MCP request timed out')), timeoutMs)
    const combinedSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal

    let res
    let text
    try {
      res = await fetchImpl(opts.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: combinedSignal,
      })
      text = await res.text()
    } catch (err) {
      throw new McpClientError(
        `MCP transport error: ${redactText(err, secrets)}`,
        signal?.aborted ? 'MCP_ABORTED' : 'MCP_TRANSPORT_ERROR',
        { cause: err },
      )
    } finally {
      clearTimeout(timer)
    }

    const returnedSession = res.headers.get('mcp-session-id')
    if (returnedSession) sessionId = returnedSession

    if (res.status === 401) {
      if (allowAuthRetry && typeof opts.onUnauthorized === 'function') {
        const refreshed = await opts.onUnauthorized()
        if (refreshed) {
          return await postRpc(payload, {
            timeoutMs,
            signal,
            allowAuthRetry: false,
            allowSessionRetry,
            isNotification,
          })
        }
      }
      throw new McpClientError('MCP server returned HTTP 401 Unauthorized', 'MCP_UNAUTHORIZED', { status: 401 })
    }

    if (res.status === 404 && sessionId && allowSessionRetry && payload.method !== 'initialize') {
      sessionId = undefined
      initialized = false
      await initialize(signal)
      return await postRpc(payload, {
        timeoutMs,
        signal,
        allowAuthRetry,
        allowSessionRetry: false,
        isNotification,
      })
    }

    if (isNotification && (res.status === 202 || res.status === 204 || res.ok)) {
      return undefined
    }

    if (!res.ok) {
      throw new McpClientError(
        `MCP server returned HTTP ${res.status}: ${redactText(text.slice(0, 400), secrets)}`,
        'MCP_HTTP_ERROR',
        { status: res.status },
      )
    }

    if (!text.trim()) {
      return undefined
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase()
    let message
    if (contentType.includes('text/event-stream')) {
      message = parseSseJsonRpc(text, payload.id)
    } else {
      try {
        message = JSON.parse(text)
      } catch (err) {
        throw new McpClientError(
          `MCP server returned invalid JSON: ${redactText(text.slice(0, 300), secrets)}`,
          'MCP_INVALID_JSON',
          { cause: err },
        )
      }
    }

    if (!message || typeof message !== 'object') {
      throw new McpClientError('MCP server returned an empty or unrecognized response', 'MCP_EMPTY_RESPONSE')
    }

    if (message.error) {
      const rpcMsg = message.error.message || JSON.stringify(message.error)
      throw new McpClientError(
        `MCP RPC error (${message.error.code}): ${redactText(rpcMsg, secrets)}`,
        'MCP_RPC_ERROR',
        { rpcCode: message.error.code },
      )
    }

    return message.result
  }

  /** Perform MCP `initialize` + `notifications/initialized` handshake. */
  async function initialize(signal) {
    const id = nextId++
    const result = await postRpc(
      {
        jsonrpc: '2.0',
        id,
        method: 'initialize',
        params: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo,
        },
      },
      { timeoutMs: requestTimeoutMs, signal, allowSessionRetry: false },
    )
    if (result && typeof result === 'object') {
      if (typeof result.protocolVersion === 'string') protocolVersion = result.protocolVersion
      serverInfo = result.serverInfo
    }
    initialized = true
    try {
      await postRpc(
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { timeoutMs: requestTimeoutMs, signal, isNotification: true, allowSessionRetry: false },
      )
    } catch {
      // Some servers do not require the notification ack
    }
    return result
  }

  async function ensureInitialized(signal) {
    if (!initialized) {
      await initialize(signal)
    }
  }

  /**
   * List all tools advertised by the MCP server (handles cursor pagination).
   * @param {AbortSignal} [signal]
   * @returns {Promise<Array<{ name: string, description?: string, inputSchema?: unknown, outputSchema?: unknown }>>}
   */
  async function listTools(signal) {
    await ensureInitialized(signal)
    /** @type {Array<any>} */
    const tools = []
    let cursor = undefined
    const seenCursors = new Set()
    for (let page = 0; page < 20; page++) {
      const id = nextId++
      const params = cursor ? { cursor } : {}
      const result = await postRpc(
        { jsonrpc: '2.0', id, method: 'tools/list', params },
        { timeoutMs: requestTimeoutMs, signal },
      )
      const items = Array.isArray(result?.tools) ? result.tools : []
      for (const tool of items) {
        if (tool && typeof tool.name === 'string') tools.push(tool)
      }
      const next = typeof result?.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined
      if (!next || seenCursors.has(next)) break
      seenCursors.add(next)
      cursor = next
    }
    return tools
  }

  /**
   * Call one MCP tool by its raw upstream name.
   * @param {string} name
   * @param {Record<string, unknown>} [args]
   * @param {AbortSignal} [signal]
   */
  async function callTool(name, args = {}, signal) {
    await ensureInitialized(signal)
    const id = nextId++
    const result = await postRpc(
      {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: {
          name,
          arguments: (args && typeof args === 'object' && !Array.isArray(args)) ? args : {},
        },
      },
      { timeoutMs: toolCallTimeoutMs, signal },
    )
    return result
  }

  /** Reset session state (e.g., on logout or reconnect). */
  function reset() {
    sessionId = undefined
    initialized = false
    serverInfo = undefined
    protocolVersion = PROTOCOL_VERSION
  }

  return {
    initialize,
    listTools,
    callTool,
    reset,
    getState: () => ({
      initialized,
      hasSession: Boolean(sessionId),
      protocolVersion,
      serverInfo,
    }),
  }
}
