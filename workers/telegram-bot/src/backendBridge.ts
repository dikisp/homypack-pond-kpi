/**
 * BACKEND BRIDGE — CLOUDFLARE WORKER → FIREBASE CLOUD FUNCTIONS → FIRESTORE
 *
 * Prioritas utama: memanggil Firebase Cloud Functions (telegramApi) memakai Admin SDK
 * dengan header keamanan `X-Internal-Secret`.
 * Fallback Spark Free (opsional): jika `FIREBASE_FUNCTIONS_URL` belum diisi tetapi
 * `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` tersedia di Worker Secrets,
 * dapat berkomunikasi langsung ke Firestore REST API dengan kontrak yang identik.
 */
import { calculateTotalLC, formatJakartaNow } from './pondLogic.ts'

export interface TelegramWorkerEnv {
  BOT_TOKEN: string
  WEBHOOK_SECRET: string
  FIREBASE_PROJECT_ID: string
  TIMEZONE?: string
  TELEGRAM_ALLOWED_IDS?: string
  FIREBASE_FUNCTIONS_URL?: string
  INTERNAL_BRIDGE_SECRET?: string
  FIREBASE_CLIENT_EMAIL?: string
  FIREBASE_PRIVATE_KEY?: string
}

export interface AuthorizedEmployee {
  id: string
  name: string
  role: 'owner' | 'operator' | 'viewer'
  username: string
  telegramUserId: string
}

export interface CustomerChoice {
  id: string
  customerId: string
  customerName: string
  companyName?: string
  type: 'internal' | 'external'
}

export interface HistoryItem {
  id: string
  productName: string
  customerName: string
  topLength: number
  topWidth: number
  bottomLength: number
  bottomWidth: number
  upCount: number
  sheetQuantity: number
  estimatedOutput: number
  actualOutput: number
  rejectQuantity: number
  lcMultiplier: number
  totalLC: number
  status: string
  createdAt: string
  createdWibLabel: string
}

export type WizardStep =
  | 'await_bind_employee'
  | 'await_customer'
  | 'await_product'
  | 'await_up'
  | 'await_top_size'
  | 'await_bottom_size'
  | 'await_quantity'
  | 'await_status'
  | 'await_actual_reject'
  | 'await_confirm'
  | 'await_complete_select'
  | 'await_complete_qty'
  | 'await_revise_select'
  | 'await_revise_action'
  | 'await_revise_value'
  | 'await_cancel_reason'

export interface TelegramLinkStatus {
  linked: boolean
  employeeId?: string
  name?: string
  role?: string
  telegramAuthorized?: boolean
  isActive?: boolean
}

export interface EmployeeBindCandidate {
  id: string
  name: string
  username: string
  role: string
  alreadyBound: boolean
}

export interface BindEmployeeResult {
  ok: boolean
  name?: string
  role?: string
  telegramAuthorized?: boolean
  error?: string
}

export interface BotSessionState {
  step: WizardStep
  draftId: string
  customerMode?: 'master' | 'internal' | 'manual_external'
  customerId?: string
  customerName?: string
  customerType?: 'internal' | 'external'
  productName?: string
  upCount?: number
  topLength?: number
  topWidth?: number
  bottomLength?: number
  bottomWidth?: number
  sheetQuantity?: number
  status?: 'in_progress' | 'completed'
  actualOutput?: number
  rejectQuantity?: number
  targetProductionId?: string
  targetProductLabel?: string
  targetEstimatedOutput?: number
  reviseField?: 'qty' | 'size' | 'up' | 'product'
  pendingJobIds?: string[]
  pendingCustomerIds?: string[]
  pendingEmployeeIds?: string[]
}

export interface CreateProductionPayload {
  telegramUserId: string
  idempotencyKey: string
  customerMode?: 'master' | 'internal' | 'manual_external'
  customerId: string
  customerName: string
  productName: string
  topLength: number
  topWidth: number
  bottomLength?: number
  bottomWidth?: number
  sheetQuantity: number
  upCount?: number
  status?: 'in_progress' | 'completed'
  actualOutput?: number
  rejectQuantity?: number
  notes?: string
}

export interface CompleteProductionPayload {
  telegramUserId: string
  productionId: string
  actualOutput: number
  rejectQuantity: number
  notes?: string
}

export interface CompleteProductionResult {
  ok: boolean
  productionId: string
  productName: string
  customerName: string
  actualOutput: number
  rejectQuantity: number
  completedWibLabel: string
}

export interface ReviseProductionPayload {
  telegramUserId: string
  productionId: string
  productName?: string
  upCount?: number
  topLength?: number
  topWidth?: number
  bottomLength?: number
  bottomWidth?: number
  sheetQuantity?: number
}

export interface ReviseProductionResult {
  ok: boolean
  productionId: string
  productName: string
  customerName: string
  upCount: number
  topLength: number
  topWidth: number
  bottomLength: number
  bottomWidth: number
  sheetQuantity: number
  estimatedOutput: number
  lcMultiplier: 1 | 2
  totalLC: number
  updatedWibLabel: string
}

export interface CancelProductionPayload {
  telegramUserId: string
  productionId: string
  reason: string
}

export interface CancelProductionResult {
  ok: boolean
  productionId: string
  productName: string
  customerName: string
  reason: string
  cancelledWibLabel: string
}

export interface CreateProductionResult {
  ok: boolean
  duplicate: boolean
  employee: AuthorizedEmployee
  customer: CustomerChoice
  lc: { dimensionsMatch: boolean; multiplier: 1 | 2; totalLC: number }
  productionId: string
  createdWibLabel: string
}

