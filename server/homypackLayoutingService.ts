/**
 * HOMYPACK ERP — LAYOUTING REST API BACKEND SERVICE & PROXY
 * ------------------------------------------------------------------
 * Berjalan 100% di sisi SERVER (Node / Vite server middleware maupun
 * Cloudflare Worker), sehingga HOMYPACK_API_TOKEN tidak pernah masuk
 * ke bundle browser atau kode frontend.
 *
 * Menggunakan Web Standard Fetch API agar portabel di Node 18+ & Workers.
 */

export interface HomypackLayoutingConfig {
  baseUrl: string
  apiToken: string
  timeoutMs?: number
}

export interface LayoutingProduct {
  product_id: string
  product_name: string
  print_sheets: number
  up: number
  top_length: number
  top_width: number
  bottom_length: number
  bottom_width: number
  pond_used: boolean
  pond_job_ref?: string | null
}

export interface LayoutingGroup {
  group_id: string
  version: number
  status: 'ready' | 'used_by_pond' | 'completed' | 'cancelled' | 'api_error' | string
  pond_used: boolean
  pond_used_at: number | null
  created_at: number
  updated_at: number
  products: LayoutingProduct[]
}

export interface MarkUsedPayload {
  pond_job_ref: string
  used_by: string
  product_ids?: string[]
}

export interface ProxyUpstreamResult {
  status: number
  ok: boolean
  body: Record<string, unknown>
}

const DEFAULT_TIMEOUT_MS = 10_000

function normalizeBaseUrl(raw: string): string {
  return String(raw ?? '').trim().replace(/\/+$/, '')
}

function buildAuthHeaders(apiToken: string, hasJsonBody = false): Record<string, string> {
  const token = String(apiToken ?? '').trim()
  return {
    ...(token ? { Authorization: `Bearer ${token}`, 'X-API-Key': token } : {}),
    ...(hasJsonBody ? { 'Content-Type': 'application/json' } : {}),
    Accept: 'application/json',
  }
}

async function callUpstream(
  config: HomypackLayoutingConfig,
  pathWithQuery: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; requireAuth?: boolean } = {},
): Promise<ProxyUpstreamResult> {
  const baseUrl = normalizeBaseUrl(config.baseUrl)
  const requireAuth = options.requireAuth !== false

  if (!baseUrl) {
    return {
      status: 503,
      ok: false,
      body: {
        ok: false,
        code: 'CONFIG_MISSING',
        error: 'HOMYPACK_API_BASE_URL belum dikonfigurasi di environment backend.',
      },
    }
  }
  if (requireAuth && !String(config.apiToken ?? '').trim()) {
    return {
      status: 503,
      ok: false,
      body: {
        ok: false,
        code: 'CONFIG_MISSING',
        error: 'HOMYPACK_API_TOKEN belum dikonfigurasi di environment backend.',
      },
    }
  }

  const controller = new AbortController()
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const hasBody = options.body !== undefined
    const resp = await fetch(`${baseUrl}${pathWithQuery}`, {
      method: options.method ?? 'GET',
      headers: requireAuth
        ? buildAuthHeaders(config.apiToken, hasBody)
        : { Accept: 'application/json' },
      ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    })

    const rawText = await resp.text()
    let parsed: Record<string, unknown>
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {}
    } catch {
      parsed = {
        ok: resp.ok,
        error: rawText || `HTTP ${resp.status}`,
      }
    }

    return {
      status: resp.status,
      ok: resp.ok,
      body: parsed,
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    const msg = isAbort
      ? `Timeout menghubungi server HOMYPACK (${timeoutMs} ms).`
      : err instanceof Error
        ? `Gagal terhubung ke server HOMYPACK: ${err.message}`
        : 'Gagal terhubung ke server HOMYPACK.'
    return {
      status: isAbort ? 504 : 502,
      ok: false,
      body: {
        ok: false,
        code: isAbort ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE',
        error: msg,
      },
    }
  } finally {
    clearTimeout(timer)
  }
}

