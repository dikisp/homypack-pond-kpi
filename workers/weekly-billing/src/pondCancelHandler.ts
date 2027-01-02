/**
 * HANDLER REVERSE REST API ERP POND — PEMBATALAN DARI HOMYPACK LAYOUTING
 * ----------------------------------------------------------------------
 * Dipanggil oleh server/frontend HOMYPACK (VITE_ERP_POND_API_URL) saat petugas
 * Layouting membatalkan grouping yang sudah diambil ERP Pond.
 *
 * Endpoint yang didukung:
 *   GET  /api/pond/health
 *   POST /api/pond/cancel-request (alias: /cancel-request, /api/cancel-request,
 *        /api/erp-pond/cancel-request, /api/pond/groups/:groupId/cancel-request)
 *   GET  /api/pond/cancel-requests (alias: /cancel-requests, /api/cancel-requests)
 *   GET  /api/pond/cancel-requests/:groupId
 */

import { constantTimeEqual } from './billingCore.ts'
import { fsTimestamp, type createFirestoreRestClient } from './firestoreRest.ts'

export type PondFsClient = ReturnType<typeof createFirestoreRestClient>

export interface ReverseCancelEnv {
  HOMYPACK_API_TOKEN?: string
  ERP_POND_API_TOKEN?: string
}

function isReverseAuthorized(request: Request, env: ReverseCancelEnv): boolean {
  const auth = (request.headers.get('Authorization') ?? '').trim()
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : ''
  const apiKey = (request.headers.get('X-API-Key') ?? '').trim()
  const incoming = bearer || apiKey
  if (!incoming) return false

  const expectedTokens = [env.ERP_POND_API_TOKEN, env.HOMYPACK_API_TOKEN]
    .map((t) => String(t ?? '').trim())
    .filter(Boolean)

  if (expectedTokens.length === 0) return false
  return expectedTokens.some((tok) => constantTimeEqual(incoming, tok))
}

function jsonResp(status: number, body: Record<string, unknown>, cors: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  })
}

