/**
 * Credential store adapter backed by DSH's `ctx.credentials` seam.
 * Uses `modifyRecord` for serialized cross-process OAuth token rotation.
 */
import { CREDENTIAL_KEY } from './config.js'

/**
 * Validate and normalize a stored OAuth grant payload.
 * Returns undefined if the record is missing or malformed.
 * @param {unknown} record
 * @returns {import('./types.js').OAuthGrant | undefined}
 */
export function parseGrantRecord(record) {
  if (!record || typeof record !== 'object') return undefined
  const rec = /** @type {Record<string, unknown>} */ (record)
  if (rec.kind !== 'grant' || !rec.payload || typeof rec.payload !== 'object') return undefined
  const p = /** @type {Record<string, unknown>} */ (rec.payload)
  if (p.type !== 'oauth' || typeof p.access_token !== 'string' || p.access_token.length === 0) {
    return undefined
  }
  return {
    type: 'oauth',
    issuer: typeof p.issuer === 'string' ? p.issuer : '',
    resource: typeof p.resource === 'string' ? p.resource : '',
    client_id: typeof p.client_id === 'string' ? p.client_id : '',
    redirect_uri: typeof p.redirect_uri === 'string' ? p.redirect_uri : undefined,
    token_endpoint: typeof p.token_endpoint === 'string' ? p.token_endpoint : undefined,
    revocation_endpoint: typeof p.revocation_endpoint === 'string' ? p.revocation_endpoint : undefined,
    access_token: p.access_token,
    refresh_token: typeof p.refresh_token === 'string' && p.refresh_token.length > 0 ? p.refresh_token : undefined,
    token_type: typeof p.token_type === 'string' && p.token_type.length > 0 ? p.token_type : 'Bearer',
    scope: typeof p.scope === 'string' ? p.scope : undefined,
    expires_at: typeof p.expires_at === 'number' && Number.isFinite(p.expires_at) ? p.expires_at : undefined,
    obtained_at: typeof p.obtained_at === 'number' && Number.isFinite(p.obtained_at) ? p.obtained_at : undefined,
  }
}

/**
 * Strip undefined fields so the payload passes strict JSON round-trip checks
 * enforced by `dsh-credentials-local`.
 * @param {Record<string, unknown>} obj
 * @returns {Record<string, unknown>}
 */
function compactJson(obj) {
  /** @type {Record<string, unknown>} */
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v
  }
  return out
}

/**
 * Create a credential store adapter for `dsh-hi3d/oauth`.
 * @param {any} credentials - DSH `ctx.credentials` service
 * @param {string} [key]
 */
export function createGrantStore(credentials, key = CREDENTIAL_KEY) {
  return {
    key,

    /** Read the current valid OAuth grant, or undefined. */
    async read() {
      const record = await credentials.readRecord(key)
      return parseGrantRecord(record)
    },

    /** Persist a full OAuth grant via serialized `modifyRecord`. */
    async write(grant) {
      const payload = compactJson({
        type: 'oauth',
        issuer: grant.issuer ?? '',
        resource: grant.resource ?? '',
        client_id: grant.client_id ?? '',
        redirect_uri: grant.redirect_uri,
        token_endpoint: grant.token_endpoint,
        revocation_endpoint: grant.revocation_endpoint,
        access_token: grant.access_token,
        refresh_token: grant.refresh_token,
        token_type: grant.token_type ?? 'Bearer',
        scope: grant.scope,
        expires_at: grant.expires_at,
        obtained_at: grant.obtained_at ?? Date.now(),
      })
      await credentials.modifyRecord(key, async () => ({ kind: 'grant', payload }))
      return parseGrantRecord({ kind: 'grant', payload })
    },

    /**
     * Atomically read-decide-replace the grant record under lock.
     * Mutator receives parsed grant (or undefined) and returns replacement grant or undefined to keep unchanged.
     */
    async modify(mutator) {
      const updated = await credentials.modifyRecord(key, async (current) => {
        const next = await mutator(parseGrantRecord(current))
        if (next === undefined) return undefined
        return {
          kind: 'grant',
          payload: compactJson({
            type: 'oauth',
            issuer: next.issuer ?? '',
            resource: next.resource ?? '',
            client_id: next.client_id ?? '',
            redirect_uri: next.redirect_uri,
            token_endpoint: next.token_endpoint,
            revocation_endpoint: next.revocation_endpoint,
            access_token: next.access_token,
            refresh_token: next.refresh_token,
            token_type: next.token_type ?? 'Bearer',
            scope: next.scope,
            expires_at: next.expires_at,
            obtained_at: next.obtained_at ?? Date.now(),
          }),
        }
      })
      return parseGrantRecord(updated)
    },

    /** Remove the stored OAuth grant record. */
    async clear() {
      await credentials.deleteRecord(key)
    },

    /** Describe record presence safely without values. */
    async describe() {
      return await credentials.describeRecord(key)
    },

    /**
     * Resolve optional Platform API AK/SK credentials from DSH credential refs.
     * Never throws when absent; returns undefined unless both keys exist.
     */
    async resolvePlatformBasicAuth(accessKeyRef, secretKeyRef) {
      if (typeof credentials.resolve !== 'function') return undefined
      const [ak, sk] = await Promise.all([
        credentials.resolve(accessKeyRef),
        credentials.resolve(secretKeyRef),
      ])
      if (!ak?.value || !sk?.value) return undefined
      const encoded = Buffer.from(`${ak.value}:${sk.value}`, 'utf8').toString('base64')
      return {
        header: `Basic ${encoded}`,
        source: `${ak.source}/${sk.source}`,
        secrets: [ak.value, sk.value, encoded, `Basic ${encoded}`],
      }
    },
  }
}
