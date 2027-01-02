/**
 * CLIENT FRONTEND — INTEGRASI REST API LAYOUTING HOMYPACK ERP
 * ------------------------------------------------------------------
 * Semua request dikirim ke backend proxy (/api/layouting/* di Vite server
 * lokal atau Cloudflare Worker /layouting/* di produksi).
 * Token API HOMYPACK TIDAK PERNAH ada di bundle frontend / browser.
 */
import type { PondProduction } from './types.ts'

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
  cancelled?: boolean
  cancel_state?: string
  cancel_requested?: boolean
  cancellation_status?: string | null
  cancel_reason?: string | null
  cancel_requested_by?: string | null
  cancel_requested_at?: number | null
  products: LayoutingProduct[]
}

export interface LayoutingHealthResponse {
  ok: boolean
  service?: string
  ts?: number
  code?: string
  error?: string
}

export interface LayoutingGroupsResponse {
  ok: boolean
  count: number
  groups: LayoutingGroup[]
}

export interface LayoutingGroupProductsResponse {
  ok: boolean
  group_id: string
  version: number
  status: string
  pond_used: boolean
  products: LayoutingProduct[]
}

export interface LayoutingMarkUsedResponse {
  ok: boolean
  already_consumed?: boolean
  group?: LayoutingGroup
  code?: string
  error?: string
}

export class HomypackApiError extends Error {
  status: number
  code: string
  retryable: boolean
  conflictDetails?: Record<string, unknown>

  constructor(
    message: string,
    options: {
      status: number
      code?: string
      retryable?: boolean
      conflictDetails?: Record<string, unknown>
    },
  ) {
    super(message)
    this.name = 'HomypackApiError'
    this.status = options.status
    this.code = options.code ?? 'API_ERROR'
    this.retryable = Boolean(options.retryable)
    this.conflictDetails = options.conflictDetails
  }
}

type TokenProvider = () => Promise<string | null>
let tokenProvider: TokenProvider | null = null

export function setLayoutingTokenProvider(provider: TokenProvider | null) {
  tokenProvider = provider
}

export function resolveLayoutingApiBase(workerBaseUrl?: string): string {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1'
    if (isLocal) {
      return '/api/layouting'
    }
  }
  const viteWorker =
    workerBaseUrl ??
    ((typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_BILLING_WORKER_URL
      : '') ?? '')
  const cleanWorker = String(viteWorker).trim().replace(/\/+$/, '')
  if (cleanWorker) {
    return `${cleanWorker}/layouting`
  }
  return '/api/layouting'
}

function humanizeConflictError(code: string, fallback: string): string {
  if (code === 'ALREADY_CONSUMED') {
    return 'Data kelompok/produk ini sudah pernah diambil dan dipakai di pekerjaan pond lain (409 ALREADY_CONSUMED). Duplikasi dibatalkan.'
  }
  if (code === 'GROUP_CANCELLED') {
    return 'Kelompok layouting ini sudah dibatalkan di HOMYPACK (409 GROUP_CANCELLED).'
  }
  if (code === 'PRODUCT_NOT_FOUND') {
    return 'Produk tidak ditemukan di dalam kelompok layouting HOMYPACK (409 PRODUCT_NOT_FOUND).'
  }
  return fallback || 'Terjadi konflik data dengan server HOMYPACK (409 Conflict).'
}

