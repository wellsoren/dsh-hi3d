window.__ModuleLoader__.load({
  id: 'dsh-hi3d',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useCallback, useRef } = React

    const NS = 'dsh-hi3d'
    const PANEL_ID = 'dsh-hi3d'
    const API = '/api/dsh-hi3d'
    const SIGNAL_POLL_MS = 60_000

    const EXTERNAL_LINKS = {
      assets: 'https://www.hi3d.ai/zh/assets',
      pricing: 'https://www.hi3d.ai/zh/pricing',
      platformKeys: 'https://platform.hi3d.ai/console/apiKey',
      docs: 'https://docs.hi3d.ai/',
    }

    const PROMPT_TEMPLATES = [
      {
        id: 'balance',
        zhTitle: '查询余额与能力',
        enTitle: 'Check balance & models',
        zhText: '用 Hi3D 工具查一下我当前的积分余额，并列出可用的 2D 和 3D 模型档位（不要提交生成）。',
        enText: 'Use Hi3D tools to check my current credit balance and list available 2D and 3D model tiers (do not submit generation).',
      },
      {
        id: 'quote3d',
        zhTitle: '图片建模免费报价',
        enTitle: 'Free quote for Image-to-3D',
        zhText: '先用 Hi3D 对我上传的图片做一次 v3.0 高质版（带贴图+PBR）的免费报价，告诉我扣多少积分，等我确认后再生成。',
        enText: 'Use Hi3D to run a free v3.0 quality (textured + PBR) quote for my uploaded image and tell me the cost before generating.',
      },
      {
        id: 'multiview',
        zhTitle: '先出四视图再建模',
        enTitle: 'Generate multi-view first',
        zhText: '用 Hi3D 的 Nano-Banana-Pro 以文生图多视图模式（multi_view=true）生成角色前后左右四视图，再给我建模报价。',
        enText: 'Use Hi3D Nano-Banana-Pro with multi_view=true to generate front/back/left/right views, then quote 3D generation.',
      },
      {
        id: 'tasks',
        zhTitle: '查看近期任务',
        enTitle: 'List recent MCP tasks',
        zhText: '列出我最近的 Hi3D MCP 任务，如果已成功就帮我刷新最新预览与模型查看链接。',
        enText: 'List my recent Hi3D MCP tasks and refresh preview/model links for any completed ones.',
      },
    ]

    const zh = {
      'panel.title': 'Hi3D',
      'panel.subtitle': '个人积分 OAuth MCP · 3D 与 2D 创作工作台状态面板',
      'status.authorized': '已登录',
      'status.authorizing': '等待授权',
      'status.expired': '已过期',
      'status.error': '异常',
      'status.unconfigured': '未登录',
      'tab.overview': '概览与登录',
      'tab.points': '积分与报价',
      'tab.tools': '工具与能力',
      'tab.assets': '资产与任务',
      'action.refreshAll': '刷新',
      'action.login': '发起授权登录',
      'action.submitCallback': '提交回调',
      'action.cancel': '取消等待',
      'action.forceRefresh': '立即续期令牌',
      'action.syncTools': '重新同步工具',
      'action.logout': '退出登录',
      'action.confirmLogout': '确认退出',
      'action.copy': '复制',
      'action.copied': '已复制',
      'action.copyFailed': '复制失败',
      'notice.copyFailed': '复制失败，请手动选中文本复制。',
      'action.open': '打开',
      'action.quote': '免费报价试算',
      'action.queryTask': '查询任务',
      'action.refreshLinks': '刷新下载链接',
      'action.reloadTasks': '刷新列表',
      'kpi.auth': '登录状态',
      'kpi.points': '可用个人积分',
      'kpi.tools': '已注册工具',
      'kpi.tasks': '近期 MCP 任务',
      'kpi.autoRenew': '支持自动续期',
      'kpi.noRenew': '无 refresh_token',
      'kpi.expiresIn': '剩余 {min} 分钟',
      'kpi.expiredNow': '已到期',
      'kpi.notSignedIn': '尚未登录',
      'kpi.billingPersonal': '主站个人积分',
      'kpi.clickTab': '查看详情',
      'auth.title': 'OAuth 2.0 授权与会话管理',
      'auth.callbackHint': '如果浏览器与 DSH 不在同一台机器，授权跳转到无法打开的 127.0.0.1 页面时，请复制地址栏完整 URL 粘贴到这里：',
      'auth.callbackPlaceholder': 'http://127.0.0.1:.../callback?code=...&state=...',
      'auth.authorizeLink': '授权链接',
      'auth.redirectUri': '回调地址',
      'auth.scope': '授权范围',
      'auth.expiresAt': '令牌过期时间',
      'auth.lastRefresh': '最近续期',
      'auth.lastSync': '最近同步工具',
      'auth.personalMcp': '个人积分 MCP',
      'auth.platformMcp': '开发者 API MCP',
      'auth.configured': '已配置 AK/SK',
      'auth.notConfigured': '未配置',
      'auth.disabled': '已禁用',
      'auth.logoutWarn': '将尝试向服务端吊销令牌，并清除本地凭据与动态工具。',
      'health.title': '连接状态与只读配置',
      'links.title': '快捷入口',
      'links.assets': '主站资产库',
      'links.pricing': '定价与充值',
      'links.platformKeys': 'API 密钥管理',
      'links.docs': '开发者文档',
      'prompts.title': '常用对话指令模板',
      'points.fixedTitle': '后处理与浮雕固定单价',
      'points.texture': '独立贴纹理',
      'points.split': '模型拆件',
      'points.multicolor': '模型多色',
      'points.relief': '图片浮雕（EXR 深度图）',
      'points.quoteTitle': '免费报价试算器（只读，不提交扣费）',
      'points.quoteNote': '仅调用免费报价接口（quote_*），绝不会触发 create_* 扣积分操作。',
      'points.quoteType': '任务类型',
      'points.version': '3D 模型版本',
      'points.tier': '档位',
      'points.genType': '生成内容',
      'points.genBoth': '模型 + 贴图',
      'points.genOnly': '仅模型（白模）',
      'points.pbr': '开启 PBR 材质（+5 积分）',
      'points.license': '模型许可',
      'points.imageModel': '2D 生图模型',
      'points.multiView': '多视图模式（4 张独立图）',
      'points.splitType': '拆件类型',
      'points.splitLevel': '通用精细度',
      'points.removeBg': '去背景',
      'points.quoteResult': '报价结果',
      'points.needLogin': '请先完成 Hi3D 授权登录后再查询积分或报价。',
      'tools.searchPlaceholder': '搜索工具名或描述…',
      'tools.catAll': '全部',
      'tools.catImage': '2D 生图',
      'tools.cat3d': '3D 生成',
      'tools.catPost': '后处理 & 浮雕',
      'tools.catAccount': '账户 & 任务',
      'tools.catPlatform': '平台 API',
      'tools.capTitle': '模型能力与参数映射（get_capabilities）',
      'tools.mappingNote': '对外产品名与后端参数映射：quality → standard · master → quality · flash → fast；单图 ≤ {imgMb} MB，模型 ≤ {modelMb} MB；浮雕当前仅输出 EXR 深度图（非可直接打印网格）。',
      'tools.empty': '没有匹配的工具。',
      'tools.notSynced': '登录后会自动同步远端工具清单。',
      'assets.lookupTitle': '按任务 ID 查询 / 刷新下载链接（不扣积分）',
      'assets.lookupPlaceholder': '输入 Hi3D task_id…',
      'assets.listTitle': '近期 MCP 任务与资产',
      'assets.emptyTitle': '暂无 MCP 任务记录',
      'assets.emptyDesc': '官方 MCP 仅返回通过 MCP 提交的近期任务；网页端手动创建的历史资产请前往主站资产库查看。',
      'assets.modelPage': '主站 3D 查看',
      'assets.download': '下载 / 查看原图',
      'assets.taskResult': '查询结果',
      'badge.pointsAria': 'Hi3D 可用积分 {points}',
      'badge.signedOutAria': 'Hi3D 未登录',
      'common.loading': '加载中…',
      'common.yes': '是',
      'common.no': '否',
      'common.none': '—',
    }

    const en = {
      'panel.title': 'Hi3D',
      'panel.subtitle': 'Personal-credits OAuth MCP · 3D & 2D Studio Status Panel',
      'status.authorized': 'Signed in',
      'status.authorizing': 'Authorizing',
      'status.expired': 'Expired',
      'status.error': 'Error',
      'status.unconfigured': 'Signed out',
      'tab.overview': 'Overview & Auth',
      'tab.points': 'Points & Quote',
      'tab.tools': 'Tools & Models',
      'tab.assets': 'Assets & Tasks',
      'action.refreshAll': 'Refresh',
      'action.login': 'Sign in with OAuth',
      'action.submitCallback': 'Submit callback',
      'action.cancel': 'Cancel',
      'action.forceRefresh': 'Refresh token',
      'action.syncTools': 'Sync tools',
      'action.logout': 'Sign out',
      'action.confirmLogout': 'Confirm sign out',
      'action.copy': 'Copy',
      'action.copied': 'Copied',
      'action.copyFailed': 'Failed',
      'notice.copyFailed': 'Copy failed; please select and copy manually.',
      'action.open': 'Open',
      'action.quote': 'Get free quote',
      'action.queryTask': 'Query task',
      'action.refreshLinks': 'Refresh links',
      'action.reloadTasks': 'Reload',
      'kpi.auth': 'Auth status',
      'kpi.points': 'Available points',
      'kpi.tools': 'Registered tools',
      'kpi.tasks': 'Recent MCP tasks',
      'kpi.autoRenew': 'Auto-renew enabled',
      'kpi.noRenew': 'No refresh_token',
      'kpi.expiresIn': '{min}m left',
      'kpi.expiredNow': 'Expired',
      'kpi.notSignedIn': 'Not signed in',
      'kpi.billingPersonal': 'Personal web points',
      'kpi.clickTab': 'View details',
      'auth.title': 'OAuth 2.0 Authorization & Session',
      'auth.callbackHint': 'If your browser runs on another host and redirects to an unreachable 127.0.0.1 URL, copy the full URL from the address bar and paste it here:',
      'auth.callbackPlaceholder': 'http://127.0.0.1:.../callback?code=...&state=...',
      'auth.authorizeLink': 'Authorize URL',
      'auth.redirectUri': 'Redirect URI',
      'auth.scope': 'Scopes',
      'auth.expiresAt': 'Token expires',
      'auth.lastRefresh': 'Last refreshed',
      'auth.lastSync': 'Last tool sync',
      'auth.personalMcp': 'Personal MCP',
      'auth.platformMcp': 'Platform API MCP',
      'auth.configured': 'AK/SK configured',
      'auth.notConfigured': 'Not configured',
      'auth.disabled': 'Disabled',
      'auth.logoutWarn': 'Revokes tokens (best-effort), removes local grant, and unregisters dynamic tools.',
      'health.title': 'Connection Health & Active Config',
      'links.title': 'Quick Links',
      'links.assets': 'Web Asset Library',
      'links.pricing': 'Pricing & Top-up',
      'links.platformKeys': 'Platform API Keys',
      'links.docs': 'Developer Docs',
      'prompts.title': 'Prompt Templates',
      'points.fixedTitle': 'Fixed Post-processing & Relief Prices',
      'points.texture': 'Standalone Texturing',
      'points.split': 'Model Splitting',
      'points.multicolor': 'Multicolor',
      'points.relief': 'Image to Relief (EXR depth map)',
      'points.quoteTitle': 'Free Quote Estimator (read-only)',
      'points.quoteNote': 'Calls free quote_* tools only; never invokes charging create_* tools.',
      'points.quoteType': 'Task type',
      'points.version': '3D version',
      'points.tier': 'Tier',
      'points.genType': 'Output',
      'points.genBoth': 'Geometry + texture',
      'points.genOnly': 'Geometry only',
      'points.pbr': 'Enable PBR (+5 points)',
      'points.license': 'License',
      'points.imageModel': '2D model',
      'points.multiView': 'Multi-view (4 images)',
      'points.splitType': 'Split type',
      'points.splitLevel': 'General detail level',
      'points.removeBg': 'Remove background',
      'points.quoteResult': 'Quote result',
      'points.needLogin': 'Sign in to Hi3D first to check balance or run quotes.',
      'tools.searchPlaceholder': 'Search tool name or description…',
      'tools.catAll': 'All',
      'tools.catImage': '2D Image',
      'tools.cat3d': '3D Gen',
      'tools.catPost': 'Post & Relief',
      'tools.catAccount': 'Account & Tasks',
      'tools.catPlatform': 'Platform API',
      'tools.capTitle': 'Model Capabilities & Mapping (get_capabilities)',
      'tools.mappingNote': 'Public-to-backend tier mapping: quality → standard · master → quality · flash → fast; image ≤ {imgMb} MB, model ≤ {modelMb} MB; relief outputs an EXR depth map (not a printable mesh).',
      'tools.empty': 'No matching tools.',
      'tools.notSynced': 'Sign in to sync remote tools automatically.',
      'assets.lookupTitle': 'Lookup Task ID / Refresh Download Links (free)',
      'assets.lookupPlaceholder': 'Enter Hi3D task_id…',
      'assets.listTitle': 'Recent MCP Tasks & Assets',
      'assets.emptyTitle': 'No MCP tasks yet',
      'assets.emptyDesc': 'The official MCP only lists recent tasks created via MCP. Open the web asset library for older web-created assets.',
      'assets.modelPage': 'Open in 3D viewer',
      'assets.download': 'Download / view',
      'assets.taskResult': 'Lookup result',
      'badge.pointsAria': 'Hi3D points {points}',
      'badge.signedOutAria': 'Hi3D signed out',
      'common.loading': 'Loading…',
      'common.yes': 'Yes',
      'common.no': 'No',
      'common.none': '—',
    }

    const CSS = `
.h3d-root{display:flex;flex-direction:column;height:100%;overflow:auto;padding:20px 24px 32px;box-sizing:border-box;color:var(--dsw-alias-label-primary,#111827);background:var(--dsw-alias-bg-base,transparent);font-family:var(--dsw-font-sans,system-ui,-apple-system,sans-serif);font-size:13px;line-height:1.5}
.h3d-wrap{max-width:1080px;width:100%;margin:0 auto;display:flex;flex-direction:column;gap:16px}
.h3d-header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.h3d-brand{display:flex;align-items:center;gap:10px}
.h3d-title{margin:0;font-size:20px;font-weight:700;letter-spacing:-0.01em}
.h3d-subtitle{margin:2px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}
.h3d-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.h3d-pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;border:1px solid transparent}
.h3d-pill-ok{background:rgba(16,185,129,.12);color:#059669;border-color:rgba(16,185,129,.28)}
.h3d-pill-warn{background:rgba(245,158,11,.14);color:#b45309;border-color:rgba(245,158,11,.32)}
.h3d-pill-err{background:rgba(239,68,68,.12);color:#dc2626;border-color:rgba(239,68,68,.28)}
.h3d-pill-muted{background:rgba(107,114,128,.12);color:var(--dsw-alias-label-secondary,#6b7280);border-color:rgba(107,114,128,.25)}
.h3d-dot{width:7px;height:7px;border-radius:50%;display:inline-block;background:currentColor}
.h3d-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.h3d-card{background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.06));border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:8px}
.h3d-kpi-btn{cursor:pointer;text-align:left;transition:border-color .15s,transform .1s}
.h3d-kpi-btn:hover{border-color:var(--dsw-alias-state-business-primary,#10b981)}
.h3d-kpi-label{font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}
.h3d-kpi-val{font-size:22px;font-weight:700;line-height:1.2}
.h3d-kpi-sub{font-size:11px;color:var(--dsw-alias-label-tertiary,#8b949e)}
.h3d-tabs{display:flex;flex-wrap:wrap;gap:6px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));padding-bottom:8px}
.h3d-tab{appearance:none;background:transparent;border:1px solid transparent;border-radius:8px;padding:6px 12px;font-size:13px;font-weight:500;cursor:pointer;color:var(--dsw-alias-label-secondary,#6b7280)}
.h3d-tab:hover{color:var(--dsw-alias-label-primary,#111827);background:rgba(128,128,128,.08)}
.h3d-tab-active{color:var(--dsw-alias-label-primary,#111827);background:var(--dsw-alias-bg-layer-2,rgba(16,185,129,.12));border-color:rgba(16,185,129,.35);font-weight:600}
.h3d-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.08));color:var(--dsw-alias-label-primary,#111827);border-radius:8px;padding:6px 12px;font-size:12px;font-weight:500;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.h3d-btn:hover:not(:disabled){border-color:var(--dsw-alias-state-business-primary,#10b981)}
.h3d-btn:disabled{opacity:.55;cursor:not-allowed}
.h3d-btn-primary{background:#10b981;color:#052e16;border-color:#059669;font-weight:600}
.h3d-btn-primary:hover:not(:disabled){background:#34d399;border-color:#10b981}
.h3d-btn-danger{color:#dc2626;border-color:rgba(239,68,68,.38);background:rgba(239,68,68,.08)}
.h3d-btn-danger:hover:not(:disabled){background:rgba(239,68,68,.16)}
.h3d-input,.h3d-select{background:var(--dsw-alias-bg-base,rgba(0,0,0,.04));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));color:var(--dsw-alias-label-primary,#111827);border-radius:8px;padding:6px 10px;font-size:12px;outline:none;box-sizing:border-box}
.h3d-input:focus,.h3d-select:focus{border-color:#10b981}
.h3d-grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}
.h3d-sec-title{margin:0;font-size:14px;font-weight:600}
.h3d-kv{display:grid;grid-template-columns:130px 1fr;gap:6px 12px;font-size:12px;align-items:baseline}
.h3d-k{color:var(--dsw-alias-label-secondary,#6b7280)}
.h3d-v{word-break:break-all;font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px}
.h3d-mono{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)}
.h3d-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.h3d-notice{padding:10px 12px;border-radius:8px;font-size:12px;border:1px solid rgba(16,185,129,.3);background:rgba(16,185,129,.08);word-break:break-word}
.h3d-err{padding:10px 12px;border-radius:8px;font-size:12px;border:1px solid rgba(239,68,68,.35);background:rgba(239,68,68,.09);color:#dc2626;word-break:break-word}
.h3d-tool-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:10px}
.h3d-tool-card{background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.05));border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:6px}
.h3d-tool-desc{font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.h3d-pre{margin:0;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-base,rgba(0,0,0,.06));border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));font-size:11px;font-family:var(--dsw-font-mono,ui-monospace,monospace);white-space:pre-wrap;word-break:break-word;max-height:280px;overflow:auto}
.h3d-table{width:100%;border-collapse:collapse;font-size:12px}
.h3d-table th,.h3d-table td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.16))}
.h3d-table th{color:var(--dsw-alias-label-secondary,#6b7280);font-weight:500}
.h3d-task-card{background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.05));border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));border-radius:10px;padding:12px;display:flex;gap:12px;align-items:flex-start}
.h3d-thumb{width:68px;height:68px;border-radius:8px;object-fit:cover;background:rgba(128,128,128,.12);flex-shrink:0}
.h3d-badge-trailing{font-size:10px;font-weight:600;line-height:1;padding:2px 5px;border-radius:999px;background:rgba(16,185,129,.16);color:#059669;white-space:nowrap}
.h3d-badge-dot{width:7px;height:7px;border-radius:50%;display:inline-block}
.h3d-badge-dot-warn{background:#f59e0b}
.h3d-badge-dot-off{background:#9ca3af}
.h3d-badge-dot-err{background:#ef4444}
`

    // Shared reactive signal store so sidebar trailing badge and main panel stay in sync
    const listeners = new Set()
    const signalState = { status: null, points: null, updatedAt: 0 }
    function notifySignals() {
      for (const fn of listeners) {
        try { fn() } catch {}
      }
    }
    function setSignal(patch) {
      Object.assign(signalState, patch, { updatedAt: Date.now() })
      notifySignals()
    }

    async function apiFetch(path, init = {}) {
      const res = await fetch(`${API}${path}`, {
        credentials: 'same-origin',
        headers: init.body ? { 'Content-Type': 'application/json', ...(init.headers || {}) } : init.headers,
        ...init,
      })
      const text = await res.text()
      let data = null
      if (text) {
        try { data = JSON.parse(text) } catch { data = { raw: text } }
      }
      if (!res.ok) {
        const msg = (data && (data.error || data.message)) || `HTTP ${res.status}`
        throw new Error(msg)
      }
      return data
    }

    function formatPointsCompact(n) {
      if (typeof n !== 'number' || !Number.isFinite(n)) return ''
      if (n >= 10000) return `${(n / 1000).toFixed(0)}k`
      if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
      return String(Math.round(n))
    }

    function statusClass(status) {
      if (status === 'authorized') return 'h3d-pill h3d-pill-ok'
      if (status === 'authorizing') return 'h3d-pill h3d-pill-warn'
      if (status === 'expired' || status === 'error') return 'h3d-pill h3d-pill-err'
      return 'h3d-pill h3d-pill-muted'
    }

    function formatTime(iso) {
      if (!iso) return '—'
      try { return new Date(iso).toLocaleString() } catch { return String(iso) }
    }

    function safeHttpUrl(raw) {
      if (typeof raw !== 'string' || !raw.trim()) return null
      try {
        const parsed = new URL(raw.trim())
        return (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.toString() : null
      } catch {
        return null
      }
    }

    function fallbackExecCopy(text) {
      if (typeof document === 'undefined' || !document.body || typeof document.execCommand !== 'function') {
        return false
      }
      const active = document.activeElement
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('aria-hidden', 'true')
      ta.style.position = 'fixed'
      ta.style.top = '-9999px'
      ta.style.left = '-9999px'
      ta.style.opacity = '0'
      ta.style.pointerEvents = 'none'
      document.body.appendChild(ta)
      try {
        ta.focus({ preventScroll: true })
        ta.select()
        if (typeof ta.setSelectionRange === 'function') ta.setSelectionRange(0, text.length)
        return document.execCommand('copy') === true
      } catch {
        return false
      } finally {
        ta.remove()
        if (active && typeof active.focus === 'function') {
          try { active.focus({ preventScroll: true }) } catch {}
        }
      }
    }

    async function writeClipboard(text) {
      const isSecure = typeof window === 'undefined' ? true : Boolean(window.isSecureContext)
      if (isSecure && typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text)
          return true
        } catch {
          // Fall back to execCommand when Clipboard API rejects (e.g. permission denied)
        }
      }
      return fallbackExecCopy(text)
    }

    function classifyTool(tool) {
      if (tool.source === 'platform') return 'platform'
      const raw = String(tool.rawName || '')
      if (raw.includes('image')) return 'image'
      if (raw === 'quote_generation' || raw === 'create_generation') return '3d'
      if (/(texture|split|multicolor|relief|upload_model)/.test(raw)) return 'post'
      return 'account'
    }

    function isZhLocale() {
      const lang = (typeof navigator !== 'undefined' && navigator.language) || 'zh'
      return lang.toLowerCase().startsWith('zh')
    }

    function Hi3dIcon({ size = 16 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M18 4.5 29.5 11v14L18 31.5 6.5 25V11L18 4.5Z',
          stroke: 'currentColor',
          strokeWidth: 2.3,
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M18 4.5V18m0 0 11.5-7M18 18 6.5 11M18 18v13.5',
          stroke: 'currentColor',
          strokeWidth: 1.9,
          strokeLinejoin: 'round',
        }),
      )
    }

    function Hi3dTrailing({ wide }) {
      const [, setTick] = useState(0)
      useEffect(() => {
        const cb = () => setTick(x => x + 1)
        listeners.add(cb)
        return () => listeners.delete(cb)
      }, [])

      const st = signalState.status
      if (!st) return null
      if (st.status === 'authorized') {
        if (wide && typeof signalState.points === 'number') {
          return h('span', { className: 'h3d-badge-trailing', 'aria-hidden': 'true' }, formatPointsCompact(signalState.points))
        }
        return h('span', { className: 'h3d-badge-dot', style: { background: '#10b981' }, 'aria-hidden': 'true' })
      }
      if (st.status === 'authorizing') {
        return h('span', { className: 'h3d-badge-dot h3d-badge-dot-warn', 'aria-hidden': 'true' })
      }
      if (st.status === 'expired' || st.status === 'error') {
        return h('span', { className: 'h3d-badge-dot h3d-badge-dot-err', 'aria-hidden': 'true' })
      }
      return h('span', { className: 'h3d-badge-dot h3d-badge-dot-off', 'aria-hidden': 'true' })
    }

    function createPanel(t) {
      return function Hi3dPanel() {
        const [tab, setTab] = useState('overview')
        const [overview, setOverview] = useState(null)
        const [tasksData, setTasksData] = useState({ tasks: [] })
        const [loading, setLoading] = useState(true)
        const [busy, setBusy] = useState('')
        const [notice, setNotice] = useState('')
        const [error, setError] = useState('')
        const [loginInfo, setLoginInfo] = useState(null)
        const [callbackInput, setCallbackInput] = useState('')
        const [confirmLogout, setConfirmLogout] = useState(false)
        const [copiedId, setCopiedId] = useState('')
        const [copyFailedId, setCopyFailedId] = useState('')
        const copyTimerRef = useRef(null)

        useEffect(() => () => {
          if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
        }, [])

        // Tools filter
        const [toolCat, setToolCat] = useState('all')
        const [toolQuery, setToolQuery] = useState('')

        // Task lookup
        const [lookupId, setLookupId] = useState('')
        const [lookupResult, setLookupResult] = useState(null)

        // Quote estimator
        const [qKind, setQKind] = useState('quote_generation')
        const [qVersion, setQVersion] = useState('v3.0')
        const [qTier, setQTier] = useState('quality')
        const [qGenType, setQGenType] = useState('model_with_texture')
        const [qPbr, setQPbr] = useState(true)
        const [qLicense, setQLicense] = useState('private')
        const [qImgModel, setQImgModel] = useState('Nano-Banana-Pro')
        const [qMultiView, setQMultiView] = useState(false)
        const [qSplitType, setQSplitType] = useState('general')
        const [qSplitLevel, setQSplitLevel] = useState('medium')
        const [qRemoveBg, setQRemoveBg] = useState(true)
        const [quoteResult, setQuoteResult] = useState(null)

        const zhMode = isZhLocale()

        const loadAll = useCallback(async (force = false) => {
          setError('')
          try {
            const ov = await apiFetch(`/overview${force ? '?force=1' : ''}`)
            setOverview(ov)
            setSignal({
              status: ov.status,
              points: typeof ov.account?.available_points === 'number' ? ov.account.available_points : null,
            })
            if (ov.status?.signedIn) {
              try {
                const tk = await apiFetch('/tasks?limit=20')
                setTasksData(tk || { tasks: [] })
              } catch {
                // ignore task list error here; overview still renders
              }
            } else {
              setTasksData({ tasks: [] })
            }
          } catch (err) {
            setError(err.message || String(err))
          } finally {
            setLoading(false)
          }
        }, [])

        useEffect(() => {
          void loadAll(false)
        }, [loadAll])

        const copyText = useCallback(async (id, text) => {
          if (copyTimerRef.current) {
            clearTimeout(copyTimerRef.current)
            copyTimerRef.current = null
          }
          const ok = await writeClipboard(text)
          if (ok) {
            setCopyFailedId('')
            setCopiedId(id)
            copyTimerRef.current = setTimeout(() => {
              setCopiedId(prev => (prev === id ? '' : prev))
              copyTimerRef.current = null
            }, 1800)
          } else {
            setCopiedId('')
            setCopyFailedId(id)
            setError(t('notice.copyFailed'))
            copyTimerRef.current = setTimeout(() => {
              setCopyFailedId(prev => (prev === id ? '' : prev))
              copyTimerRef.current = null
            }, 2500)
          }
        }, [])

        const runAction = useCallback(async (key, fn, okMsg) => {
          setBusy(key)
          setError('')
          setNotice('')
          try {
            const out = await fn()
            if (okMsg) setNotice(okMsg)
            return out
          } catch (err) {
            setError(err.message || String(err))
            return undefined
          } finally {
            setBusy('')
          }
        }, [])

        const handleLogin = () => runAction('login', async () => {
          const started = await apiFetch('/login', { method: 'POST', body: JSON.stringify({}) })
          setLoginInfo(started)
          await loadAll(false)
        })

        const handleCallback = () => runAction('callback', async () => {
          await apiFetch('/callback', { method: 'POST', body: JSON.stringify({ callback: callbackInput }) })
          setCallbackInput('')
          setLoginInfo(null)
          await loadAll(true)
        }, zhMode ? '登录成功，已同步工具与积分。' : 'Signed in and synced tools.')

        const handleCancel = () => runAction('cancel', async () => {
          await apiFetch('/cancel', { method: 'POST', body: JSON.stringify({}) })
          setLoginInfo(null)
          await loadAll(false)
        })

        const handleRefreshToken = () => runAction('refresh', async () => {
          await apiFetch('/refresh', { method: 'POST', body: JSON.stringify({}) })
          await loadAll(true)
        }, zhMode ? '访问令牌已续期。' : 'Access token refreshed.')

        const handleSync = () => runAction('sync', async () => {
          const res = await apiFetch('/sync', { method: 'POST', body: JSON.stringify({}) })
          await loadAll(true)
          return res
        }, zhMode ? 'MCP 工具清单已刷新。' : 'MCP tools synced.')

        const handleLogout = () => runAction('logout', async () => {
          await apiFetch('/logout', { method: 'POST', body: JSON.stringify({}) })
          setConfirmLogout(false)
          setLoginInfo(null)
          setQuoteResult(null)
          setLookupResult(null)
          await loadAll(false)
        }, zhMode ? '已退出登录并清除本地凭据。' : 'Signed out and cleared local grant.')

        const handleQuote = () => runAction('quote', async () => {
          let params = {}
          if (qKind === 'quote_generation') {
            params = {
              version: qVersion,
              model_type: qTier,
              generation_type: qGenType,
              pbr: qPbr,
              license: qLicense,
            }
          } else if (qKind === 'quote_image_generation') {
            params = {
              prompt: 'preview quote',
              operation: 'text_to_image',
              model_name: qImgModel,
              multi_view: qMultiView && qImgModel !== 'Seedream v5.5',
            }
          } else if (qKind === 'quote_texture') {
            params = { pbr: qPbr, license: qLicense }
          } else if (qKind === 'quote_split') {
            params = {
              split_type: qSplitType,
              license: qLicense,
              ...(qSplitType === 'general' ? { level: qSplitLevel } : { template: 'a' }),
            }
          } else if (qKind === 'quote_multicolor') {
            params = { license: qLicense }
          } else if (qKind === 'quote_relief') {
            params = { remove_background: qRemoveBg, license: qLicense }
          }
          const res = await apiFetch('/quote', { method: 'POST', body: JSON.stringify({ kind: qKind, params }) })
          setQuoteResult(res)
        })

        const handleQueryTask = (taskId, refreshOutputs = false) => runAction('task', async () => {
          const clean = String(taskId || lookupId).trim()
          if (!clean) throw new Error(zhMode ? '请输入 task_id' : 'Enter a task_id')
          const res = await apiFetch('/task', {
            method: 'POST',
            body: JSON.stringify({ task_id: clean, refresh_outputs: refreshOutputs }),
          })
          setLookupResult(res)
        })

        const status = overview?.status
        const account = overview?.account
        const capabilities = overview?.capabilities
        const cfg = overview?.config
        const tools = Array.isArray(status?.tools) ? status.tools : []
        const tasks = Array.isArray(tasksData?.tasks) ? tasksData.tasks : []
        const currentAuth = status?.status || 'unconfigured'
        const statusText = t(`status.${currentAuth}`) || currentAuth
        const expiresMin = typeof status?.expiresInSec === 'number'
          ? Math.max(0, Math.round(status.expiresInSec / 60))
          : null

        const filteredTools = useMemo(() => {
          const q = toolQuery.trim().toLowerCase()
          return tools.filter((tool) => {
            if (toolCat !== 'all' && classifyTool(tool) !== toolCat) return false
            if (!q) return true
            return String(tool.name || '').toLowerCase().includes(q)
              || String(tool.rawName || '').toLowerCase().includes(q)
              || String(tool.description || '').toLowerCase().includes(q)
          })
        }, [tools, toolCat, toolQuery])

        const availableVersions = capabilities?.versions && typeof capabilities.versions === 'object'
          ? Object.keys(capabilities.versions)
          : ['v3.0', 'v2.1', 'v2.0']
        const availableTiers = (capabilities?.versions && capabilities.versions[qVersion]) || ['flash', 'quality', 'master']
        const availableImageModels = capabilities?.image_tasks?.models || ['Nano-Banana 2', 'Nano-Banana-Pro', 'Seedream v5.5', 'GPT Image 2.6 Flare', 'GPT Image 2.6 Sunburst']
        const multiViewModels = new Set(capabilities?.image_tasks?.multi_view_models || [])

        // Header
        const header = h('div', { className: 'h3d-header' },
          h('div', { className: 'h3d-brand' },
            h(Hi3dIcon, { size: 28 }),
            h('div', null,
              h('h1', { className: 'h3d-title' }, t('panel.title')),
              h('p', { className: 'h3d-subtitle' }, t('panel.subtitle')),
            ),
          ),
          h('div', { className: 'h3d-actions' },
            h('span', { className: statusClass(currentAuth) },
              h('span', { className: 'h3d-dot' }),
              statusText,
            ),
            h('button', {
              type: 'button',
              className: 'h3d-btn',
              disabled: loading || Boolean(busy),
              onClick: () => void loadAll(true),
            }, t('action.refreshAll')),
          ),
        )

        // KPI Row
        const kpis = h('div', { className: 'h3d-kpis' },
          h('button', { type: 'button', className: 'h3d-card h3d-kpi-btn', onClick: () => setTab('overview') },
            h('span', { className: 'h3d-kpi-label' }, t('kpi.auth')),
            h('span', { className: 'h3d-kpi-val' }, statusText),
            h('span', { className: 'h3d-kpi-sub' },
              status?.signedIn
                ? `${status.hasRefreshToken ? t('kpi.autoRenew') : t('kpi.noRenew')}${expiresMin !== null ? ` · ${t('kpi.expiresIn', { min: expiresMin })}` : ''}`
                : t('kpi.notSignedIn'),
            ),
          ),
          h('button', { type: 'button', className: 'h3d-card h3d-kpi-btn', onClick: () => setTab('points') },
            h('span', { className: 'h3d-kpi-label' }, t('kpi.points')),
            h('span', { className: 'h3d-kpi-val' },
              typeof account?.available_points === 'number'
                ? account.available_points.toLocaleString()
                : '—',
            ),
            h('span', { className: 'h3d-kpi-sub' },
              account?.nickname ? `${account.nickname} · ${t('kpi.billingPersonal')}` : t('kpi.notSignedIn'),
            ),
          ),
          h('button', { type: 'button', className: 'h3d-card h3d-kpi-btn', onClick: () => setTab('tools') },
            h('span', { className: 'h3d-kpi-label' }, t('kpi.tools')),
            h('span', { className: 'h3d-kpi-val' }, String(tools.length)),
            h('span', { className: 'h3d-kpi-sub' }, t('kpi.clickTab')),
          ),
          h('button', { type: 'button', className: 'h3d-card h3d-kpi-btn', onClick: () => setTab('assets') },
            h('span', { className: 'h3d-kpi-label' }, t('kpi.tasks')),
            h('span', { className: 'h3d-kpi-val' }, String(tasks.length)),
            h('span', { className: 'h3d-kpi-sub' }, t('kpi.clickTab')),
          ),
        )

        // Tabs
        const tabs = h('div', { className: 'h3d-tabs', role: 'tablist' },
          ['overview', 'points', 'tools', 'assets'].map(id =>
            h('button', {
              key: id,
              type: 'button',
              role: 'tab',
              'aria-selected': tab === id,
              className: tab === id ? 'h3d-tab h3d-tab-active' : 'h3d-tab',
              onClick: () => setTab(id),
            }, t(`tab.${id}`)),
          ),
        )

        // Tab 1: Overview & Auth
        const pendingAuthUrl = safeHttpUrl(loginInfo?.authorizeUrl)
        const overviewTab = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          h('div', { className: 'h3d-grid-2' },
            h('div', { className: 'h3d-card' },
              h('h2', { className: 'h3d-sec-title' }, t('auth.title')),
              h('div', { className: 'h3d-row' },
                !status?.signedIn && h('button', {
                  type: 'button',
                  className: 'h3d-btn h3d-btn-primary',
                  disabled: Boolean(busy),
                  onClick: () => void handleLogin(),
                }, t('action.login')),
                status?.pendingLogin && h('button', {
                  type: 'button',
                  className: 'h3d-btn',
                  disabled: Boolean(busy),
                  onClick: () => void handleCancel(),
                }, t('action.cancel')),
                status?.signedIn && h('button', {
                  type: 'button',
                  className: 'h3d-btn',
                  disabled: Boolean(busy),
                  onClick: () => void handleRefreshToken(),
                }, t('action.forceRefresh')),
                h('button', {
                  type: 'button',
                  className: 'h3d-btn',
                  disabled: Boolean(busy),
                  onClick: () => void handleSync(),
                }, t('action.syncTools')),
                status?.signedIn && !confirmLogout && h('button', {
                  type: 'button',
                  className: 'h3d-btn h3d-btn-danger',
                  disabled: Boolean(busy),
                  onClick: () => setConfirmLogout(true),
                }, t('action.logout')),
                status?.signedIn && confirmLogout && h('span', { className: 'h3d-row' },
                  h('button', {
                    type: 'button',
                    className: 'h3d-btn h3d-btn-danger',
                    disabled: Boolean(busy),
                    onClick: () => void handleLogout(),
                  }, t('action.confirmLogout')),
                  h('button', {
                    type: 'button',
                    className: 'h3d-btn',
                    onClick: () => setConfirmLogout(false),
                  }, t('action.cancel')),
                ),
              ),
              confirmLogout && h('div', { className: 'h3d-err' }, t('auth.logoutWarn')),
              (pendingAuthUrl || status?.pendingLogin) && h('div', { className: 'h3d-notice', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                pendingAuthUrl && h('div', { className: 'h3d-row' },
                  h('a', { href: pendingAuthUrl, target: '_blank', rel: 'noreferrer', className: 'h3d-btn h3d-btn-primary' }, t('action.open')),
                  h('button', { type: 'button', className: 'h3d-btn', onClick: () => void copyText('authUrl', pendingAuthUrl) },
                    copiedId === 'authUrl' ? t('action.copied') : (copyFailedId === 'authUrl' ? t('action.copyFailed') : t('action.copy')),
                  ),
                ),
                h('span', null, t('auth.callbackHint')),
                h('div', { className: 'h3d-row' },
                  h('input', {
                    type: 'text',
                    className: 'h3d-input',
                    style: { flex: 1, minWidth: 220 },
                    value: callbackInput,
                    placeholder: t('auth.callbackPlaceholder'),
                    onChange: e => setCallbackInput(e.target.value),
                  }),
                  h('button', {
                    type: 'button',
                    className: 'h3d-btn h3d-btn-primary',
                    disabled: Boolean(busy) || !callbackInput.trim(),
                    onClick: () => void handleCallback(),
                  }, t('action.submitCallback')),
                ),
              ),
              h('div', { className: 'h3d-kv' },
                h('span', { className: 'h3d-k' }, t('auth.scope')),
                h('span', { className: 'h3d-v' }, status?.scope || t('common.none')),
                h('span', { className: 'h3d-k' }, t('auth.expiresAt')),
                h('span', { className: 'h3d-v' }, formatTime(status?.expiresAt)),
                h('span', { className: 'h3d-k' }, t('auth.lastRefresh')),
                h('span', { className: 'h3d-v' }, formatTime(status?.lastRefreshedAt)),
                h('span', { className: 'h3d-k' }, t('auth.lastSync')),
                h('span', { className: 'h3d-v' }, formatTime(status?.lastSyncedAt)),
                status?.pendingLogin?.redirectUri && h('span', { className: 'h3d-k' }, t('auth.redirectUri')),
                status?.pendingLogin?.redirectUri && h('span', { className: 'h3d-v' }, status.pendingLogin.redirectUri),
              ),
              (status?.personalMcpError || status?.lastError || overview?.accountError) && h('div', { className: 'h3d-err' },
                [status?.personalMcpError, status?.lastError, overview?.accountError].filter(Boolean).join(' · '),
              ),
            ),

            h('div', { className: 'h3d-card' },
              h('h2', { className: 'h3d-sec-title' }, t('health.title')),
              h('div', { className: 'h3d-kv' },
                h('span', { className: 'h3d-k' }, t('auth.personalMcp')),
                h('span', { className: 'h3d-v' }, status?.resourceUrl || t('common.none')),
                h('span', { className: 'h3d-k' }, t('auth.platformMcp')),
                h('span', { className: 'h3d-v' },
                  status?.platformApi?.enabled
                    ? (status.platformApi.configured ? t('auth.configured') : `${t('auth.notConfigured')} (${status.platformApi.accessKeyRef} / ${status.platformApi.secretKeyRef})`)
                    : t('auth.disabled'),
                ),
                h('span', { className: 'h3d-k' }, 'credentialKey'),
                h('span', { className: 'h3d-v' }, status?.credentialKey || 'dsh-hi3d/oauth'),
                h('span', { className: 'h3d-k' }, 'autoConnect'),
                h('span', { className: 'h3d-v' }, cfg ? (cfg.autoConnect ? t('common.yes') : t('common.no')) : '—'),
                h('span', { className: 'h3d-k' }, 'refreshSkewMs'),
                h('span', { className: 'h3d-v' }, cfg ? `${Math.round(cfg.refreshSkewMs / 1000)}s` : '—'),
                h('span', { className: 'h3d-k' }, 'callbackHost'),
                h('span', { className: 'h3d-v' }, cfg ? `${cfg.callbackHost}:${cfg.callbackPort}${cfg.callbackPath}` : '—'),
                h('span', { className: 'h3d-k' }, 'toolPrefix'),
                h('span', { className: 'h3d-v' }, cfg?.toolPrefix || 'hi3d'),
              ),
              h('h3', { className: 'h3d-sec-title', style: { marginTop: 8 } }, t('links.title')),
              h('div', { className: 'h3d-row' },
                h('a', { href: EXTERNAL_LINKS.assets, target: '_blank', rel: 'noreferrer', className: 'h3d-btn' }, t('links.assets')),
                h('a', { href: EXTERNAL_LINKS.pricing, target: '_blank', rel: 'noreferrer', className: 'h3d-btn' }, t('links.pricing')),
                h('a', { href: EXTERNAL_LINKS.platformKeys, target: '_blank', rel: 'noreferrer', className: 'h3d-btn' }, t('links.platformKeys')),
                h('a', { href: EXTERNAL_LINKS.docs, target: '_blank', rel: 'noreferrer', className: 'h3d-btn' }, t('links.docs')),
              ),
            ),
          ),

          h('div', { className: 'h3d-card' },
            h('h2', { className: 'h3d-sec-title' }, t('prompts.title')),
            h('div', { className: 'h3d-tool-list' },
              PROMPT_TEMPLATES.map((tpl) => {
                const text = zhMode ? tpl.zhText : tpl.enText
                return h('div', { key: tpl.id, className: 'h3d-tool-card' },
                  h('div', { className: 'h3d-row', style: { justifyContent: 'space-between' } },
                    h('strong', { style: { fontSize: 12 } }, zhMode ? tpl.zhTitle : tpl.enTitle),
                    h('button', {
                      type: 'button',
                      className: 'h3d-btn',
                      onClick: () => void copyText(tpl.id, text),
                    }, copiedId === tpl.id ? t('action.copied') : (copyFailedId === tpl.id ? t('action.copyFailed') : t('action.copy'))),
                  ),
                  h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary,#6b7280)', whiteSpace: 'pre-wrap', userSelect: 'text' } }, text),
                )
              }),
            ),
          ),
        )

        // Tab 2: Points & Free Quote Estimator
        const proc = capabilities?.processing_tasks
        const pointsTab = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          !status?.signedIn && h('div', { className: 'h3d-notice' }, t('points.needLogin')),
          h('div', { className: 'h3d-grid-2' },
            h('div', { className: 'h3d-card' },
              h('h2', { className: 'h3d-sec-title' }, t('points.fixedTitle')),
              h('table', { className: 'h3d-table' },
                h('tbody', null,
                  h('tr', null, h('td', null, t('points.texture')), h('td', { className: 'h3d-mono' }, `${proc?.texture?.points ?? 15} / ${proc?.texture?.without_pbr_points ?? 10} (no PBR)`)),
                  h('tr', null, h('td', null, t('points.split')), h('td', { className: 'h3d-mono' }, `${proc?.split?.points ?? 20} pts`)),
                  h('tr', null, h('td', null, t('points.multicolor')), h('td', { className: 'h3d-mono' }, `${proc?.multicolor?.points ?? 10} pts`)),
                  h('tr', null, h('td', null, t('points.relief')), h('td', { className: 'h3d-mono' }, `${proc?.relief?.points ?? 10} pts`)),
                ),
              ),
              h('div', { className: 'h3d-row', style: { marginTop: 4 } },
                h('a', { href: EXTERNAL_LINKS.pricing, target: '_blank', rel: 'noreferrer', className: 'h3d-btn' }, t('links.pricing')),
              ),
            ),

            h('div', { className: 'h3d-card' },
              h('h2', { className: 'h3d-sec-title' }, t('points.quoteTitle')),
              h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary,#6b7280)' } }, t('points.quoteNote')),
              h('div', { className: 'h3d-kv' },
                h('span', { className: 'h3d-k' }, t('points.quoteType')),
                h('select', { className: 'h3d-select', value: qKind, onChange: e => { setQKind(e.target.value); setQuoteResult(null) } },
                  h('option', { value: 'quote_generation' }, '3D (quote_generation)'),
                  h('option', { value: 'quote_image_generation' }, '2D (quote_image_generation)'),
                  h('option', { value: 'quote_texture' }, 'Texture (quote_texture)'),
                  h('option', { value: 'quote_split' }, 'Split (quote_split)'),
                  h('option', { value: 'quote_multicolor' }, 'Multicolor (quote_multicolor)'),
                  h('option', { value: 'quote_relief' }, 'Relief (quote_relief)'),
                ),

                qKind === 'quote_generation' && h('span', { className: 'h3d-k' }, t('points.version')),
                qKind === 'quote_generation' && h('select', {
                  className: 'h3d-select',
                  value: qVersion,
                  onChange: (e) => {
                    const nextV = e.target.value
                    setQVersion(nextV)
                    const nextTiers = (capabilities?.versions && capabilities.versions[nextV]) || ['quality']
                    if (!nextTiers.includes(qTier)) setQTier(nextTiers[0])
                  },
                }, availableVersions.map(v => h('option', { key: v, value: v }, v))),

                qKind === 'quote_generation' && h('span', { className: 'h3d-k' }, t('points.tier')),
                qKind === 'quote_generation' && h('select', { className: 'h3d-select', value: qTier, onChange: e => setQTier(e.target.value) },
                  availableTiers.map(tier => h('option', { key: tier, value: tier }, tier)),
                ),

                qKind === 'quote_generation' && h('span', { className: 'h3d-k' }, t('points.genType')),
                qKind === 'quote_generation' && h('select', { className: 'h3d-select', value: qGenType, onChange: e => setQGenType(e.target.value) },
                  h('option', { value: 'model_with_texture' }, t('points.genBoth')),
                  h('option', { value: 'model_only' }, t('points.genOnly')),
                ),

                (qKind === 'quote_generation' || qKind === 'quote_texture') && h('span', { className: 'h3d-k' }, 'PBR'),
                (qKind === 'quote_generation' || qKind === 'quote_texture') && h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 } },
                  h('input', { type: 'checkbox', checked: qPbr, onChange: e => setQPbr(e.target.checked) }),
                  t('points.pbr'),
                ),

                qKind === 'quote_image_generation' && h('span', { className: 'h3d-k' }, t('points.imageModel')),
                qKind === 'quote_image_generation' && h('select', { className: 'h3d-select', value: qImgModel, onChange: e => setQImgModel(e.target.value) },
                  availableImageModels.map(m => h('option', { key: m, value: m }, m)),
                ),

                qKind === 'quote_image_generation' && h('span', { className: 'h3d-k' }, 'Multi-view'),
                qKind === 'quote_image_generation' && h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 } },
                  h('input', {
                    type: 'checkbox',
                    checked: qMultiView && qImgModel !== 'Seedream v5.5',
                    disabled: qImgModel === 'Seedream v5.5',
                    onChange: e => setQMultiView(e.target.checked),
                  }),
                  t('points.multiView'),
                ),

                qKind === 'quote_split' && h('span', { className: 'h3d-k' }, t('points.splitType')),
                qKind === 'quote_split' && h('select', { className: 'h3d-select', value: qSplitType, onChange: e => setQSplitType(e.target.value) },
                  h('option', { value: 'general' }, 'general'),
                  h('option', { value: 'character' }, 'character'),
                ),

                qKind === 'quote_split' && qSplitType === 'general' && h('span', { className: 'h3d-k' }, t('points.splitLevel')),
                qKind === 'quote_split' && qSplitType === 'general' && h('select', { className: 'h3d-select', value: qSplitLevel, onChange: e => setQSplitLevel(e.target.value) },
                  h('option', { value: 'low' }, 'low'),
                  h('option', { value: 'medium' }, 'medium'),
                  h('option', { value: 'high' }, 'high'),
                ),

                qKind === 'quote_relief' && h('span', { className: 'h3d-k' }, t('points.removeBg')),
                qKind === 'quote_relief' && h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 } },
                  h('input', { type: 'checkbox', checked: qRemoveBg, onChange: e => setQRemoveBg(e.target.checked) }),
                  t('points.removeBg'),
                ),

                qKind !== 'quote_image_generation' && h('span', { className: 'h3d-k' }, t('points.license')),
                qKind !== 'quote_image_generation' && h('select', { className: 'h3d-select', value: qLicense, onChange: e => setQLicense(e.target.value) },
                  h('option', { value: 'private' }, 'private'),
                  h('option', { value: 'cc-by-4.0' }, 'cc-by-4.0'),
                ),
              ),
              h('div', { className: 'h3d-row' },
                h('button', {
                  type: 'button',
                  className: 'h3d-btn h3d-btn-primary',
                  disabled: !status?.signedIn || Boolean(busy),
                  onClick: () => void handleQuote(),
                }, t('action.quote')),
              ),
              quoteResult && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                h('strong', { style: { fontSize: 12 } }, t('points.quoteResult')),
                h('pre', { className: 'h3d-pre' }, JSON.stringify(quoteResult, null, 2)),
              ),
            ),
          ),
        )

        // Tab 3: Tools & Capabilities
        const imgMb = proc?.max_image_bytes ? Math.round(proc.max_image_bytes / (1024 * 1024)) : 20
        const modelMb = proc?.max_model_bytes ? Math.round(proc.max_model_bytes / (1024 * 1024)) : 200
        const toolsTab = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          capabilities && h('div', { className: 'h3d-card' },
            h('h2', { className: 'h3d-sec-title' }, t('tools.capTitle')),
            h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary,#6b7280)' } },
              t('tools.mappingNote', { imgMb, modelMb }),
            ),
            h('table', { className: 'h3d-table' },
              h('thead', null,
                h('tr', null, h('th', null, 'Category'), h('th', null, 'Available')),
              ),
              h('tbody', null,
                Object.entries(capabilities.versions || {}).map(([ver, list]) =>
                  h('tr', { key: ver },
                    h('td', { className: 'h3d-mono' }, `3D ${ver}`),
                    h('td', { className: 'h3d-mono' }, Array.isArray(list) ? list.join(' · ') : String(list)),
                  ),
                ),
                h('tr', null,
                  h('td', { className: 'h3d-mono' }, '2D Models'),
                  h('td', null, availableImageModels.map(m =>
                    h('span', {
                      key: m,
                      className: multiViewModels.has(m) ? 'h3d-pill h3d-pill-ok' : 'h3d-pill h3d-pill-muted',
                      style: { marginRight: 6, marginBottom: 4, fontSize: 11 },
                    }, `${m}${multiViewModels.has(m) ? ' (multi-view)' : ''}`),
                  )),
                ),
              ),
            ),
          ),

          h('div', { className: 'h3d-card' },
            h('div', { className: 'h3d-row', style: { justifyContent: 'space-between' } },
              h('div', { className: 'h3d-row' },
                [
                  ['all', 'tools.catAll'],
                  ['image', 'tools.catImage'],
                  ['3d', 'tools.cat3d'],
                  ['post', 'tools.catPost'],
                  ['account', 'tools.catAccount'],
                  ['platform', 'tools.catPlatform'],
                ].map(([id, key]) =>
                  h('button', {
                    key: id,
                    type: 'button',
                    className: toolCat === id ? 'h3d-btn h3d-btn-primary' : 'h3d-btn',
                    onClick: () => setToolCat(id),
                  }, t(key)),
                ),
              ),
              h('div', { className: 'h3d-row' },
                h('input', {
                  type: 'text',
                  className: 'h3d-input',
                  placeholder: t('tools.searchPlaceholder'),
                  value: toolQuery,
                  onChange: e => setToolQuery(e.target.value),
                }),
                h('button', {
                  type: 'button',
                  className: 'h3d-btn',
                  disabled: Boolean(busy),
                  onClick: () => void handleSync(),
                }, t('action.syncTools')),
              ),
            ),
            filteredTools.length === 0
              ? h('div', { className: 'h3d-notice' }, tools.length === 0 ? t('tools.notSynced') : t('tools.empty'))
              : h('div', { className: 'h3d-tool-list' },
                filteredTools.map(tool =>
                  h('div', { key: tool.name, className: 'h3d-tool-card' },
                    h('div', { className: 'h3d-row', style: { justifyContent: 'space-between' } },
                      h('strong', { className: 'h3d-mono', style: { fontSize: 12 } }, tool.name),
                      h('span', { className: tool.source === 'platform' ? 'h3d-pill h3d-pill-warn' : 'h3d-pill h3d-pill-ok', style: { fontSize: 10, padding: '1px 7px' } }, tool.source),
                    ),
                    h('span', { className: 'h3d-tool-desc' }, tool.description || tool.rawName),
                  ),
                ),
              ),
          ),
        )

        // Tab 4: Assets & Tasks
        const assetsTab = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          h('div', { className: 'h3d-card' },
            h('h2', { className: 'h3d-sec-title' }, t('assets.lookupTitle')),
            h('div', { className: 'h3d-row' },
              h('input', {
                type: 'text',
                className: 'h3d-input',
                style: { flex: 1, minWidth: 220 },
                value: lookupId,
                placeholder: t('assets.lookupPlaceholder'),
                onChange: e => setLookupId(e.target.value),
              }),
              h('button', {
                type: 'button',
                className: 'h3d-btn h3d-btn-primary',
                disabled: !status?.signedIn || Boolean(busy) || !lookupId.trim(),
                onClick: () => void handleQueryTask(lookupId, false),
              }, t('action.queryTask')),
              h('button', {
                type: 'button',
                className: 'h3d-btn',
                disabled: !status?.signedIn || Boolean(busy) || !lookupId.trim(),
                onClick: () => void handleQueryTask(lookupId, true),
              }, t('action.refreshLinks')),
            ),
            lookupResult && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
              h('strong', { style: { fontSize: 12 } }, t('assets.taskResult')),
              h('pre', { className: 'h3d-pre' }, JSON.stringify(lookupResult, null, 2)),
            ),
          ),

          h('div', { className: 'h3d-card' },
            h('div', { className: 'h3d-row', style: { justifyContent: 'space-between' } },
              h('h2', { className: 'h3d-sec-title' }, t('assets.listTitle')),
              h('div', { className: 'h3d-row' },
                h('button', {
                  type: 'button',
                  className: 'h3d-btn',
                  disabled: !status?.signedIn || Boolean(busy),
                  onClick: () => void loadAll(true),
                }, t('action.reloadTasks')),
                h('a', { href: EXTERNAL_LINKS.assets, target: '_blank', rel: 'noreferrer', className: 'h3d-btn h3d-btn-primary' }, t('links.assets')),
              ),
            ),
            tasks.length === 0
              ? h('div', { className: 'h3d-notice', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                h('strong', null, t('assets.emptyTitle')),
                h('span', null, t('assets.emptyDesc')),
              )
              : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                tasks.map((task, idx) => {
                  const id = task.task_id || task.id || String(idx)
                  const thumb = safeHttpUrl(task.cover_url || task.preview_url || task.thumbnail_url)
                  const modelUrl = safeHttpUrl(task.model_page_url)
                  const dlUrl = safeHttpUrl(task.download_url || task.url)
                  return h('div', { key: id, className: 'h3d-task-card' },
                    thumb && h('img', { src: thumb, alt: id, className: 'h3d-thumb' }),
                    h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 } },
                      h('div', { className: 'h3d-row', style: { justifyContent: 'space-between' } },
                        h('strong', { className: 'h3d-mono', style: { fontSize: 12 } }, id),
                        h('span', { className: 'h3d-pill h3d-pill-muted', style: { fontSize: 11 } }, String(task.state || task.status || 'unknown')),
                      ),
                      h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary,#6b7280)' } },
                        [task.task_type || task.type, task.model_type || task.version, task.created_at ? formatTime(task.created_at) : null].filter(Boolean).join(' · '),
                      ),
                      h('div', { className: 'h3d-row', style: { marginTop: 4 } },
                        modelUrl && h('a', { href: modelUrl, target: '_blank', rel: 'noreferrer', className: 'h3d-btn h3d-btn-primary' }, t('assets.modelPage')),
                        dlUrl && h('a', { href: dlUrl, target: '_blank', rel: 'noreferrer', className: 'h3d-btn' }, t('assets.download')),
                        h('button', {
                          type: 'button',
                          className: 'h3d-btn',
                          disabled: Boolean(busy),
                          onClick: () => { setLookupId(id); void handleQueryTask(id, true) },
                        }, t('action.refreshLinks')),
                      ),
                    ),
                  )
                }),
              ),
          ),
        )

        return h('div', { className: 'h3d-root' },
          h('div', { className: 'h3d-wrap' },
            header,
            notice && h('div', { className: 'h3d-notice', role: 'status' }, notice),
            error && h('div', { className: 'h3d-err', role: 'alert' }, error),
            loading ? h('div', { className: 'h3d-card' }, t('common.loading')) : null,
            kpis,
            tabs,
            tab === 'overview' && overviewTab,
            tab === 'points' && pointsTab,
            tab === 'tools' && toolsTab,
            tab === 'assets' && assetsTab,
          ),
        )
      }
    }

    return {
      inject: ['slots', 'layout', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${NS}: dictionaries`)

        // Polite background polling for sidebar trailing badge (status + cached points only)
        ctx.effect(() => {
          if (typeof document === 'undefined' || typeof window === 'undefined') return () => {}
          let cancelled = false
          let timer
          const poll = async () => {
            try {
              const ov = await apiFetch('/overview')
              if (!cancelled && ov) {
                setSignal({
                  status: ov.status,
                  points: typeof ov.account?.available_points === 'number' ? ov.account.available_points : null,
                })
              }
            } catch {
              // ignore transient background poll failure
            }
          }
          void poll()
          const onVis = () => { if (document.visibilityState === 'visible') void poll() }
          document.addEventListener?.('visibilitychange', onVis)
          const tick = async () => {
            if (cancelled) return
            if (document.visibilityState === 'visible') await poll()
            if (!cancelled) timer = setTimeout(tick, SIGNAL_POLL_MS)
          }
          timer = setTimeout(tick, SIGNAL_POLL_MS)
          return () => {
            cancelled = true
            clearTimeout(timer)
            document.removeEventListener?.('visibilitychange', onVis)
          }
        }, `${NS}: sidebar badge polling`)

        // Scoped panel CSS
        ctx.effect(() => {
          const tagId = `${NS}/panel.css`
          if (typeof document === 'undefined') return () => {}
          if (document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`) !== null) return () => {}
          const tag = document.createElement('style')
          tag.dataset.plugin = NS
          tag.dataset.pluginCss = tagId
          tag.textContent = CSS
          document.head.appendChild(tag)
          return () => tag.remove()
        }, `${NS}: panel styles`)

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 40,
              locale: NS,
              label: () => t('panel.title'),
            },
            Hi3dIcon,
          ),
        )

        ctx.slots.inject('sidebar.panellist.trailing', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist.trailing',
              id: PANEL_ID,
            },
            Hi3dTrailing,
          ),
        )

        const Hi3dPanel = createPanel(t)
        ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: PANEL_ID,
              locale: NS,
            },
            Hi3dPanel,
          ),
        )
      },
    }
  },
})
