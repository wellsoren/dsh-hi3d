/**
 * Host HTTP API routes for the dsh-hi3d sidebar dashboard panel.
 * Mounted through `ctx.connection.fetch.register()`, which enforces DSH's
 * Host/Origin trust checks and owner-only authentication automatically.
 *
 * Security invariants:
 * - Never returns OAuth access_token, refresh_token, client_secret, or AK/SK.
 * - Exposes only read-only account/capability/task/quote endpoints and explicit
 *   auth lifecycle actions (login/callback/cancel/refresh/sync/logout).
 * - Never exposes charging `create_*` generation endpoints via HTTP.
 */
import { redactText } from './redact.js'

export const ROUTE_PREFIX = '/api/dsh-hi3d'

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function errorResponse(err, status = 400) {
  const code = (err && typeof err === 'object' && typeof err.code === 'string') ? err.code : 'HI3D_ERROR'
  const httpStatus = (err && typeof err === 'object' && Number.isInteger(err.status) && err.status >= 400 && err.status < 600)
    ? err.status
    : status
  return jsonResponse({ error: redactText(err), code }, httpStatus)
}

async function readJsonBody(request) {
  const text = await request.text()
  if (!text.trim()) return {}
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw Object.assign(new Error('Invalid JSON request body'), { status: 400, code: 'INVALID_JSON' })
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('Request body must be a JSON object'), { status: 400, code: 'INVALID_BODY' })
  }
  return parsed
}

/**
 * Create the route table bound to a Hi3dManager instance.
 * @param {{ manager: any, logger?: any }} deps
 */
export function createHi3dRoutes({ manager, logger }) {
  const routes = []

  function add(subPath, methods, handler) {
    routes.push({
      path: `${ROUTE_PREFIX}${subPath}`,
      methods,
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          return await handler(request)
        } catch (err) {
          logger?.warn?.(`dsh-hi3d API ${subPath}: ${redactText(err)}`)
          return errorResponse(err, 500)
        }
      },
    })
  }

  add('/overview', ['GET'], async (request) => {
    const url = new URL(request.url)
    const force = url.searchParams.get('force') === '1'
    const status = await manager.getStatus()
    let account = null
    let accountError = null
    let capabilities = null
    let capabilitiesError = null

    if (status.signedIn) {
      const [accRes, capRes] = await Promise.allSettled([
        manager.getAccountContext({ force, signal: request.signal }),
        manager.getCapabilities({ force, signal: request.signal }),
      ])
      if (accRes.status === 'fulfilled') account = accRes.value
      else accountError = redactText(accRes.reason)
      if (capRes.status === 'fulfilled') capabilities = capRes.value
      else capabilitiesError = redactText(capRes.reason)
    }

    return jsonResponse({
      status,
      config: manager.getConfigSummary(),
      account,
      accountError,
      capabilities,
      capabilitiesError,
      fetchedAt: new Date().toISOString(),
    })
  })

  add('/status', ['GET'], async () => {
    return jsonResponse(await manager.getStatus())
  })

  add('/balance', ['GET'], async (request) => {
    const url = new URL(request.url)
    const force = url.searchParams.get('force') === '1'
    const account = await manager.getAccountContext({ force, signal: request.signal })
    return jsonResponse({ account, fetchedAt: new Date().toISOString() })
  })

  add('/capabilities', ['GET'], async (request) => {
    const url = new URL(request.url)
    const force = url.searchParams.get('force') === '1'
    const capabilities = await manager.getCapabilities({ force, signal: request.signal })
    return jsonResponse({ capabilities, fetchedAt: new Date().toISOString() })
  })

  add('/tasks', ['GET'], async (request) => {
    const url = new URL(request.url)
    const limit = Number(url.searchParams.get('limit') || '20')
    const data = await manager.listTasks({ limit, signal: request.signal })
    return jsonResponse(data)
  })

  add('/task', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const taskId = typeof body.task_id === 'string' ? body.task_id.trim() : ''
    if (!taskId) return errorResponse(new Error('task_id is required'), 400)
    const data = await manager.queryTask({
      taskId,
      refreshOutputs: body.refresh_outputs === true,
      signal: request.signal,
    })
    return jsonResponse(data)
  })

  add('/quote', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const kind = typeof body.kind === 'string' ? body.kind.trim() : ''
    const params = (body.params && typeof body.params === 'object' && !Array.isArray(body.params)) ? body.params : {}
    const data = await manager.runFreeQuote({ kind, params, signal: request.signal })
    return jsonResponse(data)
  })

  add('/login', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const started = await manager.startLogin({
      openBrowser: typeof body.open_browser === 'boolean' ? body.open_browser : undefined,
      signal: request.signal,
    })
    return jsonResponse({
      status: 'authorizing',
      authorizeUrl: started.authorizeUrl,
      redirectUri: started.redirectUri,
      browserOpened: started.browserOpened,
      browserNote: started.browserNote,
      expiresInSec: started.expiresInSec,
    })
  })

  add('/callback', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const callback = typeof body.callback === 'string' ? body.callback.trim() : ''
    if (!callback) return errorResponse(new Error('callback URL or authorization code is required'), 400)
    const result = await manager.submitCallback(callback, { signal: request.signal })
    return jsonResponse(result)
  })

  add('/cancel', ['POST'], async () => {
    const cancelled = await manager.cancelLogin()
    return jsonResponse({ cancelled })
  })

  add('/refresh', ['POST'], async (request) => {
    const updated = await manager.refreshTokens({ force: true, signal: request.signal })
    return jsonResponse({
      status: 'refreshed',
      expiresAt: updated.expires_at ? new Date(updated.expires_at).toISOString() : null,
      hasRefreshToken: Boolean(updated.refresh_token),
      scope: updated.scope ?? null,
    })
  })

  add('/sync', ['POST'], async (request) => {
    const res = await manager.syncTools(request.signal)
    return jsonResponse(res)
  })

  add('/logout', ['POST'], async () => {
    const res = await manager.logout()
    return jsonResponse(res)
  })

  return routes
}
