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

/** Cek duplikasi lokal di ERP Pond untuk pasangan (group_id, product_id, version) aktif. */
export function findDuplicateHomypackJob(
  productions: PondProduction[],
  groupId: string,
  productId: string,
  version: number,
): PondProduction | undefined {
  return productions.find(
    (p) =>
      p.status !== 'cancelled' &&
      p.homypackGroupId === groupId &&
      p.homypackProductId === productId &&
      (p.homypackVersion ?? 1) === version,
  )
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
