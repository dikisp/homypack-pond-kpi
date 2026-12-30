/**
 * FIREBASE CLOUD FUNCTIONS BRIDGE — TELEGRAM BOT INPUT PRODUKSI
 * Dijalankan dengan Firebase Admin SDK untuk memvalidasi akun Telegram,
 * mengotorisasi role karyawan, mencegah duplikasi, menghitung Total LC,
 * dan menyimpan produksi + audit log langsung ke Firestore.
 */
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { defineSecret } from 'firebase-functions/params'
import { onRequest } from 'firebase-functions/v2/https'

import { constantTimeEqual } from './billingCore'
import { calculateTotalLC } from './pondPricing'

const bridgeSecret = defineSecret('INTERNAL_BRIDGE_SECRET')

interface AuthorizedEmployee {
  id: string
  name: string
  role: 'owner' | 'operator' | 'viewer'
  username: string
  telegramUserId: string
}

function toWibIso(v: unknown): string {
  if (!v) return new Date().toISOString()
  if (typeof v === 'string') return v
  if (v instanceof Timestamp) return v.toDate().toISOString()
  const maybe = v as { toDate?: () => Date }
  if (typeof maybe.toDate === 'function') return maybe.toDate().toISOString()
  return new Date().toISOString()
}

function formatWibDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  })
}

async function resolveAuthorizedEmployee(
  telegramUserId: string,
): Promise<AuthorizedEmployee | null> {
  const db = getFirestore()
  const cleanId = String(telegramUserId ?? '').replace(/\D/g, '')
  if (!cleanId) return null

  const snap = await db
    .collection('employees')
    .where('telegramUserId', '==', cleanId)
    .where('telegramAuthorized', '==', true)
    .where('isActive', '==', true)
    .limit(1)
    .get()

  if (snap.empty) return null
  const doc = snap.docs[0]
  const v = doc.data()
  return {
    id: doc.id,
    name: String(v.name ?? ''),
    role: (v.role as AuthorizedEmployee['role']) ?? 'operator',
    username: String(v.username ?? ''),
    telegramUserId: cleanId,
  }
}