export interface BackendBridge {
  getSession: (telegramUserId: string) => Promise<BotSessionState | null>
  setSession: (telegramUserId: string, session: BotSessionState | null) => Promise<void>
  getTelegramLinkStatus: (telegramUserId: string) => Promise<TelegramLinkStatus>
  searchEmployeesForBinding: (
    telegramUserId: string,
    query: string,
  ) => Promise<EmployeeBindCandidate[]>
  requestEmployeeBinding: (
    telegramUserId: string,
    employeeId: string,
  ) => Promise<BindEmployeeResult>
  authCheck: (telegramUserId: string) => Promise<AuthorizedEmployee | null>
  listCustomers: (telegramUserId: string, query?: string) => Promise<CustomerChoice[]>
  listHistory: (telegramUserId: string, limit?: number) => Promise<HistoryItem[]>
  listOpenJobs: (telegramUserId: string, limit?: number) => Promise<HistoryItem[]>
  listEditableJobs: (telegramUserId: string, limit?: number) => Promise<HistoryItem[]>
  createProduction: (payload: CreateProductionPayload) => Promise<CreateProductionResult>
  completeProduction: (payload: CompleteProductionPayload) => Promise<CompleteProductionResult>
  reviseProduction: (payload: ReviseProductionPayload) => Promise<ReviseProductionResult>
  cancelProduction: (payload: CancelProductionPayload) => Promise<CancelProductionResult>
}

export function createCloudFunctionsBridge(env: TelegramWorkerEnv): BackendBridge {
  const fnUrl = String(env.FIREBASE_FUNCTIONS_URL ?? '').trim().replace(/\/+$/, '')
  const bridgeSecret = String(env.INTERNAL_BRIDGE_SECRET ?? '').trim()

  if (fnUrl) {
    if (!bridgeSecret) {
      throw new Error('INTERNAL_BRIDGE_SECRET wajib dikonfigurasi saat memakai FIREBASE_FUNCTIONS_URL.')
    }

    const callFn = async <T>(payload: Record<string, unknown>, allowForbidden = false): Promise<T | null> => {
      const resp = await fetch(fnUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Secret': bridgeSecret,
        },
        body: JSON.stringify(payload),
      })
      if (allowForbidden && resp.status === 403) {
        return null
      }
      const data = (await resp.json()) as T & { error?: string }
      if (!resp.ok || data.error) {
        throw new Error(data.error || `Firebase Functions HTTP ${resp.status}`)
      }
      return data
    }

    return {
      async getSession(telegramUserId) {
        const res = await callFn<{ session: BotSessionState | null }>({
          action: 'session_get',
          telegramUserId,
        })
        return res?.session ?? null
      },
      async setSession(telegramUserId, session) {
        await callFn({
          action: 'session_set',
          telegramUserId,
          session,
        })
      },
      async getTelegramLinkStatus(telegramUserId) {
        const res = await callFn<TelegramLinkStatus>({
          action: 'link_status',
          telegramUserId,
        })
        return res ?? { linked: false }
      },
      async searchEmployeesForBinding(telegramUserId, query) {
        const res = await callFn<{ employees: EmployeeBindCandidate[] }>({
          action: 'search_employees',
          telegramUserId,
          query,
        })
        return res?.employees ?? []
      },
      async requestEmployeeBinding(telegramUserId, employeeId) {
        const resp = await fetch(fnUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Internal-Secret': bridgeSecret,
          },
          body: JSON.stringify({
            action: 'request_bind',
            telegramUserId,
            employeeId,
          }),
        })
        return (await resp.json()) as BindEmployeeResult
      },
      async authCheck(telegramUserId) {
        const res = await callFn<{ authorized: boolean; employee: AuthorizedEmployee }>(
          { action: 'auth_check', telegramUserId },
          true,
        )
        return res?.authorized ? res.employee : null
      },
      async listCustomers(telegramUserId, query) {
        const res = await callFn<{ customers: CustomerChoice[] }>({
          action: 'list_customers',
          telegramUserId,
          query,
        })
        return res?.customers ?? []
      },
      async listHistory(telegramUserId, limit = 10) {
        const res = await callFn<{ items: HistoryItem[] }>({
          action: 'list_history',
          telegramUserId,
          limit,
        })
        return res?.items ?? []
      },
      async listOpenJobs(telegramUserId, limit = 10) {
        const res = await callFn<{ items: HistoryItem[] }>({
          action: 'list_open_jobs',
          telegramUserId,
          limit,
        })
        return res?.items ?? []
      },
      async listEditableJobs(telegramUserId, limit = 10) {
        const res = await callFn<{ items: HistoryItem[] }>({
          action: 'list_editable_jobs',
          telegramUserId,
          limit,
        })
        return res?.items ?? []
      },
      async createProduction(payload) {
        const res = await callFn<CreateProductionResult>({
          action: 'create_production',
          ...payload,
        })
        if (!res) throw new Error('Gagal menyimpan produksi via Cloud Functions.')
        return res
      },
      async completeProduction(payload) {
        const res = await callFn<CompleteProductionResult>({
          action: 'complete_production',
          ...payload,
        })
        if (!res) throw new Error('Gagal menyelesaikan produksi via Cloud Functions.')
        return res
      },
      async reviseProduction(payload) {
        const res = await callFn<ReviseProductionResult>({
          action: 'revise_production',
          ...payload,
        })
        if (!res) throw new Error('Gagal merevisi produksi via Cloud Functions.')
        return res
      },
      async cancelProduction(payload) {
        const res = await callFn<CancelProductionResult>({
          action: 'cancel_production',
          ...payload,
        })
        if (!res) throw new Error('Gagal membatalkan produksi via Cloud Functions.')
        return res
      },
    }
  }

  // Mode utama tanpa Cloud Functions: langsung ke Firestore REST API (Firebase Spark Free Plan)
  if (!env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
    throw new Error(
      'Konfigurasi backend belum lengkap: pasang secret FIREBASE_CLIENT_EMAIL dan FIREBASE_PRIVATE_KEY di Cloudflare Worker.',
    )
  }

  return createFirestoreRestFallbackBridge(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_CLIENT_EMAIL,
    env.FIREBASE_PRIVATE_KEY,
  )
}