async function requestProxy<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST'
    body?: unknown
    timeoutMs?: number
    requiresWorkerAuth?: boolean
    baseOverride?: string
  } = {},
): Promise<T> {
  const base = options.baseOverride ?? resolveLayoutingApiBase()
  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? 12_000
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    if (options.requiresWorkerAuth !== false && base.startsWith('http') && tokenProvider) {
      const idToken = await tokenProvider().catch(() => null)
      if (idToken) headers.Authorization = `Bearer ${idToken}`
    }

    const resp = await fetch(`${base}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    })

    const raw = await resp.text()
    let data: Record<string, unknown> = {}
    try {
      data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    } catch {
      data = { ok: false, error: raw || `HTTP ${resp.status}` }
    }

    if (!resp.ok) {
      const code = String(data.code ?? (resp.status === 409 ? 'CONFLICT' : `HTTP_${resp.status}`))
      const serverErr = String(data.error ?? data.message ?? `HTTP ${resp.status}`)
      const msg = resp.status === 409 ? humanizeConflictError(code, serverErr) : serverErr
      const retryable =
        resp.status === 408 ||
        resp.status === 429 ||
        resp.status === 502 ||
        resp.status === 503 ||
        resp.status === 504 ||
        resp.status >= 500
      throw new HomypackApiError(msg, {
        status: resp.status,
        code,
        retryable,
        conflictDetails: resp.status === 409 ? data : undefined,
      })
    }

    return data as T
  } catch (err) {
    if (err instanceof HomypackApiError) throw err
    const isAbort = err instanceof Error && err.name === 'AbortError'
    throw new HomypackApiError(
      isAbort
        ? 'Koneksi ke server HOMYPACK timeout. Data aman untuk di-retry dengan referensi yang sama.'
        : err instanceof Error
          ? `Gagal menghubungi server HOMYPACK: ${err.message}`
          : 'Gagal menghubungi server HOMYPACK.',
      {
        status: isAbort ? 504 : 503,
        code: isAbort ? 'NETWORK_TIMEOUT' : 'NETWORK_ERROR',
        retryable: true,
      },
    )
  } finally {
    clearTimeout(timer)
  }
}

export function checkLayoutingHealth(baseOverride?: string) {
  return requestProxy<LayoutingHealthResponse>('/health', {
    method: 'GET',
    requiresWorkerAuth: false,
    baseOverride,
  })
}

export function getLayoutingGroups(
  params: {
    status?: 'ready' | 'used_by_pond' | 'completed' | 'all'
    include_used?: boolean
    limit?: number
  } = {},
  baseOverride?: string,
) {
  const qs = new URLSearchParams()
  qs.set('status', params.status ?? 'ready')
  qs.set('include_used', String(params.include_used ?? false))
  qs.set('limit', String(params.limit ?? 50))
  return requestProxy<LayoutingGroupsResponse>(`/groups?${qs.toString()}`, {
    method: 'GET',
    baseOverride,
  })
}

export function getLayoutingGroup(groupId: string, baseOverride?: string) {
  return requestProxy<{ ok: boolean; group: LayoutingGroup }>(
    `/groups/${encodeURIComponent(groupId)}`,
    { method: 'GET', baseOverride },
  )
}

export function getLayoutingGroupProducts(groupId: string, baseOverride?: string) {
  return requestProxy<LayoutingGroupProductsResponse>(
    `/groups/${encodeURIComponent(groupId)}/products`,
    { method: 'GET', baseOverride },
  )
}

export function markLayoutingUsed(
  groupId: string,
  payload: { pond_job_ref: string; used_by: string; product_ids?: string[] },
  baseOverride?: string,
) {
  return requestProxy<LayoutingMarkUsedResponse>(
    `/groups/${encodeURIComponent(groupId)}/mark-used`,
    {
      method: 'POST',
      body: payload,
      baseOverride,
    },
  )
}

export function reportLayoutingApiError(
  groupId: string,
  errorMessage: string,
  baseOverride?: string,
) {
  return requestProxy<{ ok: boolean; group?: LayoutingGroup }>(
    `/groups/${encodeURIComponent(groupId)}/api-error`,
    {
      method: 'POST',
      body: { error: String(errorMessage ?? 'Error sinkronisasi ERP Pond').slice(0, 400) },
      baseOverride,
    },
  )
}

export function confirmLayoutingCancellation(
  groupId: string,
  action: 'cancel-confirm' | 'cancel-reject',
  payload: {
    request_id?: string
    pond_job_ref?: string
    decided_by: string
    reason?: string
    note?: string
  },
  baseOverride?: string,
) {
  return requestProxy<{ ok: boolean; group?: LayoutingGroup; code?: string; error?: string }>(
    `/groups/${encodeURIComponent(groupId)}/${action}`,
    {
      method: 'POST',
      body: payload,
      baseOverride,
    },
  )
}

/** Buat pond_job_ref unik per transaksi pekerjaan ERP Pond untuk idempotensi retry. */
export function buildPondJobRef(
  groupId: string,
  productId: string,
  uniqueSeed?: string,
): string {
  const year = new Date().getFullYear()
  const cleanGroup = groupId.replace(/[^a-zA-Z0-9-]/g, '').slice(-8) || 'LAY'
  const cleanProd = productId.replace(/[^a-zA-Z0-9-]/g, '').slice(-8) || 'ITEM'
  const suffix =
    (uniqueSeed && uniqueSeed.replace(/[^a-zA-Z0-9]/g, '').slice(-8)) ||
    `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase()
  return `POND-JOB-${year}-${cleanGroup}-${cleanProd}-${suffix}`.slice(0, 64)
}

export const HOMYPACK_GROUP_PRODUCT_SENTINEL = '__group__'

/** Cek duplikasi lokal di ERP Pond untuk pasangan (group_id, version) / product_id aktif. */
export function findDuplicateHomypackJob(
  productions: PondProduction[],
  groupId: string,
  productId: string,
  version: number,
): PondProduction | undefined {
  const isWholeGroup = !productId || productId === HOMYPACK_GROUP_PRODUCT_SENTINEL
  return productions.find((p) => {
    if (p.status === 'cancelled') return false
    if (p.homypackGroupId !== groupId) return false
    if ((p.homypackVersion ?? 1) !== version) return false
    if (isWholeGroup) return true
    return p.homypackProductId === HOMYPACK_GROUP_PRODUCT_SENTINEL || p.homypackProductId === productId
  })
}

export function mapLayoutingProductToFormPatch(
  group: Pick<LayoutingGroup, 'group_id' | 'version'>,
  product: LayoutingProduct,
) {
  const up = Math.max(1, Math.round(Number(product.up || 1)))
  const sheets = Math.max(1, Math.round(Number(product.print_sheets || 0)))
  const topL = Number(product.top_length || 0)
  const topW = Number(product.top_width || 0)
  const botL = Number(product.bottom_length || topL)
  const botW = Number(product.bottom_width || topW)
  return {
    productName: String(product.product_name ?? '').trim(),
    sheetQuantity: sheets,
    upCount: up,
    topLength: topL,
    topWidth: topW,
    bottomLength: botL,
    bottomWidth: botW,
    homypackGroupId: group.group_id,
    homypackProductId: product.product_id,
    homypackVersion: Number(group.version || 1),
  }
}

/**
 * Mengonversi 1 hasil grouping HOMYPACK (seluruh kelompok layout) menjadi payload form ERP Pond.
 * Menandai seluruh kelompok sebagai terpakai (`mark-used` tanpa `product_ids`).
 */
export function mapLayoutingGroupToFormPatch(group: LayoutingGroup) {
  const available = group.products.filter((p) => !p.pond_used)
  const items = available.length > 0 ? available : group.products
  const version = Number(group.version || 1)

  if (items.length === 0) {
    return {
      productName: group.group_id,
      sheetQuantity: 1,
      upCount: 1,
      topLength: 0,
      topWidth: 0,
      bottomLength: 0,
      bottomWidth: 0,
      notes: `Hasil grouping HOMYPACK ${group.group_id} (v${version})`,
      homypackGroupId: group.group_id,
      homypackProductId: HOMYPACK_GROUP_PRODUCT_SENTINEL,
      homypackVersion: version,
    }
  }

  const first = items[0]
  const totalUp = Math.max(
    1,
    items.reduce((sum, item) => sum + Math.max(1, Math.round(Number(item.up || 1))), 0),
  )
  const sharedSheets = Math.max(
    1,
    ...items.map((item) => Math.round(Number(item.print_sheets || 0))),
  )

  const topL = Number(first.top_length || 0)
  const topW = Number(first.top_width || 0)
  let botL = Number(first.bottom_length || topL)
  let botW = Number(first.bottom_width || topW)

  // Jika item pertama atas==bawah tetapi ada item lain di grup dengan ukuran berbeda, pakai sebagai ukuran bawah
  if (botL === topL && botW === topW && items.length > 1) {
    const diffItem = items.find(
      (it) =>
        Number(it.top_length || 0) > 0 &&
        Number(it.top_width || 0) > 0 &&
        !(
          (Number(it.top_length) === topL && Number(it.top_width) === topW) ||
          (Number(it.top_length) === topW && Number(it.top_width) === topL)
        ),
    )
    if (diffItem) {
      botL = Number(diffItem.bottom_length || diffItem.top_length || topL)
      botW = Number(diffItem.bottom_width || diffItem.top_width || topW)
    }
  }

  const uniqueNames = Array.from(
    new Set(items.map((i) => String(i.product_name ?? '').trim()).filter(Boolean)),
  )
  const productName =
    items.length === 1
      ? uniqueNames[0] || group.group_id
      : `${group.group_id} — ${uniqueNames.join(' + ')}`.slice(0, 120)

  const breakdown = items
    .map(
      (i) =>
        `• ${i.product_name}: ${Math.round(Number(i.print_sheets || 0))} lbr, ${i.up} Up, Atas ${i.top_length}×${i.top_width} / Bawah ${i.bottom_length}×${i.bottom_width} cm`,
    )
    .join('\n')

  return {
    productName,
    sheetQuantity: sharedSheets,
    upCount: totalUp,
    topLength: topL,
    topWidth: topW,
    bottomLength: botL,
    bottomWidth: botW,
    notes: `Hasil grouping HOMYPACK ${group.group_id} (v${version}, ${items.length} item):\n${breakdown}`,
    homypackGroupId: group.group_id,
    homypackProductId: HOMYPACK_GROUP_PRODUCT_SENTINEL,
    homypackVersion: version,
  }
}

/** Mendeteksi permintaan pembatalan dari berbagai variasi field payload HOMYPACK API (`cancel_state`, `cancelled`, `cancel_requested`, `status`). */
export function extractGroupCancelRequest(group: LayoutingGroup): {
  reason: string
  requestedBy: string
  cancelState: string
  finalCancelled: boolean
} | null {
  const cs = String(group.cancel_state ?? '').trim().toLowerCase()
  const status = String(group.status ?? '').trim().toLowerCase()
  const cStatus = String(group.cancellation_status ?? '').trim().toLowerCase()
  if (cs === 'rejected' || cs === 'declined') return null

  const hasCancelState = cs !== '' && cs !== 'none'
  const isFinalCancelled = Boolean(group.cancelled) || status === 'cancelled' || cs === 'approved' || cs === 'cancelled'
  const wantsCancel =
    Boolean(group.cancel_requested) ||
    hasCancelState ||
    isFinalCancelled ||
    status === 'cancel_requested' ||
    status === 'pending_cancel' ||
    cStatus === 'pending'

  if (!wantsCancel) return null
  return {
    reason: String(group.cancel_reason ?? '').trim() || 'Permintaan pembatalan dari HOMYPACK Layouting',
    requestedBy: String(group.cancel_requested_by ?? '').trim() || 'HOMYPACK Layouting',
    cancelState: cs || status || (group.cancelled ? 'cancelled' : 'pending'),
    finalCancelled: isFinalCancelled && (!hasCancelState || cs === 'approved' || cs === 'cancelled'),
  }
}
