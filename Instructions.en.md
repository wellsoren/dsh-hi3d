# dsh-hi3d Technical Instructions

This document is for maintainers and advanced users. It covers internal mechanisms, configuration options, boundary behavior, verification commands, and source layout. For everyday usage, see [README.en.md](./README.en.md).

## 1. Mechanisms

### 1.1 OAuth 2.0 Discovery and Dynamic Client Registration

1. Fetches RFC 9728 protected-resource metadata from `https://agent.hi3d.ai/.well-known/oauth-protected-resource/mcp` (falling back to `/.well-known/oauth-protected-resource`).
2. Fetches RFC 8414 authorization-server metadata from `/.well-known/oauth-authorization-server` (falling back to `/.well-known/openid-configuration`).
   - Verified live on 2026-12-23:
     - `issuer`: `https://agent.hi3d.ai`
     - `authorization_endpoint`: `https://www.hi3d.ai/authorize`
     - `token_endpoint`: `https://www.hi3d.ai/aigc/api/auth/mcp/token`
     - `registration_endpoint`: `https://www.hi3d.ai/aigc/api/auth/mcp/register`
     - `revocation_endpoint`: `https://www.hi3d.ai/aigc/api/auth/mcp/revoke`
     - `scopes_supported`: `["account:read", "generation:create", "task:read"]`
3. Starts a loopback HTTP server (default `127.0.0.1:0/callback`) to determine the actual `redirect_uri`.
4. If no static `clientId` is configured, registers a public PKCE client via `registration_endpoint` (`token_endpoint_auth_method: "none"`).
5. Generates an S256 `code_verifier` / `code_challenge` pair and CSRF `state`, then builds the authorize URL (with RFC 8707 `resource` parameter).
6. Listens on the loopback server while also allowing manual completion via `/hi3d callback <url|code>` or `hi3d_complete_login`.
7. Exchanges the code and stores the grant under `dsh-hi3d/oauth` (`kind: 'grant'`) via `ctx.credentials`.

### 1.2 Automatic Refresh and Concurrency Control

- Before each request to `agent.hi3d.ai/mcp`, checks `Date.now() >= expires_at - refreshSkewMs` (default 120s).
- Coalesces concurrent refreshes in-process via `inflightRefresh`, and serializes cross-process rotation through `ctx.credentials.modifyRecord()` (re-checking whether another process already refreshed while waiting).
- On HTTP `401`, performs one forced refresh and replays the request. On `invalid_grant` or missing `refresh_token`, moves status to `expired` and asks the user to run `/hi3d login`.
- Omits `scope` on refresh by default per RFC 6749 §6.

### 1.3 Streamable HTTP MCP Client

- Protocol version: `2025-03-26`, sending `initialize` + `notifications/initialized`.
- Parses both `application/json` and `text/event-stream` (multi-line `data:` frames matched by `id`).
- Tracks `Mcp-Session-Id`; on HTTP `404` for an existing session, resets and re-initializes once.
- Sanitizes remote `inputSchema` (strips unsupported keywords, resolves simple `null` unions, drops dangling `required` keys) and normalizes tool names to `[A-Za-z0-9_-]{1,64}` with a deterministic SHA-256 suffix when truncated or lossy.
- Declares DSH `0.3.0-rc.4` mandatory `ToolOutputDefinition` (`schema` + `render`) on every registered tool.

### 1.4 Sidebar Panel & Same-Origin API (v0.2.0)

- `client.js` is a zero-build script loaded via `window.__ModuleLoader__.load`, registering three slots:
  - `sidebar.panellist` (`id: 'dsh-hi3d'`): sidebar icon and label.
  - `sidebar.panellist.trailing` (`id: 'dsh-hi3d'`): non-interactive points badge / status dot.
  - `main` (`key: 'dsh-hi3d'`): full-page dashboard with 4 tabs.
- `lib/routes.js` mounts `/api/dsh-hi3d/*` via `ctx.connection.fetch.register()` (`overview`, `status`, `balance`, `capabilities`, `tasks`, `task`, `quote`, `login`, `callback`, `cancel`, `refresh`, `sync`, `logout`).
- Security invariants: OAuth tokens and AK/SK never leave the Host process; `/api/dsh-hi3d/quote` allowlists only the 6 free `quote_*` tools and never exposes charging `create_*` tools; client links and thumbnails enforce `http:` / `https:` URLs only.

## 2. Configuration

Configure under `config:` on the `dsh-hi3d` entry in `cordis.patch.yml`:

| Field | Default | Description |
| --- | --- | --- |
| `resourceUrl` | `https://agent.hi3d.ai/mcp` | Personal-credits MCP endpoint |
| `authServerUrl` | `https://agent.hi3d.ai` | Fallback OAuth issuer URL |
| `callbackHost` | `127.0.0.1` | Callback bind host (loopback only) |
| `callbackPort` | `0` | Callback bind port (`0` = ephemeral) |
| `callbackPath` | `/callback` | Callback path |
| `clientName` | `DeepSeek Harness (dsh-hi3d)` | Client name sent during DCR |
| `clientId` | `""` | Static `client_id` (skips DCR when set) |
| `scopes` | `["account:read","generation:create","task:read"]` | Requested OAuth scopes |
| `includeResourceParam` | `true` | Send RFC 8707 `resource` on authorize/token calls |
| `toolPrefix` | `hi3d` | Prefix for registered tools (`<prefix>_api` for Platform) |
| `autoConnect` | `true` | Sync MCP tools on startup if credentials exist |
| `openBrowser` | `false` | Try opening the authorize URL in local browser |
| `requestTimeoutMs` | `30000` | Timeout for OAuth and metadata/list requests (ms) |
| `toolCallTimeoutMs` | `120000` | Timeout for 3D tool calls (ms) |
| `loginTimeoutMs` | `300000` | Timeout waiting for OAuth callback (ms) |
| `refreshSkewMs` | `120000` | Early refresh window before expiry (ms) |
| `allowInsecureLoopbackHttp` | `true` | Allow `http://` on loopback hosts for tests |
| `enablePlatformMcp` | `true` | Sync Platform MCP when AK/SK refs exist |
| `platformMcpUrl` | `https://mcp.hitem3d.ai/mcp` | Platform API MCP endpoint |
| `platformAccessKeyRef` | `HI3D_ACCESS_KEY` | Access Key credential ref name |
| `platformSecretKeyRef` | `HI3D_SECRET_KEY` | Secret Key credential ref name |

## 3. Boundaries

| Case | Behavior | Notes |
| --- | --- | --- |
| Built-in `GPT-6 Astra` Agent | Unsupported | Not exposed via official API/MCP; no reverse proxying |
| 2D text-to-image & editing models | Supported (live-verified) | Exposed by `agent.hi3d.ai/mcp` via `quote_image_generation` / `create_image_generation` |
| Initial OAuth login & consent | User completes in browser | Cannot bypass CAPTCHA or consent |
| Live OAuth sign-in & `refresh_token` renewal | Verified (2026-12-23) | ~1h access token lifetime; live `hi3d_refresh` succeeded |
| Remote host / unreachable loopback | `/hi3d callback <url|code>` | Validates `state` in constant time when present |
| `openBrowser: true` on headless host | Skips cleanly with reason | Does not fail login |
| Concurrent refresh of rotating token | Coalesced + `modifyRecord` lock | Prevents overwriting rotated refresh token |
| Near-expiry access token | Auto-refreshes via `refresh_token` | Default skew: 120s |
| Upstream HTTP `401` | Refreshes and retries once | Prevents infinite retry loop |
| Upstream MCP HTTP `404` session loss | Re-initializes and retries once | Recovers long-lived sessions |
| Credit-consuming generation calls | Not yet verified | Only read-only `get_capabilities` / `get_balance` live-tested |
| macOS / Windows browser launching | Not yet verified | Implemented, not live-tested on those OSes |
| Secrets in errors and outputs | Redacted to `[redacted]` | Covers Bearer/Basic/query/JSON secret fields |

## 4. Verification Commands

```bash
# 1. Run unit and integration tests (fake fixtures in temp/)
cd /home/sgyy/workspace/plugins/dsh-hi3d
DSH_HI3D_TEST_TMP=/home/sgyy/workspace/temp/dsh-hi3d npm test

# 2. Validate output schemas against DSH 0.3.0-rc.4
node --input-type=module -e "
import { assertSupportedJsonSchema } from '/usr/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-tools/lib/index.js';
import { apply } from './index.js';
const tools = new Map();
apply({
  logger: { info(){}, warn(){}, error(){}, debug(){} },
  credentials: { async readRecord(){}, async describeRecord(){ return { configured:false, writable:true }; }, async modifyRecord(){}, async deleteRecord(){}, async resolve(){} },
  tools: { register(d) { tools.set(d.name, d); return () => tools.delete(d.name); } },
  inject() {},
  effect(fn) { return fn(); },
}, { autoConnect: false });
for (const [name, def] of tools) {
  assertSupportedJsonSchema(def.output.schema);
  console.log('schema OK:', name);
}
"

# 3. Profile config regression check
dsh --profile web --dump-config >/dev/null && echo "config OK"
```

## 5. Layout

```text
dsh-hi3d/
├── index.js                  # Cordis entry: core tools, authorization flow, /hi3d command
├── lib/
│   ├── config.js             # Defaults, loopback/HTTPS checks, normalization
│   ├── redact.js             # Secret and URL query parameter redaction
│   ├── schema.js             # Tool naming, schema sanitization, MCP text projection
│   ├── oauth.js              # RFC 9728/8414 discovery, DCR, PKCE, callback server, tokens
│   ├── mcp.js                # Zero-dependency Streamable HTTP MCP client
│   ├── store.js              # ctx.credentials adapter (serialized modifyRecord)
│   ├── routes.js             # /api/dsh-hi3d/* same-origin API routes
│   └── session.js            # Hi3dManager state machine and dynamic tool lifecycle
├── client.js                 # Zero-build sidebar entry, trailing badge, and dashboard panel
├── test/
│   ├── oauth.test.mjs
│   ├── mcp.test.mjs
│   ├── schema-and-store.test.mjs
│   ├── routes.test.mjs
│   └── plugin.test.mjs
├── locale/
│   ├── zh.json
│   └── en.json
├── cordis.patch.yml          # DSH loader patch
├── icon.svg
├── package.json
├── README.md / README.en.md
├── Instructions.md / Instructions.en.md
└── LICENSE
```