export function fetchLayoutingHealth(config: HomypackLayoutingConfig) {
  return callUpstream(config, '/api/layouting/health', { method: 'GET', requireAuth: false })
}

export function fetchLayoutingGroups(
  config: HomypackLayoutingConfig,
  params: { status?: string; include_used?: string | boolean; limit?: number | string } = {},
) {
  const qs = new URLSearchParams()
  qs.set('status', String(params.status || 'ready'))
  if (params.include_used !== undefined) {
    qs.set('include_used', String(params.include_used))
  }
  if (params.limit !== undefined) {
    qs.set('limit', String(params.limit))
  }
  return callUpstream(config, `/api/layouting/groups?${qs.toString()}`, { method: 'GET' })
}

export function fetchLayoutingGroup(config: HomypackLayoutingConfig, groupId: string) {
  return callUpstream(config, `/api/layouting/groups/${encodeURIComponent(groupId)}`, {
    method: 'GET',
  })
}

export function fetchLayoutingGroupProducts(config: HomypackLayoutingConfig, groupId: string) {
  return callUpstream(config, `/api/layouting/groups/${encodeURIComponent(groupId)}/products`, {
    method: 'GET',
  })
}

export function postLayoutingMarkUsed(
  config: HomypackLayoutingConfig,
  groupId: string,
  payload: MarkUsedPayload,
) {
  return callUpstream(config, `/api/layouting/groups/${encodeURIComponent(groupId)}/mark-used`, {
    method: 'POST',
    body: {
      pond_job_ref: payload.pond_job_ref,
      used_by: payload.used_by,
      ...(Array.isArray(payload.product_ids) && payload.product_ids.length > 0
        ? { product_ids: payload.product_ids }
        : {}),
    },
  })
}

export function postLayoutingApiError(
  config: HomypackLayoutingConfig,
  groupId: string,
  errorMessage: string,
) {
  return callUpstream(config, `/api/layouting/groups/${encodeURIComponent(groupId)}/api-error`, {
    method: 'POST',
    body: {
      error: String(errorMessage ?? 'Terjadi error sinkronisasi').slice(0, 400),
    },
  })
}

export function postLayoutingCancelDecision(
  config: HomypackLayoutingConfig,
  groupId: string,
  action: 'cancel-confirm' | 'cancel-reject',
  payload: {
    request_id?: string
    pond_job_ref?: string
    decided_by: string
    reason?: string
    note?: string
  },
) {
  const approved = action === 'cancel-confirm'
  return callUpstream(config, `/api/layouting/groups/${encodeURIComponent(groupId)}/${action}`, {
    method: 'POST',
    body: {
      approved,
      decision: approved ? 'approved' : 'rejected',
      decided_by: payload.decided_by,
      ...(payload.request_id ? { request_id: payload.request_id } : {}),
      ...(payload.pond_job_ref ? { pond_job_ref: payload.pond_job_ref } : {}),
      ...(payload.reason ? { reason: payload.reason } : {}),
      ...(payload.note ? { note: payload.note } : {}),
    },
  })
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}

/**
 * Menangani request HTTP ke endpoint proxy HOMYPACK Layouting:
 *   GET  {prefix}/health
 *   GET  {prefix}/groups
 *   GET  {prefix}/groups/:groupId
 *   GET  {prefix}/groups/:groupId/products
 *   POST {prefix}/groups/:groupId/mark-used (alias: /consume)
 *   POST {prefix}/groups/:groupId/api-error
 */