export const telegramApi = onRequest(
  {
    region: 'asia-southeast2',
    secrets: [bridgeSecret],
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method Not Allowed' })
      return
    }

    const secretHeader = String(req.header('X-Internal-Secret') ?? '')
    const expectedSecret = bridgeSecret.value()
    if (!expectedSecret || !constantTimeEqual(secretHeader, expectedSecret)) {
      res.status(401).json({ error: 'Unauthorized bridge request.' })
      return
    }

    const db = getFirestore()
    const body = (req.body ?? {}) as Record<string, unknown>
    const action = String(body.action ?? '').trim()
    const telegramUserId = String(body.telegramUserId ?? '').replace(/\D/g, '')

    if (!telegramUserId) {
      res.status(400).json({ error: 'telegramUserId wajib diisi.' })
      return
    }

    try {
      if (action === 'session_get') {
        const doc = await db.collection('telegram_sessions').doc(telegramUserId).get()
        res.status(200).json({ session: doc.exists ? doc.data() : null })
        return
      }

      if (action === 'session_set') {
        const state = (body.session ?? null) as Record<string, unknown> | null
        if (!state) {
          await db.collection('telegram_sessions').doc(telegramUserId).delete()
        } else {
          await db
            .collection('telegram_sessions')
            .doc(telegramUserId)
            .set({ ...state, updatedAt: FieldValue.serverTimestamp() })
        }
        res.status(200).json({ ok: true })
        return
      }

      if (action === 'link_status') {
        const snap = await db
          .collection('employees')
          .where('telegramUserId', '==', telegramUserId)
          .limit(1)
          .get()
        if (snap.empty) {
          res.status(200).json({ linked: false })
          return
        }
        const doc = snap.docs[0]
        const v = doc.data()
        res.status(200).json({
          linked: true,
          employeeId: doc.id,
          name: String(v.name ?? ''),
          role: String(v.role ?? 'operator'),
          telegramAuthorized: v.telegramAuthorized === true,
          isActive: v.isActive !== false,
        })
        return
      }

      if (action === 'search_employees') {
        const q = String(body.query ?? '').trim().toLowerCase()
        const snap = await db.collection('employees').get()
        const candidates = snap.docs
          .map((d) => {
            const v = d.data()
            return {
              id: d.id,
              name: String(v.name ?? ''),
              username: String(v.username ?? ''),
              role: String(v.role ?? 'operator'),
              isActive: v.isActive !== false,
              alreadyBound: Boolean(v.telegramUserId) && String(v.telegramUserId) !== telegramUserId,
            }
          })
          .filter((e) => e.isActive)
          .filter(
            (e) =>
              !q ||
              e.name.toLowerCase().includes(q) ||
              e.username.toLowerCase().includes(q),
          )
          .slice(0, 8)
        res.status(200).json({ employees: candidates })
        return
      }

      if (action === 'request_bind') {
        const employeeId = String(body.employeeId ?? '').trim()
        if (!employeeId) {
          res.status(400).json({ error: 'employeeId wajib diisi.' })
          return
        }

        const existingByTg = await db
          .collection('employees')
          .where('telegramUserId', '==', telegramUserId)
          .limit(1)
          .get()
        if (!existingByTg.empty && existingByTg.docs[0].id !== employeeId) {
          const prevName = String(existingByTg.docs[0].data().name ?? 'karyawan lain')
          res.status(409).json({
            ok: false,
            error: `1 Telegram ID hanya untuk 1 karyawan. ID Anda sudah terhubung ke "${prevName}".`,
          })
          return
        }

        const targetRef = db.collection('employees').doc(employeeId)
        const result = await db.runTransaction(async (tx) => {
          const targetSnap = await tx.get(targetRef)
          if (!targetSnap.exists) {
            return { ok: false, status: 404, error: 'Akun karyawan tidak ditemukan.' }
          }
          const tv = targetSnap.data() ?? {}
          if (tv.isActive === false) {
            return { ok: false, status: 403, error: 'Akun karyawan sedang nonaktif.' }
          }
          const currentBound = String(tv.telegramUserId ?? '')
          if (currentBound && currentBound !== telegramUserId) {
            return {
              ok: false,
              status: 409,
              error: `Akun "${String(tv.name ?? '')}" sudah terhubung ke Telegram ID lain (1 ID = 1 karyawan). Minta Owner melepas tautan lama di menu Akun & Hak Akses.`,
            }
          }
          const authorized = currentBound === telegramUserId && tv.telegramAuthorized === true
          tx.update(targetRef, {
            telegramUserId,
            telegramAuthorized: authorized,
            telegramClaimedAt: FieldValue.serverTimestamp(),
          })
          return {
            ok: true,
            status: 200,
            name: String(tv.name ?? ''),
            role: String(tv.role ?? 'operator'),
            telegramAuthorized: authorized,
          }
        })

        res.status(result.status).json(result)
        return
      }

      const emp = await resolveAuthorizedEmployee(telegramUserId)
      if (!emp) {
        res.status(403).json({
          authorized: false,
          error: 'Akun Telegram belum terdaftar atau belum diotorisasi di HOMYPACK ERP.',
        })
        return
      }

      if (action === 'auth_check') {
        res.status(200).json({ authorized: true, employee: emp })
        return
      }

      if (action === 'list_customers') {
        const q = String(body.query ?? '').trim().toLowerCase()
        const snap = await db.collection('customers').get()
        const customers = snap.docs
          .map((d) => {
            const v = d.data()
            const customerName = String(v.customerName ?? v.name ?? '')
            return {
              id: d.id,
              customerId: String(v.customerId ?? d.id),
              customerName,
              companyName: String(v.companyName ?? v.company ?? ''),
              type: v.type === 'internal' ? ('internal' as const) : ('external' as const),
              status: v.status === 'inactive' ? 'inactive' : 'active',
            }
          })
          .filter((c) => c.status === 'active')
          .filter(
            (c) =>
              !q ||
              c.customerName.toLowerCase().includes(q) ||
              c.companyName.toLowerCase().includes(q),
          )
          .slice(0, 12)
        res.status(200).json({ authorized: true, employee: emp, customers })
        return
      }

      if (action === 'list_history' || action === 'list_open_jobs' || action === 'list_editable_jobs') {
        const limitCount = Math.min(20, Math.max(1, Number(body.limit ?? 10)))
        const snap =
          (action === 'list_open_jobs' || action === 'list_editable_jobs') && emp.role === 'owner'
            ? await db.collection('pond_productions').get()
            : await db.collection('pond_productions').where('employeeId', '==', emp.id).get()
        const rows = snap.docs
          .filter((d) => {
            const st = String(d.data().status ?? '')
            if (action === 'list_open_jobs') return st === 'pending' || st === 'in_progress'
            if (action === 'list_editable_jobs') {
              return emp.role === 'owner' ? st !== 'cancelled' : st === 'pending' || st === 'in_progress'
            }
            return true
          })
          .map((d) => {
            const v = d.data()
            const createdIso = toWibIso(v.createdAt ?? v.startTime)
            const up = Math.max(1, Number(v.upCount ?? 1))
            const qty = Number(v.sheetQuantity ?? 0)
            return {
              id: d.id,
              productName: String(v.productName ?? ''),
              customerName: String(v.customerName ?? ''),
              topLength: Number(v.topLength ?? 0),
              topWidth: Number(v.topWidth ?? 0),
              bottomLength: Number(v.bottomLength ?? 0),
              bottomWidth: Number(v.bottomWidth ?? 0),
              upCount: up,
              sheetQuantity: qty,
              estimatedOutput: Number(v.estimatedOutput ?? qty * up),
              actualOutput: Number(v.actualOutput ?? 0),
              rejectQuantity: Number(v.rejectQuantity ?? 0),
              lcMultiplier: Number(v.lcMultiplier ?? 1),
              totalLC: Number(v.totalLC ?? qty),
              status: String(v.status ?? 'in_progress'),
              createdAt: createdIso,
              createdWibLabel: formatWibDateTime(createdIso),
            }
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, limitCount)

        res.status(200).json({ authorized: true, employee: emp, items: rows })
        return
      }

      if (action === 'complete_production') {
        if (emp.role !== 'owner' && emp.role !== 'operator') {
          res.status(403).json({ error: `Role "${emp.role}" tidak diizinkan menyelesaikan produksi.` })
          return
        }
        const productionId = String(body.productionId ?? '').trim()
        if (!productionId) {
          res.status(400).json({ error: 'productionId wajib diisi.' })
          return
        }
        const prodRef = db.collection('pond_productions').doc(productionId)
        const snap = await prodRef.get()
        if (!snap.exists) {
          res.status(404).json({ error: 'Pekerjaan tidak ditemukan.' })
          return
        }
        const cur = snap.data() ?? {}
        if (emp.role !== 'owner' && String(cur.employeeId ?? '') !== emp.id) {
          res.status(403).json({ error: 'Anda hanya boleh menyelesaikan pekerjaan milik sendiri.' })
          return
        }
        const st = String(cur.status ?? '')
        if (st !== 'pending' && st !== 'in_progress') {
          res.status(400).json({ error: `Pekerjaan sudah berstatus "${st}".` })
          return
        }
        const actualOutput = Math.max(0, Math.round(Number(body.actualOutput ?? 0)))
        const rejectQuantity = Math.max(0, Math.round(Number(body.rejectQuantity ?? 0)))
        await prodRef.update({
          status: 'completed',
          actualOutput,
          rejectQuantity,
          endTime: FieldValue.serverTimestamp(),
          updatedBy: emp.id,
          updatedAt: FieldValue.serverTimestamp(),
        })
        const auditRef = db.collection('pond_audit_logs').doc()
        await auditRef.set({
          id: auditRef.id,
          productionId,
          productionLabel: `${String(cur.productName ?? '')} — ${emp.name}`,
          changedBy: emp.id,
          changedByName: emp.name,
          changedByRole: emp.role,
          changedAt: FieldValue.serverTimestamp(),
          action: 'complete',
          previousData: { status: st, actualOutput: cur.actualOutput ?? 0 },
          updatedData: { status: 'completed', actualOutput, rejectQuantity },
          note: 'Pekerjaan diselesaikan melalui Telegram Bot',
        })
        res.status(200).json({
          ok: true,
          productionId,
          productName: String(cur.productName ?? ''),
          customerName: String(cur.customerName ?? ''),
          actualOutput,
          rejectQuantity,
          completedWibLabel: formatWibDateTime(new Date().toISOString()),
        })
        return
      }

      if (action === 'revise_production') {
        if (emp.role !== 'owner' && emp.role !== 'operator') {
          res.status(403).json({ error: `Role "${emp.role}" tidak diizinkan merevisi produksi.` })
          return
        }
        const productionId = String(body.productionId ?? '').trim()
        const prodRef = db.collection('pond_productions').doc(productionId)
        const snap = await prodRef.get()
        if (!snap.exists) {
          res.status(404).json({ error: 'Pekerjaan tidak ditemukan.' })
          return
        }
        const cur = snap.data() ?? {}
        const st = String(cur.status ?? '')
        if (emp.role === 'owner') {
          if (st === 'cancelled') {
            res.status(400).json({ error: 'Pekerjaan dibatalkan tidak bisa direvisi.' })
            return
          }
        } else {
          if (String(cur.employeeId ?? '') !== emp.id) {
            res.status(403).json({ error: 'Anda hanya boleh merevisi pekerjaan milik sendiri.' })
            return
          }
          if (st !== 'pending' && st !== 'in_progress') {
            res.status(400).json({ error: `Pekerjaan berstatus "${st}" terkunci untuk operator.` })
            return
          }
        }

        const productName = String(body.productName ?? cur.productName ?? '').trim()
        const upCount = Math.max(1, Math.round(Number(body.upCount ?? cur.upCount ?? 1)))
        const topLength = Number(body.topLength ?? cur.topLength ?? 0)
        const topWidth = Number(body.topWidth ?? cur.topWidth ?? 0)
        const bottomLength = Number(body.bottomLength ?? cur.bottomLength ?? topLength)
        const bottomWidth = Number(body.bottomWidth ?? cur.bottomWidth ?? topWidth)
        const sheetQuantity = Math.round(Number(body.sheetQuantity ?? cur.sheetQuantity ?? 0))

        if (!productName || topLength <= 0 || topWidth <= 0 || bottomLength <= 0 || bottomWidth <= 0 || sheetQuantity <= 0) {
          res.status(400).json({ error: 'Nilai revisi wajib valid dan lebih dari 0.' })
          return
        }

        const lc = calculateTotalLC(sheetQuantity, topLength, topWidth, bottomLength, bottomWidth)
        const estimatedOutput = Math.round(sheetQuantity * upCount)

        await prodRef.update({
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
          updatedAt: FieldValue.serverTimestamp(),
        })
        const auditRef = db.collection('pond_audit_logs').doc()
        await auditRef.set({
          id: auditRef.id,
          productionId,
          productionLabel: `${productName} — ${String(cur.employeeName ?? emp.name)}`,
          changedBy: emp.id,
          changedByName: emp.name,
          changedByRole: emp.role,
          changedAt: FieldValue.serverTimestamp(),
          action: 'update',
          previousData: {
            productName: cur.productName,
            upCount: cur.upCount,
            sheetQuantity: cur.sheetQuantity,
            totalLC: cur.totalLC,
          },
          updatedData: { productName, upCount, sheetQuantity, totalLC: lc.totalLC },
          note: 'Revisi data produksi melalui Telegram Bot',
        })
        res.status(200).json({
          ok: true,
          productionId,
          productName,
          customerName: String(cur.customerName ?? ''),
          upCount,
          topLength,
          topWidth,
          bottomLength,
          bottomWidth,
          sheetQuantity,
          estimatedOutput,
          lcMultiplier: lc.multiplier,
          totalLC: lc.totalLC,
          updatedWibLabel: formatWibDateTime(new Date().toISOString()),
        })
        return
      }

      if (action === 'cancel_production') {
        if (emp.role !== 'owner' && emp.role !== 'operator') {
          res.status(403).json({ error: `Role "${emp.role}" tidak diizinkan membatalkan produksi.` })
          return
        }
        const productionId = String(body.productionId ?? '').trim()
        const prodRef = db.collection('pond_productions').doc(productionId)
        const snap = await prodRef.get()
        if (!snap.exists) {
          res.status(404).json({ error: 'Pekerjaan tidak ditemukan.' })
          return
        }
        const cur = snap.data() ?? {}
        const st = String(cur.status ?? '')
        if (st === 'cancelled') {
          res.status(400).json({ error: 'Pekerjaan sudah berstatus Dibatalkan.' })
          return
        }
        if (emp.role !== 'owner') {
          if (String(cur.employeeId ?? '') !== emp.id) {
            res.status(403).json({ error: 'Anda hanya boleh membatalkan pekerjaan milik sendiri.' })
            return
          }
          if (st !== 'pending' && st !== 'in_progress') {
            res.status(400).json({ error: `Pekerjaan berstatus "${st}" terkunci untuk operator.` })
            return
          }
        }
        const reason = String(body.reason ?? '').trim() || 'Salah input via Telegram'
        const prevNotes = String(cur.notes ?? '')
        const nextNotes = prevNotes ? `${prevNotes}\n[Dibatalkan via Telegram] ${reason}` : `[Dibatalkan via Telegram] ${reason}`
        await prodRef.update({
          status: 'cancelled',
          cancelReason: reason,
          notes: nextNotes,
          updatedBy: emp.id,
          updatedAt: FieldValue.serverTimestamp(),
        })
        const auditRef = db.collection('pond_audit_logs').doc()
        await auditRef.set({
          id: auditRef.id,
          productionId,
          productionLabel: `${String(cur.productName ?? '')} — ${String(cur.employeeName ?? emp.name)}`,
          changedBy: emp.id,
          changedByName: emp.name,
          changedByRole: emp.role,
          changedAt: FieldValue.serverTimestamp(),
          action: 'cancel',
          previousData: { status: st },
          updatedData: { status: 'cancelled', cancelReason: reason },
          note: `Dibatalkan melalui Telegram Bot: ${reason}`,
        })
        res.status(200).json({
          ok: true,
          productionId,
          productName: String(cur.productName ?? ''),
          customerName: String(cur.customerName ?? ''),
          reason,
          cancelledWibLabel: formatWibDateTime(new Date().toISOString()),
        })
        return
      }

      if (action === 'create_production') {
        if (emp.role !== 'owner' && emp.role !== 'operator') {
          res.status(403).json({
            error: `Role "${emp.role}" hanya memiliki akses lihat dan tidak diizinkan input produksi.`,
          })
          return
        }

        const idempotencyKey = String(body.idempotencyKey ?? '')
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 64)
        const customerIdInput = String(body.customerId ?? '').trim()
        const customerNameInput = String(body.customerName ?? '').trim()
        const productName = String(body.productName ?? '').trim()
        const topLength = Number(body.topLength ?? 0)
        const topWidth = Number(body.topWidth ?? 0)
        const rawBotL = Number(body.bottomLength ?? 0)
        const rawBotW = Number(body.bottomWidth ?? 0)
        const bottomLength = rawBotL > 0 ? rawBotL : topLength
        const bottomWidth = rawBotW > 0 ? rawBotW : topWidth
        const sheetQuantity = Math.round(Number(body.sheetQuantity ?? 0))
        const upCount = Math.max(1, Math.round(Number(body.upCount ?? 1)))
        const notes = String(body.notes ?? '').trim()

        if (!idempotencyKey) {
          res.status(400).json({ error: 'idempotencyKey wajib diisi untuk mencegah duplikasi.' })
          return
        }
        if (!productName) {
          res.status(400).json({ error: 'Nama produk wajib diisi.' })
          return
        }
        if (!Number.isFinite(topLength) || topLength <= 0 || !Number.isFinite(topWidth) || topWidth <= 0) {
          res.status(400).json({ error: 'Ukuran atas wajib lebih dari 0.' })
          return
        }
        if (!Number.isFinite(sheetQuantity) || sheetQuantity <= 0) {
          res.status(400).json({ error: 'Jumlah produksi wajib lebih dari 0.' })
          return
        }

        // Resolusi Customer dari Master Data Firestore
        const custSnap = await db.collection('customers').get()
        const activeCustomers = custSnap.docs
          .map((d) => {
            const v = d.data()
            return {
              id: d.id,
              customerId: String(v.customerId ?? d.id),
              customerName: String(v.customerName ?? v.name ?? ''),
              type: v.type === 'internal' ? ('internal' as const) : ('external' as const),
              status: v.status === 'inactive' ? 'inactive' : 'active',
            }
          })
          .filter((c) => c.status === 'active')

        let matchedCustomer =
          (customerIdInput
            ? activeCustomers.find((c) => c.id === customerIdInput || c.customerId === customerIdInput)
            : undefined) ??
          activeCustomers.find(
            (c) => c.customerName.trim().toLowerCase() === customerNameInput.toLowerCase(),
          )

        const customerMode = String(body.customerMode ?? 'master')
        if (!matchedCustomer) {
          if (customerMode === 'internal' || customerIdInput === '__internal__') {
            matchedCustomer = activeCustomers.find((c) => c.type === 'internal') ?? {
              id: 'internal-homypack',
              customerId: 'internal-homypack',
              customerName: customerNameInput || 'Internal HOMYPACK',
              type: 'internal',
              status: 'active',
            }
          } else if (customerMode === 'manual_external' && customerNameInput) {
            const newRef = db.collection('customers').doc()
            await newRef.set({
              id: newRef.id,
              customerId: newRef.id,
              name: customerNameInput,
              customerName: customerNameInput,
              type: 'external',
              status: 'active',
              pricePer1000: null,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            })
            matchedCustomer = {
              id: newRef.id,
              customerId: newRef.id,
              customerName: customerNameInput,
              type: 'external',
              status: 'active',
            }
          } else {
            res.status(400).json({
              error: `Customer "${customerNameInput || customerIdInput}" tidak ditemukan di Master Customer.`,
            })
            return
          }
        }

        const lc = calculateTotalLC(sheetQuantity, topLength, topWidth, bottomLength, bottomWidth)
        const estimatedOutput = Math.round(sheetQuantity * upCount)
        const isCompleted = String(body.status ?? '') === 'completed'
        const actualOutput = isCompleted
          ? Math.max(0, Math.round(Number(body.actualOutput ?? estimatedOutput)))
          : 0
        const rejectQuantity = isCompleted
          ? Math.max(0, Math.round(Number(body.rejectQuantity ?? 0)))
          : 0
        const docId = `tg_${idempotencyKey}`
        const prodRef = db.collection('pond_productions').doc(docId)

        const txResult = await db.runTransaction(async (tx) => {
          const existing = await tx.get(prodRef)
          if (existing.exists) {
            return { duplicate: true, production: existing.data() }
          }

          const payload = {
            id: docId,
            employeeId: emp.id,
            employeeName: emp.name,
            productName,
            customerId: matchedCustomer.customerId,
            customerName: matchedCustomer.customerName,
            customerType: matchedCustomer.type,
            topLength,
            topWidth,
            bottomLength,
            bottomWidth,
            upCount,
            sheetQuantity,
            lcMultiplier: lc.multiplier,
            totalLC: lc.totalLC,
            estimatedOutput,
            actualOutput,
            rejectQuantity,
            startTime: FieldValue.serverTimestamp(),
            endTime: isCompleted ? FieldValue.serverTimestamp() : null,
            status: isCompleted ? 'completed' : 'in_progress',
            notes: notes || 'Input melalui Telegram Bot HOMYPACK',
            sourceChannel: 'telegram',
            telegramUserId,
            telegramIdempotencyKey: idempotencyKey,
            createdBy: emp.id,
            updatedBy: emp.id,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          }

          tx.set(prodRef, payload)

          const auditRef = db.collection('pond_audit_logs').doc()
          tx.set(auditRef, {
            id: auditRef.id,
            productionId: docId,
            productionLabel: `${productName} — ${emp.name}`,
            changedBy: emp.id,
            changedByName: emp.name,
            changedByRole: emp.role,
            changedAt: FieldValue.serverTimestamp(),
            action: isCompleted ? 'complete' : 'create',
            previousData: null,
            updatedData: payload,
            note: isCompleted
              ? 'Input langsung selesai melalui Telegram Bot'
              : 'Input produksi melalui Telegram Bot (Cloudflare Worker + Cloud Functions)',
          })

          return { duplicate: false, production: payload }
        })

        res.status(200).json({
          ok: true,
          duplicate: txResult.duplicate,
          employee: emp,
          customer: matchedCustomer,
          lc,
          productionId: docId,
          createdWibLabel: formatWibDateTime(new Date().toISOString()),
        })
        return
      }

      res.status(400).json({ error: `Action "${action}" tidak dikenal.` })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal Firebase Bridge Error'
      res.status(500).json({ error: msg })
    }
  },
)