export async function handleReversePondApiRequest(
  request: Request,
  url: URL,
  env: ReverseCancelEnv,
  getFs: () => Promise<PondFsClient>,
  cors: Record<string, string>,
): Promise<Response | null> {
  const path = url.pathname.replace(/\/+$/, '') || '/'

  if (request.method === 'GET' && (path === '/api/pond/health' || path === '/erp-pond/health')) {
    return jsonResp(
      200,
      { ok: true, service: 'homypack-erp-pond-api', ts: Date.now() },
      cors,
    )
  }

  const cancelPostGroupMatch = /^\/api\/pond\/groups\/([^/]+)\/cancel(?:-request)?$/.exec(path)
  const isCancelPostPath =
    request.method === 'POST' &&
    (path === '/api/pond/cancel-request' ||
      path === '/api/pond/cancel' ||
      path === '/cancel-request' ||
      path === '/cancel' ||
      path === '/api/cancel-request' ||
      path === '/api/cancel' ||
      path === '/api/erp-pond/cancel-request' ||
      path === '/api/erp-pond/cancel' ||
      Boolean(cancelPostGroupMatch))

  if (isCancelPostPath) {
    if (!isReverseAuthorized(request, env)) {
      return jsonResp(
        401,
        { ok: false, code: 'UNAUTHORIZED', error: 'API key atau Bearer token tidak valid.' },
        cors,
      )
    }

    let body: Record<string, unknown> = {}
    try {
      body = (await request.json()) as Record<string, unknown>
    } catch {
      return jsonResp(400, { ok: false, code: 'INVALID_JSON', error: 'Body JSON tidak valid.' }, cors)
    }

    const rawGroupId = cancelPostGroupMatch
      ? decodeURIComponent(cancelPostGroupMatch[1])
      : String(body.group_id ?? body.groupId ?? '').trim()
    if (!rawGroupId) {
      return jsonResp(
        400,
        { ok: false, code: 'VALIDATION_ERROR', error: 'group_id wajib diisi.' },
        cors,
      )
    }

    const version = Number(body.version ?? 1) || 1
    const pondJobRef = String(body.pond_job_ref ?? body.pondJobRef ?? '').trim()
    const reason =
      String(body.reason ?? body.cancel_reason ?? body.message ?? '').trim() ||
      'Permintaan pembatalan dari HOMYPACK Layouting'
    const requestedBy =
      String(body.requested_by ?? body.requestedBy ?? body.used_by ?? '').trim() ||
      'HOMYPACK Layouting'

    const fs = await getFs()
    const reqId = `cancel_${rawGroupId.replace(/[^a-zA-Z0-9_-]/g, '_')}_v${version}`
    const existing = await fs.getDoc(`homypack_cancel_requests/${reqId}`)
    if (existing && (existing.data.status === 'approved' || existing.data.status === 'rejected')) {
      const existingStatus = String(existing.data.status)
      return jsonResp(
        200,
        {
          ok: true,
          status: existingStatus === 'approved' ? 'cancelled_in_erp_pond' : 'rejected_by_erp_pond',
          confirmation_status: existingStatus,
          request_id: reqId,
          group_id: rawGroupId,
          version,
          decision_note: String(existing.data.decisionNote ?? ''),
          decided_by: String(existing.data.decidedByName ?? ''),
          message:
            existingStatus === 'approved'
              ? 'Pembatalan sudah dikonfirmasi & disetujui oleh ERP Pond.'
              : 'Permintaan pembatalan ditolak oleh ERP Pond.',
        },
        cors,
      )
    }

    const allProds = await fs.listCollection('pond_productions')
    const matchedProds = allProds.filter((p) => {
      if (p.data.status === 'cancelled') return false
      const gMatch = String(p.data.homypackGroupId ?? '') === rawGroupId
      const refMatch = pondJobRef && String(p.data.pondJobRef ?? '') === pondJobRef
      if (!gMatch && !refMatch) return false
      if (body.version !== undefined && Number(p.data.homypackVersion ?? 1) !== version) {
        return false
      }
      return true
    })

    const nowIso = new Date().toISOString()
    const productionIds = matchedProds.map((p) => p.id)
    const resolvedRef =
      pondJobRef || String(matchedProds[0]?.data.pondJobRef ?? '')

    await fs.setDoc(`homypack_cancel_requests/${reqId}`, {
      id: reqId,
      groupId: rawGroupId,
      version,
      pondJobRef: resolvedRef,
      productionIds,
      reason,
      requestedBy,
      requestedAt: fsTimestamp(nowIso),
      status: 'pending',
      homypackNotified: true,
    })

    for (const prod of matchedProds) {
      await fs.patchDoc(
        `pond_productions/${prod.id}`,
        {
          homypackCancelStatus: 'pending',
          homypackCancelReason: reason,
          homypackCancelRequestId: reqId,
          updatedAt: fsTimestamp(nowIso),
        },
        ['homypackCancelStatus', 'homypackCancelReason', 'homypackCancelRequestId', 'updatedAt'],
      )
    }

    const notifId = `notif_${reqId}`
    await fs.setDoc(`admin_notifications/${notifId}`, {
      id: notifId,
      type: 'homypack_cancel_request',
      customerId: rawGroupId,
      customerName: rawGroupId,
      periodKey: reqId,
      title: `Permintaan Pembatalan HOMYPACK: ${rawGroupId}`,
      message: `${requestedBy} mengajukan pembatalan ${rawGroupId} (${productionIds.length} pekerjaan terkait). Alasan: ${reason}`,
      resolved: false,
      createdAt: fsTimestamp(nowIso),
      resolvedAt: null,
    })

    return jsonResp(
      200,
      {
        ok: true,
        status: 'pending_erp_pond_confirmation',
        confirmation_status: 'pending',
        request_id: reqId,
        group_id: rawGroupId,
        version,
        pond_job_ref: resolvedRef,
        matched_jobs: productionIds.length,
        production_ids: productionIds,
        message: `Permintaan pembatalan ${rawGroupId} dicatat dan menunggu konfirmasi ERP Pond.`,
      },
      cors,
    )
  }

  const cancelGetGroupMatch = /^\/(?:api\/pond|api\/erp-pond|api)?\/?cancel-requests\/([^/]+)$/.exec(
    path,
  )
  const isCancelGetList =
    request.method === 'GET' &&
    (path === '/api/pond/cancel-requests' ||
      path === '/cancel-requests' ||
      path === '/api/cancel-requests' ||
      path === '/api/erp-pond/cancel-requests' ||
      Boolean(cancelGetGroupMatch))

  if (isCancelGetList) {
    if (!isReverseAuthorized(request, env)) {
      return jsonResp(
        401,
        { ok: false, code: 'UNAUTHORIZED', error: 'API key atau Bearer token tidak valid.' },
        cors,
      )
    }
    const fs = await getFs()
    const docs = await fs.listCollection('homypack_cancel_requests')
    const filterGroup = cancelGetGroupMatch
      ? decodeURIComponent(cancelGetGroupMatch[1])
      : (url.searchParams.get('group_id') ?? '').trim()
    const filterStatus = (url.searchParams.get('status') ?? '').trim()

    const items = docs
      .map((d) => ({
        id: d.id,
        group_id: String(d.data.groupId ?? ''),
        version: Number(d.data.version ?? 1),
        pond_job_ref: String(d.data.pondJobRef ?? ''),
        production_ids: Array.isArray(d.data.productionIds) ? d.data.productionIds : [],
        reason: String(d.data.reason ?? ''),
        requested_by: String(d.data.requestedBy ?? ''),
        requested_at: String(d.data.requestedAt ?? ''),
        status: String(d.data.status ?? 'pending'),
        decided_by: d.data.decidedByName ? String(d.data.decidedByName) : null,
        decided_at: d.data.decidedAt ? String(d.data.decidedAt) : null,
        decision_note: d.data.decisionNote ? String(d.data.decisionNote) : null,
      }))
      .filter((r) => (!filterGroup || r.group_id === filterGroup) && (!filterStatus || r.status === filterStatus))
      .sort((a, b) => b.requested_at.localeCompare(a.requested_at))

    if (cancelGetGroupMatch) {
      if (items.length === 0) {
        return jsonResp(404, { ok: false, code: 'NOT_FOUND', error: 'Permintaan pembatalan tidak ditemukan.' }, cors)
      }
      return jsonResp(200, { ok: true, request: items[0], requests: items }, cors)
    }

    return jsonResp(200, { ok: true, count: items.length, requests: items }, cors)
  }

  return null
}
