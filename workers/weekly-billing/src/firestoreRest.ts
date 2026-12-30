/**
 * FIRESTORE REST API + GOOGLE OAUTH2 JWT CLIENT (WebCrypto / Cloudflare Workers)
 * Tidak membutuhkan paket firebase-admin dan berjalan gratis pada Cloudflare Workers.
 */

export interface FirestoreTimestampMarker {
  __fsTimestamp: string
}

export function fsTimestamp(iso: string = new Date().toISOString()): FirestoreTimestampMarker {
  return { __fsTimestamp: iso }
}

function isTsMarker(v: unknown): v is FirestoreTimestampMarker {
  return (
    typeof v === 'object' &&
    v !== null &&
    '__fsTimestamp' in v &&
    typeof (v as FirestoreTimestampMarker).__fsTimestamp === 'string'
  )
}

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } }

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null }
  }
  if (isTsMarker(val)) {
    return { timestampValue: val.__fsTimestamp }
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val }
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null }
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val }
  }
  if (typeof val === 'string') {
    return { stringValue: val }
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } }
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {}
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v)
      }
    }
    return { mapValue: { fields } }
  }
  return { stringValue: String(val) }
}

export function fromFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return null
  if ('nullValue' in val) return null
  if ('booleanValue' in val) return Boolean(val.booleanValue)
  if ('integerValue' in val) return Number(val.integerValue)
  if ('doubleValue' in val) return Number(val.doubleValue)
  if ('timestampValue' in val) return String(val.timestampValue)
  if ('stringValue' in val) return String(val.stringValue)
  if ('arrayValue' in val) {
    const list = val.arrayValue?.values ?? []
    return list.map((item) => fromFirestoreValue(item))
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {}
    const fields = val.mapValue?.fields ?? {}
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v)
    }
    return out
  }
  return null
}

export function toFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v)
    }
  }
  return fields
}

export function fromFirestoreFields(
  fields?: Record<string, FirestoreValue>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!fields) return out
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v)
  }
  return out
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlEncodeText(text: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(text))
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  let rawPem = String(pem ?? '').trim()
  if (!rawPem) {
    throw new Error('FIREBASE_PRIVATE_KEY kosong.')
  }
  if (rawPem.startsWith('{') && rawPem.includes('private_key')) {
    try {
      const parsed = JSON.parse(rawPem) as { private_key?: string }
      if (typeof parsed.private_key === 'string') {
        rawPem = parsed.private_key
      }
    } catch {
      // Lanjutkan ekstraksi regex di bawah
    }
  }

  const normalized = rawPem.replace(/\\n/g, '\n')
  const match = /-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/.exec(normalized)
  if (!match) {
    const hasRsaHeader = normalized.includes('-----BEGIN RSA PRIVATE KEY-----')
    throw new Error(
      hasRsaHeader
        ? 'FIREBASE_PRIVATE_KEY menggunakan format RSA PKCS#1; harus PKCS#8 (-----BEGIN PRIVATE KEY-----).'
        : `FIREBASE_PRIVATE_KEY tidak memuat header -----BEGIN PRIVATE KEY----- (panjang input: ${rawPem.length} karakter).`,
    )
  }

  const b64 = match[1].replace(/[^A-Za-z0-9+/=]/g, '')
  const raw = atob(b64)
  const buf = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) {
    buf[i] = raw.charCodeAt(i)
  }
  return buf.buffer
}