/* ------------------------------------------------------------------ */
/* Firestore REST Fallback Bridge (Service Account JWT via WebCrypto) */
/* ------------------------------------------------------------------ */

type FsVal =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FsVal[] } }
  | { mapValue: { fields?: Record<string, FsVal> } }

function toFsVal(val: unknown): FsVal {
  if (val === null || val === undefined) return { nullValue: null }
  if (typeof val === 'object' && val !== null && '__fsTimestamp' in (val as Record<string, unknown>)) {
    return { timestampValue: String((val as { __fsTimestamp: string }).__fsTimestamp) }
  }
  if (typeof val === 'boolean') return { booleanValue: val }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null }
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val }
  }
  if (typeof val === 'string') return { stringValue: val }
  if (Array.isArray(val)) return { arrayValue: { values: val.map((v) => toFsVal(v)) } }
  if (typeof val === 'object') {
    const fields: Record<string, FsVal> = {}
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFsVal(v)
    }
    return { mapValue: { fields } }
  }
  return { stringValue: String(val) }
}

function fromFsVal(val: FsVal | undefined): unknown {
  if (!val) return null
  if ('nullValue' in val) return null
  if ('booleanValue' in val) return Boolean(val.booleanValue)
  if ('integerValue' in val) return Number(val.integerValue)
  if ('doubleValue' in val) return Number(val.doubleValue)
  if ('timestampValue' in val) return String(val.timestampValue)
  if ('stringValue' in val) return String(val.stringValue)
  if ('arrayValue' in val) return (val.arrayValue?.values ?? []).map((x) => fromFsVal(x))
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(val.mapValue?.fields ?? {})) {
      out[k] = fromFsVal(v)
    }
    return out
  }
  return null
}

function fromFsFields(fields?: Record<string, FsVal>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(fields ?? {})) {
    out[k] = fromFsVal(v)
  }
  return out
}

function b64UrlBytes(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

async function getOAuthToken(clientEmail: string, privateKeyPem: string): Promise<string> {
  let rawPem = String(privateKeyPem ?? '').trim()
  if (rawPem.startsWith('{') && rawPem.includes('private_key')) {
    try {
      const parsed = JSON.parse(rawPem) as { private_key?: string }
      if (parsed.private_key) rawPem = parsed.private_key
    } catch {
      /* lanjut */
    }
  }
  const normalized = rawPem.replace(/\\n/g, '\n')
  const match = /-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/.exec(normalized)
  if (!match) throw new Error('FIREBASE_PRIVATE_KEY tidak valid.')
  const raw = atob(match[1].replace(/[^A-Za-z0-9+/=]/g, ''))
  const buf = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) buf[i] = raw.charCodeAt(i)

  const now = Math.floor(Date.now() / 1000)
  const enc = new TextEncoder()
  const hdr = b64UrlBytes(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })))
  const clm = b64UrlBytes(
    enc.encode(
      JSON.stringify({
        iss: clientEmail,
        scope: 'https://www.googleapis.com/auth/datastore',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    ),
  )
  const input = `${hdr}.${clm}`
  const key = await crypto.subtle.importKey(
    'pkcs8',
    buf.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(input)))
  const jwt = `${input}.${b64UrlBytes(sig)}`

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }).toString(),
  })
  const json = (await resp.json()) as { access_token?: string; error_description?: string }
  if (!resp.ok || !json.access_token) {
    throw new Error(json.error_description || 'Gagal OAuth Google untuk Firestore.')
  }
  return json.access_token
}

