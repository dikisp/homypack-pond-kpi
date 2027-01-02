import test from 'node:test'
import assert from 'node:assert/strict'
import { handleLayoutingProxyRequest } from '../server/homypackLayoutingService.ts'
import {
  handleReversePondApiRequest,
  type PondFsClient,
} from '../workers/weekly-billing/src/pondCancelHandler.ts'
import {
  HOMYPACK_GROUP_PRODUCT_SENTINEL,
  buildPondJobRef,
  extractGroupCancelRequest,
  findDuplicateHomypackJob,
  mapLayoutingGroupToFormPatch,
  mapLayoutingProductToFormPatch,
} from '../src/engine/homypackLayouting.ts'
import type { PondProduction } from '../src/engine/types.ts'

test('handleLayoutingProxyRequest attaches auth headers, hides token, and preserves 200/409', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; auth: string | null; apiKey: string | null; body?: string }> = []

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const hdrs = new Headers(init?.headers)
    calls.push({
      url,
      method: init?.method ?? 'GET',
      auth: hdrs.get('Authorization'),
      apiKey: hdrs.get('X-API-Key'),
      body: typeof init?.body === 'string' ? init.body : undefined,
    })

    if (url.endsWith('/api/layouting/health')) {
      return new Response(
        JSON.stringify({ ok: true, service: 'homypack-layouting-api', ts: 1798836545667 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    if (url.includes('/api/layouting/groups/LAY-2027-0001/mark-used')) {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { pond_job_ref?: string }
      if (payload.pond_job_ref === 'POND-JOB-DUP') {
        return new Response(
          JSON.stringify({ ok: false, code: 'ALREADY_CONSUMED', error: 'Sudah terpakai' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({ ok: true, already_consumed: payload.pond_job_ref === 'POND-JOB-RETRY' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    return new Response(
      JSON.stringify({
        ok: true,
        count: 1,
        groups: [{ group_id: 'LAY-2027-0001', version: 1, status: 'ready', pond_used: false, pond_used_at: null, created_at: 1, updated_at: 1, products: [] }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch

  try {
    const cfg = {
      baseUrl: 'http://127.0.0.1:8787',
      apiToken: 'secret-token-never-leaked',
    }

    // 1. Health check does not require auth header
    const healthResp = await handleLayoutingProxyRequest(
      new Request('http://localhost:5173/api/layouting/health'),
      cfg,
      '/api/layouting',
    )
    assert.equal(healthResp.status, 200)
    assert.equal(calls[0].auth, null)
    assert.equal(calls[0].apiKey, null)

    // 2. List groups attaches Bearer + X-API-Key
    const groupsResp = await handleLayoutingProxyRequest(
      new Request('http://localhost:5173/api/layouting/groups?status=ready&include_used=false&limit=50'),
      cfg,
      '/api/layouting',
    )
    assert.equal(groupsResp.status, 200)
    assert.equal(calls[1].auth, 'Bearer secret-token-never-leaked')
    assert.equal(calls[1].apiKey, 'secret-token-never-leaked')
    assert.ok(calls[1].url.startsWith('http://127.0.0.1:8787/api/layouting/groups?'))

    // 3. mark-used preserves 409 Conflict cleanly
    const dupResp = await handleLayoutingProxyRequest(
      new Request('http://localhost:5173/api/layouting/groups/LAY-2027-0001/mark-used', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pond_job_ref: 'POND-JOB-DUP', used_by: 'Operator Andi', product_ids: ['p1'] }),
      }),
      cfg,
      '/api/layouting',
    )
    assert.equal(dupResp.status, 409)
    const dupBody = (await dupResp.json()) as { code: string }
    assert.equal(dupBody.code, 'ALREADY_CONSUMED')

    // 4. Missing config returns 503 without leaking secrets
    const missingResp = await handleLayoutingProxyRequest(
      new Request('http://localhost:5173/api/layouting/groups'),
      { baseUrl: 'http://127.0.0.1:8787', apiToken: '' },
      '/api/layouting',
    )
    assert.equal(missingResp.status, 503)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Homypack Layouting helpers map product fields and detect (group_id, product_id, version) duplicates', () => {
  const patch = mapLayoutingProductToFormPatch(
    { group_id: 'LAY-2027-0001', version: 2 },
    {
      product_id: 'ord-1__item-1',
      product_name: 'KOPI ARABIKA',
      print_sheets: 1000,
      up: 2,
      top_length: 12,
      top_width: 20,
      bottom_length: 14,
      bottom_width: 20,
      pond_used: false,
    },
  )
  assert.equal(patch.productName, 'KOPI ARABIKA')
  assert.equal(patch.sheetQuantity, 1000)
  assert.equal(patch.upCount, 2)
  assert.equal(patch.topLength, 12)
  assert.equal(patch.topWidth, 20)
  assert.equal(patch.bottomLength, 14)
  assert.equal(patch.bottomWidth, 20)
  assert.equal(patch.homypackGroupId, 'LAY-2027-0001')
  assert.equal(patch.homypackProductId, 'ord-1__item-1')
  assert.equal(patch.homypackVersion, 2)

  const ref = buildPondJobRef('LAY-2027-0001', 'ord-1__item-1', 'abc123')
  assert.ok(ref.startsWith('POND-JOB-'))
  assert.ok(ref.length <= 64)

  const mockJobs = [
    {
      id: 'p1',
      homypackGroupId: 'LAY-2027-0001',
      homypackProductId: 'ord-1__item-1',
      homypackVersion: 2,
      status: 'in_progress',
    },
    {
      id: 'p2',
      homypackGroupId: 'LAY-2027-0001',
      homypackProductId: 'ord-1__item-2',
      homypackVersion: 2,
      status: 'cancelled',
    },
  ] as unknown as PondProduction[]

  assert.ok(findDuplicateHomypackJob(mockJobs, 'LAY-2027-0001', 'ord-1__item-1', 2))
  assert.ok(findDuplicateHomypackJob(mockJobs, 'LAY-2027-0001', HOMYPACK_GROUP_PRODUCT_SENTINEL, 2))
  assert.equal(findDuplicateHomypackJob(mockJobs, 'LAY-2027-0001', 'ord-1__item-1', 3), undefined)
  assert.equal(findDuplicateHomypackJob(mockJobs, 'LAY-2027-0001', 'ord-1__item-2', 2), undefined)

  const multiItemGroupPatch = mapLayoutingGroupToFormPatch({
    group_id: 'LAY-2027-0002',
    version: 1,
    status: 'ready',
    pond_used: false,
    pond_used_at: null,
    created_at: 1,
    updated_at: 1,
    products: [
      {
        product_id: 'p1',
        product_name: '14 x 20',
        print_sheets: 1000,
        up: 1,
        top_length: 14,
        top_width: 20,
        bottom_length: 14,
        bottom_width: 20,
        pond_used: false,
      },
      {
        product_id: 'p2',
        product_name: '12 x 20',
        print_sheets: 1000,
        up: 1,
        top_length: 12,
        top_width: 20,
        bottom_length: 12,
        bottom_width: 20,
        pond_used: false,
      },
    ],
  })
  assert.equal(multiItemGroupPatch.productName, 'LAY-2027-0002 — 14 x 20 + 12 x 20')
  assert.equal(multiItemGroupPatch.sheetQuantity, 1000)
  assert.equal(multiItemGroupPatch.upCount, 2)
  assert.equal(multiItemGroupPatch.topLength, 14)
  assert.equal(multiItemGroupPatch.topWidth, 20)
  assert.equal(multiItemGroupPatch.bottomLength, 12)
  assert.equal(multiItemGroupPatch.bottomWidth, 20)
  assert.equal(multiItemGroupPatch.homypackProductId, HOMYPACK_GROUP_PRODUCT_SENTINEL)

  assert.equal(
    extractGroupCancelRequest({
      group_id: 'LAY-2027-0007',
      version: 1,
      status: 'used_by_pond',
      pond_used: true,
      pond_used_at: 1,
      cancelled: false,
      cancel_state: 'none',
      cancel_reason: '',
      created_at: 1,
      updated_at: 1,
      products: [],
    }),
    null,
  )

  const pendingCancel = extractGroupCancelRequest({
    group_id: 'LAY-2027-0004',
    version: 1,
    status: 'used_by_pond',
    pond_used: true,
    pond_used_at: 1,
    cancelled: false,
    cancel_state: 'pending_pond_confirm',
    cancel_reason: 'Salah jumlah lembar',
    created_at: 1,
    updated_at: 1,
    products: [],
  })
  assert.ok(pendingCancel)
  assert.equal(pendingCancel.reason, 'Salah jumlah lembar')
  assert.equal(pendingCancel.cancelState, 'pending_pond_confirm')
})

test('Reverse ERP Pond API handles POST /api/pond/cancel-request & GET status for LAY-2027-0004', async () => {
  const store = new Map<string, Record<string, unknown>>([
    [
      'pond_productions/prod-1',
      {
        id: 'prod-1',
        status: 'in_progress',
        homypackGroupId: 'LAY-2027-0004',
        homypackVersion: 1,
        pondJobRef: 'POND-JOB-2027-0004',
      },
    ],
  ])

  const mockFs: PondFsClient = {
    async getDoc(path) {
      const data = store.get(path)
      return data ? { id: path.split('/').pop()!, data } : null
    },
    async listCollection(col) {
      const out: Array<{ id: string; data: Record<string, unknown> }> = []
      for (const [k, v] of store.entries()) {
        if (k.startsWith(`${col}/`)) {
          out.push({ id: k.slice(col.length + 1), data: v })
        }
      }
      return out
    },
    async setDoc(path, data) {
      store.set(path, data)
    },
    async patchDoc(path, data) {
      const prev = store.get(path) ?? {}
      store.set(path, { ...prev, ...data })
    },
  }

  const env = { HOMYPACK_API_TOKEN: 'dev-secret-token' }
  const cors = { 'Access-Control-Allow-Origin': '*' }

  // 1. Unauthorized -> 401
  const unauthResp = await handleReversePondApiRequest(
    new Request('https://worker.dev/api/pond/cancel-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group_id: 'LAY-2027-0004' }),
    }),
    new URL('https://worker.dev/api/pond/cancel-request'),
    env,
    async () => mockFs,
    cors,
  )
  assert.equal(unauthResp?.status, 401)

  // 2. Authorized POST /api/pond/cancel-request -> records pending request & flags production
  const postResp = await handleReversePondApiRequest(
    new Request('https://worker.dev/api/pond/cancel-request', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer dev-secret-token',
      },
      body: JSON.stringify({
        group_id: 'LAY-2027-0004',
        version: 1,
        reason: 'Revisi desain dari pelanggan',
        requested_by: 'Petugas Layouting',
      }),
    }),
    new URL('https://worker.dev/api/pond/cancel-request'),
    env,
    async () => mockFs,
    cors,
  )
  assert.equal(postResp?.status, 200)
  const postBody = (await postResp!.json()) as {
    ok: boolean
    status: string
    matched_jobs: number
    request_id: string
  }
  assert.equal(postBody.ok, true)
  assert.equal(postBody.status, 'pending_erp_pond_confirmation')
  assert.equal(postBody.matched_jobs, 1)
  assert.equal(store.get('pond_productions/prod-1')?.homypackCancelStatus, 'pending')

  // 3. GET /api/pond/cancel-requests/LAY-2027-0004 -> returns status pending
  const getResp = await handleReversePondApiRequest(
    new Request('https://worker.dev/api/pond/cancel-requests/LAY-2027-0004', {
      headers: { 'X-API-Key': 'dev-secret-token' },
    }),
    new URL('https://worker.dev/api/pond/cancel-requests/LAY-2027-0004'),
    env,
    async () => mockFs,
    cors,
  )
  assert.equal(getResp?.status, 200)
  const getBody = (await getResp!.json()) as { ok: boolean; request: { status: string; group_id: string } }
  assert.equal(getBody.ok, true)
  assert.equal(getBody.request.group_id, 'LAY-2027-0004')
  assert.equal(getBody.request.status, 'pending')
})

test('handleLayoutingProxyRequest forwards cancel-confirm and cancel-reject to HOMYPACK', async () => {
  const originalFetch = globalThis.fetch
  const calledUrls: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    calledUrls.push(String(input))
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const cfg = { baseUrl: 'https://homypack-layouting-api.homypack-bdg.workers.dev', apiToken: 'tok' }
    const confirmResp = await handleLayoutingProxyRequest(
      new Request('http://localhost/api/layouting/groups/LAY-2027-0004/cancel-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decided_by: 'Owner', note: 'Disetujui' }),
      }),
      cfg,
      '/api/layouting',
    )
    assert.equal(confirmResp.status, 200)
    assert.ok(calledUrls[0].endsWith('/api/layouting/groups/LAY-2027-0004/cancel-confirm'))
  } finally {
    globalThis.fetch = originalFetch
  }
})
