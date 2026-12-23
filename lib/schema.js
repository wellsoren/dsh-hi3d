/**
 * JSON Schema sanitization and deterministic tool naming for DSH's ToolRuntime.
 * DSH enforces a strict JSON Schema subset on outputs and recommends clean
 * object-rooted input schemas with names matching /^[A-Za-z0-9_-]{1,64}$/.
 */
import { createHash } from 'node:crypto'

const MAX_TOOL_NAME_LEN = 64
const SAFE_SEGMENT = /[^A-Za-z0-9_-]/g
const VALID_SCALAR_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])

/**
 * Derive a stable DeepSeek-compatible tool name from `(prefix, rawName)`.
 * If sanitization or truncation changes the name, append a deterministic hash
 * so distinct upstream tool names never collide.
 * @param {string} prefix
 * @param {string} rawName
 * @returns {string}
 */
export function normalizeToolName(prefix, rawName) {
  const cleanPrefix = String(prefix || 'hi3d').replace(SAFE_SEGMENT, '_')
  const combined = `${cleanPrefix}_${String(rawName || '')}`
  const sanitized = combined.replace(SAFE_SEGMENT, '_')
  if (sanitized === combined && sanitized.length <= MAX_TOOL_NAME_LEN) {
    return sanitized
  }
  const hash = createHash('sha256').update(`${prefix}\0${rawName}`).digest('hex').slice(0, 12)
  const budget = Math.max(1, MAX_TOOL_NAME_LEN - hash.length - 1)
  return `${sanitized.slice(0, budget)}_${hash}`
}

/**
 * Sanitize one schema node into DSH's supported JSON Schema subset.
 * Unsupported keywords are omitted rather than throwing during tool sync.
 * @param {unknown} node
 * @returns {Record<string, unknown>}
 */
export function sanitizeSchemaNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return {}
  const src = /** @type {Record<string, unknown>} */ (node)
  /** @type {Record<string, unknown>} */
  const out = {}

  if (typeof src.description === 'string') out.description = src.description
  if (typeof src.title === 'string') out.title = src.title

  // Handle nullable / union `type` arrays cleanly by picking the first non-null type
  let resolvedType = undefined
  if (typeof src.type === 'string' && VALID_SCALAR_TYPES.has(src.type)) {
    resolvedType = src.type
  } else if (Array.isArray(src.type)) {
    const candidates = src.type.filter(t => typeof t === 'string' && VALID_SCALAR_TYPES.has(t))
    resolvedType = candidates.find(t => t !== 'null') ?? candidates[0]
  }

  // Convert simple anyOf/oneOf containing null into the non-null branch
  if (resolvedType === undefined && (Array.isArray(src.anyOf) || Array.isArray(src.oneOf))) {
    const branches = /** @type {unknown[]} */ (src.anyOf ?? src.oneOf)
    const nonNull = branches.filter(b => b && typeof b === 'object' && !Array.isArray(b) && /** @type {any} */ (b).type !== 'null')
    if (nonNull.length === 1) {
      const inner = sanitizeSchemaNode(nonNull[0])
      return { ...inner, ...(out.description ? { description: out.description } : {}) }
    }
  }

  if (resolvedType !== undefined) {
    out.type = resolvedType
  }

  if (resolvedType === 'object') {
    /** @type {Record<string, Record<string, unknown>>} */
    const props = {}
    if (src.properties && typeof src.properties === 'object' && !Array.isArray(src.properties)) {
      for (const [key, val] of Object.entries(src.properties)) {
        props[key] = sanitizeSchemaNode(val)
      }
    }
    out.properties = props
    if (Array.isArray(src.required)) {
      const validReq = src.required.filter(k => typeof k === 'string' && Object.hasOwn(props, k))
      if (validReq.length > 0) out.required = [...new Set(validReq)]
    }
    if (typeof src.additionalProperties === 'boolean') {
      out.additionalProperties = src.additionalProperties
    }
  } else if (resolvedType === 'array') {
    if (src.items && typeof src.items === 'object' && !Array.isArray(src.items)) {
      out.items = sanitizeSchemaNode(src.items)
    } else {
      out.items = {}
    }
  }

  if (Array.isArray(src.enum) && resolvedType !== 'object' && resolvedType !== 'array') {
    const scalars = src.enum.filter(v => v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    if (scalars.length > 0) out.enum = scalars
  }
  if (
    src.const !== undefined
    && (src.const === null || typeof src.const === 'string' || typeof src.const === 'number' || typeof src.const === 'boolean')
    && resolvedType !== 'object'
    && resolvedType !== 'array'
  ) {
    out.const = src.const
  }

  if (src.default !== undefined) {
    try {
      out.default = JSON.parse(JSON.stringify(src.default))
    } catch {
      // skip non-JSON-safe defaults
    }
  }

  return out
}

/**
 * Guarantee an object-rooted input schema accepted by ToolRuntime.
 * @param {unknown} rawSchema
 * @returns {Record<string, unknown>}
 */
export function sanitizeInputSchema(rawSchema) {
  const sanitized = sanitizeSchemaNode(rawSchema)
  if (sanitized.type === 'object') return sanitized
  return {
    type: 'object',
    properties: {},
    additionalProperties: true,
    ...(typeof sanitized.description === 'string' ? { description: sanitized.description } : {}),
  }
}

/**
 * Render MCP content blocks to plain text for Native model context.
 * @param {unknown[]} content
 * @param {string} [fallbackName]
 * @returns {string}
 */
export function extractMcpText(content, fallbackName = 'hi3d') {
  if (!Array.isArray(content) || content.length === 0) {
    return `(no content returned by ${fallbackName})`
  }
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') {
      parts.push(String(block))
      continue
    }
    const item = /** @type {Record<string, unknown>} */ (block)
    if (item.type === 'text' && typeof item.text === 'string') {
      parts.push(item.text)
    } else if (item.type === 'resource_link') {
      parts.push(`[resource: ${item.name ?? item.uri ?? 'link'}] ${item.uri ?? ''}`.trim())
    } else if (item.type === 'resource' && item.resource && typeof item.resource === 'object') {
      const res = /** @type {Record<string, unknown>} */ (item.resource)
      parts.push(typeof res.text === 'string' ? res.text : `[resource: ${res.uri ?? 'embedded'}]`)
    } else if (item.type === 'image') {
      parts.push(`[image: ${item.mimeType ?? 'image/*'} returned]`)
    } else if (item.type === 'audio') {
      parts.push(`[audio: ${item.mimeType ?? 'audio/*'} returned]`)
    } else {
      try {
        parts.push(JSON.stringify(item))
      } catch {
        parts.push('[unserializable content block]')
      }
    }
  }
  return parts.join('\n')
}