function createFirestoreRestFallbackBridge(
  projectId: string,
  clientEmail: string,
  privateKeyPem: string,
): BackendBridge {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`
  let cachedAuth: { token: string; expiresAtMs: number } | null = null

  const tokenHeader = async () => {
    const now = Date.now()
    if (!cachedAuth || now >= cachedAuth.expiresAtMs) {
      const token = await getOAuthToken(clientEmail, privateKeyPem)
      cachedAuth = { token, expiresAtMs: now + 50 * 60_000 }
    }
    return { Authorization: `Bearer ${cachedAuth.token}` }
  }

  const getDoc = async (path: string) => {
    const resp = await fetch(`${baseUrl}/${path}`, { headers: await tokenHeader() })
    if (resp.status === 404) return null
    if (!resp.ok) throw new Error(`Firestore GET ${path} (${resp.status})`)
    const doc = (await resp.json()) as { name: string; fields?: Record<string, FsVal> }
    return { id: doc.name.split('/').pop() ?? path, data: fromFsFields(doc.fields) }
  }

  const setDoc = async (path: string, data: Record<string, unknown>) => {
    const fields: Record<string, FsVal> = {}
    for (const [k, v] of Object.entries(data)) {
      if (v !== undefined) fields[k] = toFsVal(v)
    }
    const resp = await fetch(`${baseUrl}/${path}`, {
      method: 'PATCH',
      headers: { ...(await tokenHeader()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    })
    if (!resp.ok) throw new Error(`Firestore SET ${path} (${resp.status})`)
  }

  const patchDoc = async (path: string, data: Record<string, unknown>) => {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined)
    if (keys.length === 0) return
    const fields: Record<string, FsVal> = {}
    for (const k of keys) fields[k] = toFsVal(data[k])
    const mask = keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&')
    const resp = await fetch(`${baseUrl}/${path}?${mask}`, {
      method: 'PATCH',
      headers: { ...(await tokenHeader()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    })
    if (!resp.ok) throw new Error(`Firestore PATCH ${path} (${resp.status})`)
  }

  const deleteDoc = async (path: string) => {
    await fetch(`${baseUrl}/${path}`, { method: 'DELETE', headers: await tokenHeader() })
  }

  const listCollection = async (col: string) => {
    const docs: Array<{ id: string; data: Record<string, unknown> }> = []
    let pageToken = ''
    do {
      const q = new URLSearchParams({ pageSize: '500' })
      if (pageToken) q.set('pageToken', pageToken)
      const resp = await fetch(`${baseUrl}/${col}?${q.toString()}`, { headers: await tokenHeader() })
      if (!resp.ok) throw new Error(`Firestore LIST ${col} (${resp.status})`)
      const json = (await resp.json()) as {
        documents?: Array<{ name: string; fields?: Record<string, FsVal> }>
        nextPageToken?: string
      }
      for (const d of json.documents ?? []) {
        docs.push({ id: d.name.split('/').pop() ?? '', data: fromFsFields(d.fields) })
      }
      pageToken = json.nextPageToken ?? ''
    } while (pageToken)
    return docs
  }

  const authCheck = async (telegramUserId: string): Promise<AuthorizedEmployee | null> => {
    const cleanId = String(telegramUserId ?? '').replace(/\D/g, '')
    if (!cleanId) return null
    const all = await listCollection('employees')
    const found = all.find(
      (d) =>
        String(d.data.telegramUserId ?? '') === cleanId &&
        d.data.telegramAuthorized === true &&
        d.data.isActive !== false,
    )
    if (!found) return null
    return {
      id: found.id,
      name: String(found.data.name ?? ''),
      role: (found.data.role as AuthorizedEmployee['role']) ?? 'operator',
      username: String(found.data.username ?? ''),
      telegramUserId: cleanId,
    }
  }

  return {
    async getSession(telegramUserId) {
      const doc = await getDoc(`telegram_sessions/${telegramUserId}`)
      if (!doc) return null
      return doc.data as unknown as BotSessionState
    },
    async setSession(telegramUserId, session) {
      if (!session) {
        await deleteDoc(`telegram_sessions/${telegramUserId}`)
      } else {
        await setDoc(`telegram_sessions/${telegramUserId}`, {
          ...session,
          updatedAt: { __fsTimestamp: new Date().toISOString() },
        })
      }
    },
    authCheck,
    async getTelegramLinkStatus(telegramUserId) {
      const cleanId = String(telegramUserId ?? '').replace(/\D/g, '')
      if (!cleanId) return { linked: false }
      const all = await listCollection('employees')
      const found = all.find((d) => String(d.data.telegramUserId ?? '') === cleanId)
      if (!found) return { linked: false }
      return {
        linked: true,
        employeeId: found.id,
        name: String(found.data.name ?? ''),
        role: String(found.data.role ?? 'operator'),
        telegramAuthorized: found.data.telegramAuthorized === true,
        isActive: found.data.isActive !== false,
      }
    },
    async searchEmployeesForBinding(telegramUserId, query) {
      const cleanId = String(telegramUserId ?? '').replace(/\D/g, '')
      const q = String(query ?? '').trim().toLowerCase()
      const all = await listCollection('employees')
      return all
        .filter((d) => d.data.isActive !== false)
        .map((d) => {
          const bound = String(d.data.telegramUserId ?? '')
          return {
            id: d.id,
            name: String(d.data.name ?? ''),
            username: String(d.data.username ?? ''),
            role: String(d.data.role ?? 'operator'),
            alreadyBound: Boolean(bound) && bound !== cleanId,
          }
        })
        .filter(
          (e) =>
            !q ||
            e.name.toLowerCase().includes(q) ||
            e.username.toLowerCase().includes(q),
        )
        .slice(0, 8)
    },
    async requestEmployeeBinding(telegramUserId, employeeId) {
      const cleanId = String(telegramUserId ?? '').replace(/\D/g, '')
      if (!cleanId || !employeeId) {
        return { ok: false, error: 'Telegram ID dan karyawan wajib diisi.' }
      }
      const all = await listCollection('employees')
      const conflict = all.find(
        (d) => String(d.data.telegramUserId ?? '') === cleanId && d.id !== employeeId,
      )
      if (conflict) {
        return {
          ok: false,
          error: `1 Telegram ID hanya untuk 1 karyawan. ID Anda sudah terhubung ke "${String(conflict.data.name ?? 'karyawan lain')}".`,
        }
      }
      const target = all.find((d) => d.id === employeeId)
      if (!target) return { ok: false, error: 'Akun karyawan tidak ditemukan.' }
      if (target.data.isActive === false) {
        return { ok: false, error: 'Akun karyawan sedang nonaktif.' }
      }
      const existingBound = String(target.data.telegramUserId ?? '')
      if (existingBound && existingBound !== cleanId) {
        return {
          ok: false,
          error: `Akun "${String(target.data.name ?? '')}" sudah terhubung ke Telegram ID lain (1 ID = 1 karyawan). Minta Owner melepas tautan lama di menu Akun & Hak Akses.`,
        }
      }
      const authorized = existingBound === cleanId && target.data.telegramAuthorized === true
      await patchDoc(`employees/${employeeId}`, {
        telegramUserId: cleanId,
        telegramAuthorized: authorized,
        telegramClaimedAt: { __fsTimestamp: new Date().toISOString() },
      })
      return {
        ok: true,
        name: String(target.data.name ?? ''),
        role: String(target.data.role ?? 'operator'),
        telegramAuthorized: authorized,
      }
    },
    async listCustomers(telegramUserId, query) {
      const emp = await authCheck(telegramUserId)
      if (!emp) throw new Error('Akun Telegram belum diotorisasi.')
      const q = String(query ?? '').trim().toLowerCase()
      const docs = await listCollection('customers')
      return docs
        .map((d) => ({
          id: d.id,
          customerId: String(d.data.customerId ?? d.id),
          customerName: String(d.data.customerName ?? d.data.name ?? ''),
          companyName: String(d.data.companyName ?? d.data.company ?? ''),
          type: (d.data.type === 'internal' ? 'internal' : 'external') as 'internal' | 'external',
          status: d.data.status === 'inactive' ? 'inactive' : 'active',
        }))
        .filter((c) => c.status === 'active')
        .filter(
          (c) =>
            !q ||
            c.customerName.toLowerCase().includes(q) ||
            c.companyName.toLowerCase().includes(q),
        )
        .slice(0, 12)
    },
    async listHistory(telegramUserId, limit = 10) {
      const emp = await authCheck(telegramUserId)
      if (!emp) throw new Error('Akun Telegram belum diotorisasi.')
      const docs = await listCollection('pond_productions')
      return docs
        .filter((d) => String(d.data.employeeId ?? '') === emp.id)
        .map((d) => {
          const createdAt = String(d.data.createdAt ?? d.data.startTime ?? new Date().toISOString())
          const up = Math.max(1, Number(d.data.upCount ?? 1))
          const qty = Number(d.data.sheetQuantity ?? 0)
          return {
            id: d.id,
            productName: String(d.data.productName ?? ''),
            customerName: String(d.data.customerName ?? ''),
            topLength: Number(d.data.topLength ?? 0),
            topWidth: Number(d.data.topWidth ?? 0),
            bottomLength: Number(d.data.bottomLength ?? 0),
            bottomWidth: Number(d.data.bottomWidth ?? 0),
            upCount: up,
            sheetQuantity: qty,
            estimatedOutput: Number(d.data.estimatedOutput ?? qty * up),
            actualOutput: Number(d.data.actualOutput ?? 0),
            rejectQuantity: Number(d.data.rejectQuantity ?? 0),
            lcMultiplier: Number(d.data.lcMultiplier ?? 1),
            totalLC: Number(d.data.totalLC ?? qty),
            status: String(d.data.status ?? 'in_progress'),
            createdAt,
            createdWibLabel: formatJakartaNow(new Date(createdAt)),
          }
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
    },
    async listOpenJobs(telegramUserId, limit = 10) {
      const emp = await authCheck(telegramUserId)
      if (!emp) throw new Error('Akun Telegram belum diotorisasi.')
      const docs = await listCollection('pond_productions')
      return docs
        .filter((d) => {
          const st = String(d.data.status ?? '')
          const open = st === 'pending' || st === 'in_progress'
          return open && (emp.role === 'owner' || String(d.data.employeeId ?? '') === emp.id)
        })
        .map((d) => {
          const createdAt = String(d.data.createdAt ?? d.data.startTime ?? new Date().toISOString())
          const up = Math.max(1, Number(d.data.upCount ?? 1))
          const qty = Number(d.data.sheetQuantity ?? 0)
          return {
            id: d.id,
            productName: String(d.data.productName ?? ''),
            customerName: String(d.data.customerName ?? ''),
            topLength: Number(d.data.topLength ?? 0),
            topWidth: Number(d.data.topWidth ?? 0),
            bottomLength: Number(d.data.bottomLength ?? 0),
            bottomWidth: Number(d.data.bottomWidth ?? 0),
            upCount: up,
            sheetQuantity: qty,
            estimatedOutput: Number(d.data.estimatedOutput ?? qty * up),
            actualOutput: Number(d.data.actualOutput ?? 0),
            rejectQuantity: Number(d.data.rejectQuantity ?? 0),
            lcMultiplier: Number(d.data.lcMultiplier ?? 1),
            totalLC: Number(d.data.totalLC ?? qty),
            status: String(d.data.status ?? 'in_progress'),
            createdAt,
            createdWibLabel: formatJakartaNow(new Date(createdAt)),
          }
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
    },
    async listEditableJobs(telegramUserId, limit = 10) {
      const emp = await authCheck(telegramUserId)
      if (!emp) throw new Error('Akun Telegram belum diotorisasi.')
      const docs = await listCollection('pond_productions')
      return docs
        .filter((d) => {
          const st = String(d.data.status ?? '')
          if (emp.role === 'owner') return st !== 'cancelled'
          return (
            String(d.data.employeeId ?? '') === emp.id &&
            (st === 'pending' || st === 'in_progress')
          )
        })
        .map((d) => {
          const createdAt = String(d.data.createdAt ?? d.data.startTime ?? new Date().toISOString())
          const up = Math.max(1, Number(d.data.upCount ?? 1))
          const qty = Number(d.data.sheetQuantity ?? 0)
          return {
            id: d.id,
            productName: String(d.data.productName ?? ''),
            customerName: String(d.data.customerName ?? ''),
            topLength: Number(d.data.topLength ?? 0),
            topWidth: Number(d.data.topWidth ?? 0),
            bottomLength: Number(d.data.bottomLength ?? 0),
            bottomWidth: Number(d.data.bottomWidth ?? 0),
            upCount: up,
            sheetQuantity: qty,
            estimatedOutput: Number(d.data.estimatedOutput ?? qty * up),
            actualOutput: Number(d.data.actualOutput ?? 0),
            rejectQuantity: Number(d.data.rejectQuantity ?? 0),
            lcMultiplier: Number(d.data.lcMultiplier ?? 1),
            totalLC: Number(d.data.totalLC ?? qty),
            status: String(d.data.status ?? 'in_progress'),
            createdAt,
            createdWibLabel: formatJakartaNow(new Date(createdAt)),
          }
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
    },
    async createProduction(payload) {
      const emp = await authCheck(payload.telegramUserId)
      if (!emp) throw new Error('Akun Telegram belum diotorisasi.')
      if (emp.role !== 'owner' && emp.role !== 'operator') {
        throw new Error(`Role "${emp.role}" tidak diizinkan input produksi.`)
      }

      const idempotencyKey = payload.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
      const docId = `tg_${idempotencyKey}`
      const existing = await getDoc(`pond_productions/${docId}`)

      const custDocs = await listCollection('customers')
      const activeCusts = custDocs
        .map((d) => ({
          id: d.id,
          customerId: String(d.data.customerId ?? d.id),
          customerName: String(d.data.customerName ?? d.data.name ?? ''),
          type: (d.data.type === 'internal' ? 'internal' : 'external') as 'internal' | 'external',
          status: d.data.status === 'inactive' ? 'inactive' : 'active',
        }))
        .filter((c) => c.status === 'active')

      const nowIso = new Date().toISOString()
      let cust =
        activeCusts.find((c) => c.id === payload.customerId || c.customerId === payload.customerId) ??
        activeCusts.find(
          (c) => c.customerName.trim().toLowerCase() === payload.customerName.trim().toLowerCase(),
        )

      if (!cust) {
        if (payload.customerMode === 'internal' || payload.customerId === '__internal__') {
          const intMatch = activeCusts.find((c) => c.type === 'internal')
          cust = intMatch ?? {
            id: 'internal-homypack',
            customerId: 'internal-homypack',
            customerName: payload.customerName.trim() || 'Internal HOMYPACK',
            type: 'internal',
            status: 'active',
          }
        } else if (payload.customerMode === 'manual_external' && payload.customerName.trim()) {
          const newCustId = `cus_tg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
          const cleanCustName = payload.customerName.trim()
          await setDoc(`customers/${newCustId}`, {
            id: newCustId,
            customerId: newCustId,
            name: cleanCustName,
            customerName: cleanCustName,
            type: 'external',
            status: 'active',
            pricePer1000: null,
            createdAt: { __fsTimestamp: nowIso },
            updatedAt: { __fsTimestamp: nowIso },
          })
          cust = {
            id: newCustId,
            customerId: newCustId,
            customerName: cleanCustName,
            type: 'external',
            status: 'active',
          }
        } else {
          throw new Error(`Customer "${payload.customerName}" tidak ditemukan.`)
        }
      }

      const botL = payload.bottomLength && payload.bottomLength > 0 ? payload.bottomLength : payload.topLength
      const botW = payload.bottomWidth && payload.bottomWidth > 0 ? payload.bottomWidth : payload.topWidth
      const lc = calculateTotalLC(payload.sheetQuantity, payload.topLength, payload.topWidth, botL, botW)

      if (existing) {
        return {
          ok: true,
          duplicate: true,
          employee: emp,
          customer: cust,
          lc,
          productionId: docId,
          createdWibLabel: formatJakartaNow(new Date(String(existing.data.createdAt ?? nowIso))),
        }
      }

      const upCount = Math.max(1, Math.round(Number(payload.upCount ?? 1)))
      const estimatedOutput = Math.round(payload.sheetQuantity * upCount)
      const isCompleted = payload.status === 'completed'
      const actualOutput = isCompleted
        ? Math.max(0, Math.round(Number(payload.actualOutput ?? estimatedOutput)))
        : 0
      const rejectQuantity = isCompleted
        ? Math.max(0, Math.round(Number(payload.rejectQuantity ?? 0)))
        : 0

      const record = {
        id: docId,
        employeeId: emp.id,
        employeeName: emp.name,
        productName: payload.productName.trim(),
        customerId: cust.customerId,
        customerName: cust.customerName,
        customerType: cust.type,
        topLength: payload.topLength,
        topWidth: payload.topWidth,
        bottomLength: botL,
        bottomWidth: botW,
        upCount,
        sheetQuantity: payload.sheetQuantity,
        lcMultiplier: lc.multiplier,
        totalLC: lc.totalLC,
        estimatedOutput,
        actualOutput,
        rejectQuantity,
        startTime: { __fsTimestamp: nowIso },
        endTime: isCompleted ? { __fsTimestamp: nowIso } : null,
        status: isCompleted ? 'completed' : 'in_progress',
        notes: payload.notes || 'Input melalui Telegram Bot HOMYPACK',
        sourceChannel: 'telegram',
        telegramUserId: payload.telegramUserId,
        telegramIdempotencyKey: idempotencyKey,
        createdBy: emp.id,
        updatedBy: emp.id,
        createdAt: { __fsTimestamp: nowIso },
        updatedAt: { __fsTimestamp: nowIso },
      }

      await setDoc(`pond_productions/${docId}`, record)
      const auditId = `paudit_tg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
      await setDoc(`pond_audit_logs/${auditId}`, {
        id: auditId,
        productionId: docId,
        productionLabel: `${payload.productName.trim()} — ${emp.name}`,
        changedBy: emp.id,
        changedByName: emp.name,
        changedByRole: emp.role,
        changedAt: { __fsTimestamp: nowIso },
        action: isCompleted ? 'complete' : 'create',
        previousData: null,
        updatedData: {
          id: docId,
          productName: payload.productName.trim(),
          customerName: cust.customerName,
          upCount,
          sheetQuantity: payload.sheetQuantity,
          totalLC: lc.totalLC,
          status: record.status,
          actualOutput,
          rejectQuantity,
        },
        note: isCompleted
          ? 'Input langsung selesai melalui Telegram Bot'
          : 'Input produksi melalui Telegram Bot',
      })

      return {
        ok: true,
        duplicate: false,
        employee: emp,
        customer: cust,
        lc,
        productionId: docId,
        createdWibLabel: formatJakartaNow(new Date(nowIso)),
      }
    },
    async completeProduction(payload) {
      const emp = await authCheck(payload.telegramUserId)
      if (!emp) throw new Error('Akun Telegram belum diotorisasi.')
      if (emp.role !== 'owner' && emp.role !== 'operator') {
        throw new Error(`Role "${emp.role}" tidak diizinkan menyelesaikan produksi.`)
      }
      const existing = await getDoc(`pond_productions/${payload.productionId}`)
      if (!existing) throw new Error('Pekerjaan tidak ditemukan.')
      if (emp.role !== 'owner' && String(existing.data.employeeId ?? '') !== emp.id) {
        throw new Error('Anda hanya boleh menyelesaikan pekerjaan milik Anda sendiri.')
      }
      const st = String(existing.data.status ?? '')
      if (st !== 'pending' && st !== 'in_progress') {
        throw new Error(`Pekerjaan sudah berstatus "${st}" dan terkunci.`)
      }

      const nowIso = new Date().toISOString()
      const actualOutput = Math.max(0, Math.round(Number(payload.actualOutput ?? 0)))
      const rejectQuantity = Math.max(0, Math.round(Number(payload.rejectQuantity ?? 0)))
      await patchDoc(`pond_productions/${payload.productionId}`, {
        status: 'completed',
        actualOutput,
        rejectQuantity,
        ...(payload.notes ? { notes: payload.notes } : {}),
        endTime: { __fsTimestamp: nowIso },
        updatedBy: emp.id,
        updatedAt: { __fsTimestamp: nowIso },
      })

      const auditId = `paudit_tg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
      await setDoc(`pond_audit_logs/${auditId}`, {
        id: auditId,
        productionId: payload.productionId,
        productionLabel: `${String(existing.data.productName ?? '')} — ${emp.name}`,
        changedBy: emp.id,
        changedByName: emp.name,
        changedByRole: emp.role,
        changedAt: { __fsTimestamp: nowIso },
        action: 'complete',
        previousData: { status: st, actualOutput: existing.data.actualOutput ?? 0 },
        updatedData: { status: 'completed', actualOutput, rejectQuantity },
        note: 'Pekerjaan diselesaikan melalui Telegram Bot',
      })

      return {
        ok: true,
        productionId: payload.productionId,
        productName: String(existing.data.productName ?? ''),
        customerName: String(existing.data.customerName ?? ''),
        actualOutput,
        rejectQuantity,
        completedWibLabel: formatJakartaNow(new Date(nowIso)),
      }
    },
    async reviseProduction(payload) {
      const emp = await authCheck(payload.telegramUserId)
      if (!emp) throw new Error('Akun Telegram belum diotorisasi.')
      if (emp.role !== 'owner' && emp.role !== 'operator') {
        throw new Error(`Role "${emp.role}" tidak diizinkan merevisi produksi.`)
      }
      const existing = await getDoc(`pond_productions/${payload.productionId}`)
      if (!existing) throw new Error('Pekerjaan tidak ditemukan.')
      const st = String(existing.data.status ?? '')
      if (emp.role === 'owner') {
        if (st === 'cancelled') throw new Error('Pekerjaan yang dibatalkan tidak bisa direvisi.')
      } else {
        if (String(existing.data.employeeId ?? '') !== emp.id) {
          throw new Error('Anda hanya boleh merevisi pekerjaan milik Anda sendiri.')
        }
        if (st !== 'pending' && st !== 'in_progress') {
          throw new Error(`Pekerjaan berstatus "${st}" sudah terkunci untuk operator.`)
        }
      }

      const productName = payload.productName?.trim() || String(existing.data.productName ?? '')
      const upCount = Math.max(1, Math.round(Number(payload.upCount ?? existing.data.upCount ?? 1)))
      const topLength = Number(payload.topLength ?? existing.data.topLength ?? 0)
      const topWidth = Number(payload.topWidth ?? existing.data.topWidth ?? 0)
      const bottomLength = Number(payload.bottomLength ?? existing.data.bottomLength ?? topLength)
      const bottomWidth = Number(payload.bottomWidth ?? existing.data.bottomWidth ?? topWidth)
      const sheetQuantity = Math.round(Number(payload.sheetQuantity ?? existing.data.sheetQuantity ?? 0))

      if (!productName || topLength <= 0 || topWidth <= 0 || bottomLength <= 0 || bottomWidth <= 0 || sheetQuantity <= 0) {
        throw new Error('Nilai revisi (produk/ukuran/jumlah) wajib valid dan lebih dari 0.')
      }

      const lc = calculateTotalLC(sheetQuantity, topLength, topWidth, bottomLength, bottomWidth)
      const estimatedOutput = Math.round(sheetQuantity * upCount)
      const nowIso = new Date().toISOString()

      await patchDoc(`pond_productions/${payload.productionId}`, {
        productName,
        upCount,
        topLength,
        topWidth,
        bottomLength,
        bottomWidth,
        sheetQuantity,
        lcMultiplier: lc.multiplier,
        totalLC: lc.totalLC,
        estimatedOutput,
        updatedBy: emp.id,
        updatedAt: { __fsTimestamp: nowIso },
      })

      const auditId = `paudit_tg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
      await setDoc(`pond_audit_logs/${auditId}`, {
        id: auditId,
        productionId: payload.productionId,
        productionLabel: `${productName} — ${String(existing.data.employeeName ?? emp.name)}`,
        changedBy: emp.id,
        changedByName: emp.name,
        changedByRole: emp.role,
        changedAt: { __fsTimestamp: nowIso },
        action: 'update',
        previousData: {
          productName: existing.data.productName,
          upCount: existing.data.upCount,
          topLength: existing.data.topLength,
          topWidth: existing.data.topWidth,
          bottomLength: existing.data.bottomLength,
          bottomWidth: existing.data.bottomWidth,
          sheetQuantity: existing.data.sheetQuantity,
          totalLC: existing.data.totalLC,
        },
        updatedData: {
          productName,
          upCount,
          topLength,
          topWidth,
          bottomLength,
          bottomWidth,
          sheetQuantity,
          totalLC: lc.totalLC,
        },
        note: 'Revisi data produksi melalui Telegram Bot',
      })

      return {
        ok: true,
        productionId: payload.productionId,
        productName,
        customerName: String(existing.data.customerName ?? ''),
        upCount,
        topLength,
        topWidth,
        bottomLength,
        bottomWidth,
        sheetQuantity,
        estimatedOutput,
        lcMultiplier: lc.multiplier,
        totalLC: lc.totalLC,
        updatedWibLabel: formatJakartaNow(new Date(nowIso)),
      }
    },
    async cancelProduction(payload) {
      const emp = await authCheck(payload.telegramUserId)
      if (!emp) throw new Error('Akun Telegram belum diotorisasi.')
      if (emp.role !== 'owner' && emp.role !== 'operator') {
        throw new Error(`Role "${emp.role}" tidak diizinkan membatalkan produksi.`)
      }
      const existing = await getDoc(`pond_productions/${payload.productionId}`)
      if (!existing) throw new Error('Pekerjaan tidak ditemukan.')
      const st = String(existing.data.status ?? '')
      if (st === 'cancelled') throw new Error('Pekerjaan ini sudah berstatus Dibatalkan.')
      if (emp.role !== 'owner') {
        if (String(existing.data.employeeId ?? '') !== emp.id) {
          throw new Error('Anda hanya boleh membatalkan pekerjaan milik Anda sendiri.')
        }
        if (st !== 'pending' && st !== 'in_progress') {
          throw new Error(`Pekerjaan berstatus "${st}" sudah selesai dan tidak bisa dibatalkan operator.`)
        }
      }

      const reason = String(payload.reason ?? '').trim() || 'Salah input via Telegram'
      const prevNotes = String(existing.data.notes ?? '')
      const nextNotes = prevNotes ? `${prevNotes}\n[Dibatalkan via Telegram] ${reason}` : `[Dibatalkan via Telegram] ${reason}`
      const nowIso = new Date().toISOString()

      await patchDoc(`pond_productions/${payload.productionId}`, {
        status: 'cancelled',
        cancelReason: reason,
        notes: nextNotes,
        updatedBy: emp.id,
        updatedAt: { __fsTimestamp: nowIso },
      })

      const auditId = `paudit_tg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
      await setDoc(`pond_audit_logs/${auditId}`, {
        id: auditId,
        productionId: payload.productionId,
        productionLabel: `${String(existing.data.productName ?? '')} — ${String(existing.data.employeeName ?? emp.name)}`,
        changedBy: emp.id,
        changedByName: emp.name,
        changedByRole: emp.role,
        changedAt: { __fsTimestamp: nowIso },
        action: 'cancel',
        previousData: { status: st },
        updatedData: { status: 'cancelled', cancelReason: reason },
        note: `Dibatalkan melalui Telegram Bot: ${reason}`,
      })

      return {
        ok: true,
        productionId: payload.productionId,
        productName: String(existing.data.productName ?? ''),
        customerName: String(existing.data.customerName ?? ''),
        reason,
        cancelledWibLabel: formatJakartaNow(new Date(nowIso)),
      }
    },
  }
}
