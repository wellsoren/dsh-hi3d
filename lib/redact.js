/**
 * Shared secret redaction helpers for dsh-hi3d.
 * Ensures access tokens, refresh tokens, auth codes, client secrets, and Basic
 * credentials never appear in tool results, command output, logs, or errors.
 */

const QUERY_SECRET_KEYS = new Set([
  'code',
  'access_token',
  'refresh_token',
  'id_token',
  'token',
  'client_secret',
  'code_verifier',
  'authorization',
])

/**
 * Redact known secret values and URL query secret parameters from text.
 * @param {unknown} input
 * @param {Iterable<string>} [secrets]
 * @returns {string}
 */
export function redactText(input, secrets = []) {
  let out = input instanceof Error ? (input.message || String(input)) : String(input ?? '')
  for (const raw of secrets) {
    if (typeof raw !== 'string' || raw.length < 4) continue
    out = out.replaceAll(raw, '[redacted]')
    const enc = encodeURIComponent(raw)
    if (enc !== raw) out = out.replaceAll(enc, '[redacted]')
  }
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [redacted]')
  out = out.replace(
    /([?&](?:code|access_token|refresh_token|id_token|token|client_secret|code_verifier)=)[^&#\s"'<>]+/gi,
    '$1[redacted]',
  )
  out = out.replace(
    /("(?:access_token|refresh_token|id_token|client_secret|code_verifier|code)"\s*:\s*")[^"]+"/gi,
    '$1[redacted]"',
  )
  return out
}

/**
 * Produce a safe display copy of a URL with any sensitive query values redacted.
 * @param {string} rawUrl
 * @returns {string}
 */
export function safeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl)
    for (const key of [...parsed.searchParams.keys()]) {
      if (QUERY_SECRET_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '[redacted]')
      }
    }
    return parsed.toString()
  } catch {
    return redactText(rawUrl)
  }
}

/**
 * Return a short, non-reversible preview tag for logs/status if desired,
 * or strictly masked presence indicator.
 * @param {string | undefined} value
 * @returns {string}
 */
export function maskPresence(value) {
  if (typeof value !== 'string' || value.length === 0) return 'absent'
  return `present (${value.length} chars)`
}