export async function handleLayoutingProxyRequest(
  request: Request,
  config: HomypackLayoutingConfig,
  stripPrefix = '/api/layouting',
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const url = new URL(request.url)
  const normPrefix = stripPrefix.replace(/\/+$/, '')
  const subPath = url.pathname.startsWith(normPrefix)
    ? url.pathname.slice(normPrefix.length) || '/'
    : url.pathname

  if (request.method === 'GET' && subPath === '/health') {
    const res = await fetchLayoutingHealth(config)
    return jsonResponse(res.status, res.body, extraHeaders)
  }

  if (request.method === 'GET' && subPath === '/groups') {
    const res = await fetchLayoutingGroups(config, {
      status: url.searchParams.get('status') ?? 'ready',
      include_used: url.searchParams.get('include_used') ?? 'false',
      limit: url.searchParams.get('limit') ?? '50',
    })
    return jsonResponse(res.status, res.body, extraHeaders)
  }

  const groupMatch = /^\/groups\/([^/]+)$/.exec(subPath)
  if (request.method === 'GET' && groupMatch) {
    const res = await fetchLayoutingGroup(config, decodeURIComponent(groupMatch[1]))
    return jsonResponse(res.status, res.body, extraHeaders)
  }

  const productsMatch = /^\/groups\/([^/]+)\/products$/.exec(subPath)
  if (request.method === 'GET' && productsMatch) {
    const res = await fetchLayoutingGroupProducts(config, decodeURIComponent(productsMatch[1]))
    return jsonResponse(res.status, res.body, extraHeaders)
  }

  const markMatch = /^\/groups\/([^/]+)\/(?:mark-used|consume)$/.exec(subPath)
  if (request.method === 'POST' && markMatch) {
    let body: Partial<MarkUsedPayload> = {}
    try {
      body = (await request.json()) as Partial<MarkUsedPayload>
    } catch {
      return jsonResponse(
        400,
        { ok: false, code: 'INVALID_JSON', error: 'Body JSON tidak valid.' },
        extraHeaders,
      )
    }
    const pondJobRef = String(body.pond_job_ref ?? '').trim()
    const usedBy = String(body.used_by ?? '').trim() || 'ERP Pond'
    if (!pondJobRef) {
      return jsonResponse(
        400,
        { ok: false, code: 'VALIDATION_ERROR', error: 'pond_job_ref wajib diisi.' },
        extraHeaders,
      )
    }
    const res = await postLayoutingMarkUsed(config, decodeURIComponent(markMatch[1]), {
      pond_job_ref: pondJobRef,
      used_by: usedBy,
      ...(Array.isArray(body.product_ids) ? { product_ids: body.product_ids } : {}),
    })
    return jsonResponse(res.status, res.body, extraHeaders)
  }

  const errMatch = /^\/groups\/([^/]+)\/api-error$/.exec(subPath)
  if (request.method === 'POST' && errMatch) {
    let body: { error?: string } = {}
    try {
      body = (await request.json()) as { error?: string }
    } catch {
      body = {}
    }
    const res = await postLayoutingApiError(
      config,
      decodeURIComponent(errMatch[1]),
      String(body.error ?? 'Error sinkronisasi ERP Pond'),
    )
    return jsonResponse(res.status, res.body, extraHeaders)
  }

  const cancelDecisionMatch = /^\/groups\/([^/]+)\/(cancel-confirm|cancel-reject)$/.exec(subPath)
  if (request.method === 'POST' && cancelDecisionMatch) {
    let body: {
      request_id?: string
      pond_job_ref?: string
      decided_by?: string
      reason?: string
      note?: string
    } = {}
    try {
      body = (await request.json()) as typeof body
    } catch {
      body = {}
    }
    const res = await postLayoutingCancelDecision(
      config,
      decodeURIComponent(cancelDecisionMatch[1]),
      cancelDecisionMatch[2] as 'cancel-confirm' | 'cancel-reject',
      {
        request_id: body.request_id,
        pond_job_ref: body.pond_job_ref,
        decided_by: String(body.decided_by ?? 'ERP Pond'),
        reason: body.reason,
        note: body.note,
      },
    )
    return jsonResponse(res.status, res.body, extraHeaders)
  }

  return jsonResponse(
    404,
    { ok: false, code: 'NOT_FOUND', error: `Endpoint layouting tidak ditemukan: ${subPath}` },
    extraHeaders,
  )
}