export async function createServiceAccountJwt(params: {
  clientEmail: string
  privateKeyPem: string
  scopes?: string[]
  nowEpochSec?: number
}): Promise<string> {
  const now = params.nowEpochSec ?? Math.floor(Date.now() / 1000)
  const header = base64UrlEncodeText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const scopes = (
    params.scopes ?? [
      'https://www.googleapis.com/auth/datastore',
      'https://www.googleapis.com/auth/identitytoolkit',
    ]
  ).join(' ')
  const claim = base64UrlEncodeText(
    JSON.stringify({
      iss: params.clientEmail,
      scope: scopes,
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  )
  const signingInput = `${header}.${claim}`

  const keyBuffer = pemToArrayBuffer(params.privateKeyPem)
  const keyBytes = new Uint8Array(keyBuffer)
  let key: CryptoKey
  try {
    key = await globalThis.crypto.subtle.importKey(
      'pkcs8',
      keyBuffer,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    )
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new Error(
      `${detail} (derBytes=${keyBytes.length}, asn1Seq=${keyBytes[0] === 0x30}). Pastikan FIREBASE_PRIVATE_KEY berisi seluruh private_key utuh dari JSON Firebase (sekitar 1.200+ byte DER) dan tidak terpotong.`,
    )
  }
  const sig = await globalThis.crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput),
  )
  return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sig))}`
}

let cachedToken: { token: string; expiresAtMs: number; key: string } | null = null

export async function getGoogleAccessToken(
  clientEmail: string,
  privateKeyPem: string,
): Promise<string> {
  if (!clientEmail || !privateKeyPem) {
    throw new Error('FIREBASE_CLIENT_EMAIL atau FIREBASE_PRIVATE_KEY belum dikonfigurasi.')
  }
  const cacheKey = `${clientEmail}:${privateKeyPem.slice(-24)}`
  if (cachedToken && cachedToken.key === cacheKey && Date.now() < cachedToken.expiresAtMs - 60_000) {
    return cachedToken.token
  }

  const jwt = await createServiceAccountJwt({ clientEmail, privateKeyPem })
  const body = new URLSearchParams()
  body.set('grant_type', 'urn:ietf:params:oauth:grant-type:jwt-bearer')
  body.set('assertion', jwt)

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  const json = (await resp.json()) as {
    access_token?: string
    expires_in?: number
    error_description?: string
  }
  if (!resp.ok || !json.access_token) {
    throw new Error(json.error_description || `Gagal memperoleh OAuth2 token (HTTP ${resp.status}).`)
  }

  cachedToken = {
    key: cacheKey,
    token: json.access_token,
    expiresAtMs: Date.now() + Number(json.expires_in ?? 3600) * 1000,
  }
  return cachedToken.token
}

export async function verifyFirebaseIdToken(
  projectId: string,
  accessToken: string,
  idToken: string,
): Promise<{ uid: string; email: string }> {
  const resp = await fetch(
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:lookup`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ idToken }),
    },
  )
  const json = (await resp.json()) as {
    users?: Array<{ localId?: string; email?: string; disabled?: boolean }>
    error?: { message?: string }
  }
  if (!resp.ok || !json.users || json.users.length === 0) {
    throw new Error(json.error?.message || 'Token autentikasi Firebase tidak valid.')
  }
  const u = json.users[0]
  if (u.disabled || !u.localId) {
    throw new Error('Akun pengguna dinonaktifkan atau tidak valid.')
  }
  return { uid: u.localId, email: String(u.email ?? '') }
}

interface RawFirestoreDoc {
  name: string
  fields?: Record<string, FirestoreValue>
}

function docIdFromName(name: string): string {
  const idx = name.lastIndexOf('/')
  return idx >= 0 ? name.slice(idx + 1) : name
}

export function createFirestoreRestClient(projectId: string, accessToken: string) {
  const baseRoot = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  }

  return {
    async getDoc(path: string): Promise<{ id: string; data: Record<string, unknown> } | null> {
      const resp = await fetch(`${baseRoot}/${path}`, { headers })
      if (resp.status === 404) return null
      if (!resp.ok) {
        throw new Error(`Firestore getDoc(${path}) HTTP ${resp.status}: ${await resp.text()}`)
      }
      const raw = (await resp.json()) as RawFirestoreDoc
      return { id: docIdFromName(raw.name), data: fromFirestoreFields(raw.fields) }
    },

    async listCollection(
      collectionId: string,
    ): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
      const results: Array<{ id: string; data: Record<string, unknown> }> = []
      let pageToken = ''
      do {
        const qs = new URLSearchParams({ pageSize: '1000' })
        if (pageToken) qs.set('pageToken', pageToken)
        const resp = await fetch(`${baseRoot}/${collectionId}?${qs.toString()}`, { headers })
        if (!resp.ok) {
          throw new Error(
            `Firestore listCollection(${collectionId}) HTTP ${resp.status}: ${await resp.text()}`,
          )
        }
        const json = (await resp.json()) as {
          documents?: RawFirestoreDoc[]
          nextPageToken?: string
        }
        for (const d of json.documents ?? []) {
          results.push({ id: docIdFromName(d.name), data: fromFirestoreFields(d.fields) })
        }
        pageToken = json.nextPageToken ?? ''
      } while (pageToken)
      return results
    },

    async setDoc(path: string, data: Record<string, unknown>): Promise<void> {
      const resp = await fetch(`${baseRoot}/${path}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ fields: toFirestoreFields(data) }),
      })
      if (!resp.ok) {
        throw new Error(`Firestore setDoc(${path}) HTTP ${resp.status}: ${await resp.text()}`)
      }
    },

    async patchDoc(
      path: string,
      data: Record<string, unknown>,
      maskFields?: string[],
    ): Promise<void> {
      const keys = maskFields ?? Object.keys(data).filter((k) => data[k] !== undefined)
      const qs = new URLSearchParams()
      for (const k of keys) {
        qs.append('updateMask.fieldPaths', k)
      }
      const resp = await fetch(`${baseRoot}/${path}?${qs.toString()}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ fields: toFirestoreFields(data) }),
      })
      if (!resp.ok) {
        throw new Error(`Firestore patchDoc(${path}) HTTP ${resp.status}: ${await resp.text()}`)
      }
    },
  }
}
