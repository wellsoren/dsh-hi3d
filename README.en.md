# dsh-hi3d

**Connect Hi3D 3D generation MCP tools to DeepSeek Harness via OAuth 2.0 (PKCE, Dynamic Client Registration, and automatic token refresh).**

> Version: `0.2.0` ｜ Verified platform: Linux x64 (Node.js `v24.22.3`, DSH `0.3.0-rc.4`) ｜ macOS / Windows not yet verified

---

## Overview

DeepSeek Harness's built-in MCP client does not yet implement an OAuth flow, so pointing it directly at Hi3D's personal-credits MCP server (`https://agent.hi3d.ai/mcp`) fails repeatedly with HTTP `401`. `dsh-hi3d` adds a full OAuth 2.0 PKCE + DCR login flow, serialized credential storage with automatic refresh, and dynamic 3D tool syncing — plus optional Platform API key MCP (`https://mcp.hitem3d.ai/mcp`) support.

- **Before**: Direct `dsh-mcp-client` config to `https://agent.hi3d.ai/mcp` → repeated `401` reconnect loops.
- **After**: Run `/hi3d login` and approve once in your browser → grant saved to `ctx.credentials` and silently refreshed before expiry or on `401` → remote 3D tools register automatically on `ctx.tools`.

Key capabilities:

1. **OAuth 2.0 + PKCE (S256) + Dynamic Client Registration (RFC 7591)**: Discovers Hi3D metadata automatically and registers a public PKCE client with no static client secret.
2. **Automatic renewal with cross-process locking**: Stores the grant under `dsh-hi3d/oauth` via `ctx.credentials.modifyRecord`, preventing lost rotated refresh tokens.
3. **Loopback auto-callback + remote paste fallback**: Completes automatically when the browser runs on the same host, or accepts `/hi3d callback <url-or-code>` for remote hosts.
4. **Zero-dependency Streamable HTTP MCP client**: Handles JSON and SSE responses, `Mcp-Session-Id`, paginated `tools/list`, `404` session recovery, and one-shot `401` refresh retries.
5. **Optional Platform API AK/SK channel**: Automatically registers `hi3d_api_*` tools when `HI3D_ACCESS_KEY` and `HI3D_SECRET_KEY` are configured (covering Platform-only capabilities such as texturing and embroidery).
6. **Sidebar dashboard panel**: Adds a **Hi3D** entry (with a trailing points/status badge) to inspect auth state, credits, free quote estimates, tools & model capabilities, and recent MCP tasks.

---

## When to Use

- Reuse your existing `hi3d.ai` personal web account and credits inside DeepSeek Harness.
- Run DSH Web on a headless Linux server and keep a Hi3D session alive after a single browser approval.
- Manage Hi3D login state, refresh, tool sync, and token revocation directly from chat via `/hi3d` or `hi3d_*` tools.
- Combine personal-credits MCP and `platform.hi3d.ai` API-key MCP under one plugin.

---

## Installation and Usage

### Install

Option A (Plugins UI): Install from local path `/home/sgyy/workspace/plugins/dsh-hi3d` or the GitHub repository URL.

Option B (CLI):

```bash
dsh plugin install /home/sgyy/workspace/plugins/dsh-hi3d
```

> Reload plugins or restart DSH after installation.

### Verify (No Real Account or Credits Required)

Run unit and integration tests (uses fake credentials and mocked endpoints only):

```bash
cd /home/sgyy/workspace/plugins/dsh-hi3d
npm test
```

Verify profile configuration dump exits with `0`:

```bash
dsh --profile web --dump-config >/dev/null && echo "config OK"
```

### Daily Usage

Open **Hi3D** in the left sidebar for the visual dashboard:
- **Overview & Auth**: View login state, scopes, token expiry, start OAuth, paste remote callbacks, force refresh, sync tools, sign out, copy prompt templates, and jump to official pages.
- **Points & Quote**: View credit balance, fixed post-processing prices, and a read-only **free quote estimator** (never invokes charging `create_*` endpoints).
- **Tools & Models**: Filter/search synced tools and inspect the 2D/3D model catalog, tier mappings, and size limits.
- **Assets & Tasks**: Browse recent MCP tasks, look up any `task_id`, refresh download links for free, and jump to the web asset library.

Use the `/hi3d` slash command in chat:

```text
/hi3d status                  # Show auth state, expiry, and registered tools
/hi3d login                   # Start OAuth 2.0 login and print authorize URL
/hi3d callback <url|code>     # Finish login from a remote browser callback URL
/hi3d refresh                 # Force refresh access_token immediately
/hi3d sync                    # Reconnect MCP and refresh 3D tools
/hi3d logout                  # Revoke tokens, clear local grant, drop dynamic tools
```

Model-callable management tools are also registered: `hi3d_status`, `hi3d_login`, `hi3d_complete_login`, `hi3d_refresh`, `hi3d_sync_tools`, `hi3d_logout`, and `hi3d_call`.

### Uninstall

Run `/hi3d logout` to revoke and remove `dsh-hi3d/oauth`, then remove `dsh-hi3d` from the Plugins panel.

---

## Requirements

- **Node.js**: `>=22.19.0 || >=24.0.0` (verified on `v24.22.3`)
- **DeepSeek Harness**: `>=0.3.0-rc.4 <0.4.0` (verified on `0.3.0-rc.4`)
- **Runtime npm dependencies**: none (Node built-in ESM only)
- **Host services**: required `tools`, `credentials`; optional `authorization`, `commands`
- **Verified platforms**: Linux x64 (unit/integration tests, DSH schema check, config dump, live OAuth discovery & DCR probe); macOS and Windows not yet verified
- **Optional credentials**: set `HI3D_ACCESS_KEY` and `HI3D_SECRET_KEY` (fake example: `ak_demo_xxx` / `sk_demo_yyy`) to enable Platform API MCP

---

## Boundaries and Limitations

- **Does not proxy the web-only chat model**: The built-in `GPT-6 Astra` agent is not exposed via official API/MCP; this plugin never reverse-engineers private web endpoints.
- **2D image generation is available via official MCP**: After authenticating to `agent.hi3d.ai/mcp`, `quote_image_generation` / `create_image_generation` are live-synced (supporting `Nano-Banana 2`, `Nano-Banana-Pro`, `Seedream v5.5`, `GPT Image 2.6 Flare`, and `GPT Image 2.6 Sunburst`).
- **Cannot skip initial user consent**: First-time sign-in and OAuth approval must be completed by you in a browser; automatic renewal handles subsequent requests.
- **MCP tools only**: Features absent from `tools/list` on `agent.hi3d.ai/mcp` or `mcp.hitem3d.ai/mcp` are not exposed.
- **Not yet verified**: Credit-consuming generation calls, long-term `refresh_token` expiration lifetime, and macOS / Windows browser auto-launching.
- **Escape hatch**: Use `hi3d_call` to invoke any raw upstream tool name directly, or set `enablePlatformMcp: false` / `autoConnect: false` in config.

See [Instructions.en.md](./Instructions.en.md) (中文：[Instructions.md](./Instructions.md)) for the full boundary table, configuration reference, and architecture details.

---

## Performance and Security

- **Measured results**: 21 tests pass in ~`657 ms`; live discovery and DCR against `agent.hi3d.ai` return HTTP `200` with `token_endpoint_auth_method: "none"` (zero credits consumed).
- **Failure policy**: Callback listener binds strictly to loopback hosts (`127.0.0.1` by default); endpoints must use `https://` (or loopback `http://` for tests); `state` is verified with `timingSafeEqual`; `401` triggers one automatic refresh retry and `404` triggers one session re-initialization.
- **Secret handling**: Grants are stored only in `ctx.credentials`; errors, logs, tool outputs, and URLs redact `access_token`, `refresh_token`, `code`, and `Bearer`/`Basic` headers; browser launching uses `execFile` without shell interpolation.

---

## Notes

- **Upgrading**: Reload the plugin or restart DSH after upgrading; the saved `dsh-hi3d/oauth` record persists.
- **Credential rotation**: If you revoke access or change your password on Hi3D, run `/hi3d logout` followed by `/hi3d login`.
- **Remote DSH Web**: When your browser redirects to an unreachable `http://127.0.0.1:<port>/callback?...`, copy the full URL from the address bar and run `/hi3d callback <url>`.
- **Coexisting plugins**: Compatible with `dsh-secret-redaction`. If you already mounted `mcp.hitem3d.ai/mcp` manually with `@deepseek-ai/dsh-mcp-client`, set `enablePlatformMcp: false` to avoid duplicate tools.
- **Test fixtures**: Tests use fake credentials only; never commit or paste real tokens or AK/SK values.

---

## Acknowledgements

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) for the `ctx.credentials`, `ctx.authorization`, `ctx.tools`, and `ctx.commands` capability seams.
- [Hi3D](https://www.hi3d.ai/) for publishing standard OAuth 2.0 personal-credits MCP (`https://agent.hi3d.ai/mcp`) and developer API documentation ([docs.hi3d.ai](https://docs.hi3d.ai/)).

---

## License

Released under the [MIT](./LICENSE) license.
