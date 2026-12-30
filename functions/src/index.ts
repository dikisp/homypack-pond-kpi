import { initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { logger } from 'firebase-functions'
import { defineSecret } from 'firebase-functions/params'
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https'
import { onSchedule } from 'firebase-functions/v2/scheduler'

import {
  buildInvoiceNumber,
  buildPeriodKey,
  buildPublicInvoiceUrl,
  computeOverallWhatsappStatus,
  constantTimeEqual,
  fmtCount,
  formatWhatsappInvoiceMessage,
  formatWhatsappLinkMessage,
  generatePublicInvoiceToken,
  getJakartaWeekPeriod,
  normalizeDeliveryComponents,
  normalizePhoneForFonnte,
  parsePeriodBoundsWib,
  STATUS_LABEL,
  type CustomerRecord,
  type InvoiceDeliveryComponent,
  type ProductionRecord,
  type ProductionStatus,
  type WeeklyInvoiceItem,
  type WeeklyInvoiceRecord,
} from './billingCore'
import {
  calculatePondJobCost,
  isValidPricePer1000,
  sumRoundedJobSubtotals,
} from './pondPricing'
import { sendFileViaFonnte, sendViaFonnte } from './fonnte'
import { buildInvoicePdfBytes } from './pdfGenerator'

export { telegramApi } from './telegramBridge'

initializeApp()
const db = getFirestore()
const fonnteTokenSecret = defineSecret('FONNTE_TOKEN')

function tsToIso(v: unknown): string {
  if (!v) return new Date().toISOString()
  if (typeof v === 'string') return v
  if (v instanceof Timestamp) return v.toDate().toISOString()
  const maybe = v as { toDate?: () => Date }
  if (typeof maybe.toDate === 'function') return maybe.toDate().toISOString()
  return new Date().toISOString()
}

async function assertOwner(uid: string | undefined) {
  if (!uid) throw new HttpsError('unauthenticated', 'Autentikasi diperlukan.')
  const snap = await db.collection('employees').doc(uid).get()
  const data = snap.data()
  if (!snap.exists || !data || data.isActive === false || data.role !== 'owner') {
    throw new HttpsError('permission-denied', 'Hanya Owner/Admin yang diizinkan.')
  }
  return {
    uid,
    name: String(data.name ?? 'Owner'),
    role: 'owner' as const,
  }
}

async function runWeeklyBillingGeneration(params: {
  periodStart: string
  periodEnd: string
  actorId: string
  actorName: string
  actorRole: 'owner' | 'system'
  regenerateNeedsReview?: boolean
  onlyCustomerId?: string
}) {
  const { startMs, endMs } = parsePeriodBoundsWib(params.periodStart, params.periodEnd)

  const [custSnap, prodSnap] = await Promise.all([
    db.collection('customers').where('type', '==', 'external').get(),
    db.collection('pond_productions').where('customerType', '==', 'external').get(),
  ])

  const customers: CustomerRecord[] = custSnap.docs
    .map((d) => {
      const v = d.data()
      const cName = String(v.customerName ?? v.name ?? '')
      const rawPrice = v.pricePer1000
      const pricePer1000 =
        typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null
      return {
        id: d.id,
        customerId: String(v.customerId ?? d.id),
        customerName: cName,
        companyName: String(v.companyName ?? v.company ?? ''),
        type: 'external' as const,
        phone: String(v.phone ?? ''),
        status: v.status === 'inactive' ? ('inactive' as const) : ('active' as const),
        pricePer1000,
        effectiveDate: v.effectiveDate ? String(v.effectiveDate) : null,
      }
    })
    .filter((c) => c.status !== 'inactive' && (!params.onlyCustomerId || c.id === params.onlyCustomerId))

  const customerById = new Map(customers.map((c) => [c.id, c]))
  const customerByName = new Map(customers.map((c) => [c.customerName.trim().toLowerCase(), c]))

  const jobsByCustomer = new Map<string, ProductionRecord[]>()
  for (const d of prodSnap.docs) {
    const v = d.data()
    const startIso = tsToIso(v.startTime)
    const t = new Date(startIso).getTime()
    if (!Number.isFinite(t) || t < startMs || t > endMs) continue

    const custId = String(v.customerId ?? '')
    const custName = String(v.customerName ?? '').trim().toLowerCase()
    const resolved = (custId ? customerById.get(custId) : undefined) ?? customerByName.get(custName)
    if (!resolved) continue

    const targetPeriodKey = buildPeriodKey(resolved.id, params.periodStart, params.periodEnd)
    const billedPeriodKey = v.billedPeriodKey ? String(v.billedPeriodKey) : null
    if (billedPeriodKey && billedPeriodKey !== targetPeriodKey) continue

    const job: ProductionRecord = {
      id: d.id,
      productName: String(v.productName ?? ''),
      customerId: resolved.id,
      customerName: resolved.customerName,
      customerType: 'external',
      topLength: Number(v.topLength ?? 0),
      topWidth: Number(v.topWidth ?? 0),
      bottomLength: Number(v.bottomLength ?? 0),
      bottomWidth: Number(v.bottomWidth ?? 0),
      upCount: Number(v.upCount ?? 0),
      sheetQuantity: Number(v.sheetQuantity ?? 0),
      startTime: startIso,
      status: (v.status as ProductionStatus) ?? 'in_progress',
      billedPeriodKey,
    }
    const list = jobsByCustomer.get(resolved.id) ?? []
    list.push(job)
    jobsByCustomer.set(resolved.id, list)
  }

  const createdOrUpdatedIds: string[] = []
  const skippedIds: string[] = []

  for (const [customerId, jobs] of jobsByCustomer.entries()) {
    if (!jobs.length) continue
    const customer = customerById.get(customerId)
    if (!customer) continue

    const periodKey = buildPeriodKey(customerId, params.periodStart, params.periodEnd)
    const invRef = db.collection('weekly_invoices').doc(periodKey)

    await db.runTransaction(async (tx) => {
      const existingSnap = await tx.get(invRef)
      const existing = existingSnap.exists ? (existingSnap.data() as WeeklyInvoiceRecord) : null

      if (existing && (!existing.needsReview || !params.regenerateNeedsReview)) {
        skippedIds.push(periodKey)
        return
      }

      const sortedJobs = [...jobs].sort((a, b) => a.startTime.localeCompare(b.startTime))
      const validPrice = isValidPricePer1000(customer.pricePer1000)
      const pricePer1000Snapshot = validPrice ? Number(customer.pricePer1000) : null

      const items: WeeklyInvoiceItem[] = sortedJobs.map((job) => {
        const totalOutput = Math.max(0, Math.round(job.sheetQuantity * job.upCount))
        const calc = calculatePondJobCost({
          topLength: job.topLength,
          topWidth: job.topWidth,
          bottomLength: job.bottomLength,
          bottomWidth: job.bottomWidth,
          quantity: job.sheetQuantity,
          pricePer1000: pricePer1000Snapshot,
        })
        return {
          productionId: job.id,
          productName: job.productName,
          startTime: job.startTime,
          status: job.status,
          statusLabel: STATUS_LABEL[job.status] ?? job.status,
          topLength: job.topLength,
          topWidth: job.topWidth,
          bottomLength: job.bottomLength,
          bottomWidth: job.bottomWidth,
          sheetQuantity: job.sheetQuantity,
          upCount: job.upCount,
          totalOutput,
          pondMultiplier: calc.multiplier,
          totalPondCount: calc.totalPondCount,
          billingQuantity: calc.billingQuantity,
          pricePer1000Snapshot,
          subtotal: calc.totalPrice,
        }
      })

      const totalJobs = items.length
      const totalQuantity = items.reduce((s, it) => s + it.sheetQuantity, 0)
      const totalOutput = items.reduce((s, it) => s + it.totalOutput, 0)
      const totalPondCount = items.reduce((s, it) => s + it.totalPondCount, 0)
      const totalBillingQuantity = items.reduce((s, it) => s + it.billingQuantity, 0)
      const completedJobs = items.filter((it) => it.status === 'completed').length
      const processingJobs = items.filter((it) => it.status === 'in_progress').length
      const pendingJobs = items.filter((it) => it.status === 'pending').length
      const cancelledJobs = items.filter((it) => it.status === 'cancelled').length
      const totalInvoice = sumRoundedJobSubtotals(items)
      const allItemsValid = validPrice && totalInvoice !== null
      const invoiceNumber =
        existing?.invoiceNumber ??
        buildInvoiceNumber(customerId, params.periodStart, {
          customerName: customer.customerName,
          customerPhone: customer.phone,
        })
      const needsReview = !allItemsValid
      const reviewReason = !validPrice
        ? `Harga jasa pond per 1.000 lembar untuk "${customer.customerName}" belum ditetapkan.`
        : needsReview
          ? `Ada pekerjaan "${customer.customerName}" dengan ukuran/jumlah tidak valid.`
          : null

      const whatsappMessage = formatWhatsappInvoiceMessage({
        customerName: customer.customerName,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        items,
        totalJobs,
        totalQuantity,
        totalOutput,
        completedJobs,
        processingJobs,
        pendingJobs,
        hasValidPrice: allItemsValid,
        totalInvoice,
        invoiceNumber,
      })

      const nowIso = new Date().toISOString()
      const invoiceDoc: WeeklyInvoiceRecord = {
        id: periodKey,
        periodKey,
        invoiceNumber,
        customerId,
        customerName: customer.customerName,
        companyName: customer.companyName ?? '',
        customerPhone: customer.phone ?? '',
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        timezone: 'Asia/Jakarta',
        items,
        totalJobs,
        totalQuantity,
        totalOutput,
        totalPondCount,
        totalBillingQuantity,
        completedJobs,
        processingJobs,
        pendingJobs,
        cancelledJobs,
        hasValidPrice: allItemsValid,
        needsReview,
        reviewReason,
        pricePer1000Snapshot,
        totalInvoice,
        paymentStatus: existing?.paymentStatus ?? 'unpaid',
        whatsappStatus: existing?.whatsappStatus ?? 'waiting',
        whatsappMessage,
        publicAccessToken: existing?.publicAccessToken || generatePublicInvoiceToken(),
        deliveryComponents: normalizeDeliveryComponents(existing?.deliveryComponents),
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
        createdBy: existing?.createdBy ?? params.actorId,
        updatedBy: params.actorId,
      }

      tx.set(invRef, {
        ...invoiceDoc,
        updatedAt: FieldValue.serverTimestamp(),
        ...(existing ? {} : { createdAt: FieldValue.serverTimestamp() }),
      })

      if (allItemsValid) {
        for (const job of sortedJobs) {
          tx.update(db.collection('pond_productions').doc(job.id), {
            billedInvoiceId: periodKey,
            billedPeriodKey: periodKey,
            billedAt: FieldValue.serverTimestamp(),
          })
        }
        tx.set(
          db.collection('admin_notifications').doc(`notif_${periodKey}`),
          { resolved: true, resolvedAt: FieldValue.serverTimestamp() },
          { merge: true },
        )
      } else {
        tx.set(db.collection('admin_notifications').doc(`notif_${periodKey}`), {
          id: `notif_${periodKey}`,
          type: 'missing_price',
          customerId,
          customerName: customer.customerName,
          periodKey,
          title: `Harga belum lengkap: ${customer.customerName}`,
          message: `${totalJobs} pekerjaan (${fmtCount(totalPondCount)} hitungan pond) membutuhkan pemeriksaan harga.`,
          resolved: false,
          createdAt: FieldValue.serverTimestamp(),
        })
      }

      const auditRef = db.collection('billing_audit_logs').doc()
      tx.set(auditRef, {
        id: auditRef.id,
        invoiceId: periodKey,
        periodKey,
        customerId,
        customerName: customer.customerName,
        action: existing ? 'regenerate' : 'create',
        changedBy: params.actorId,
        changedByName: params.actorName,
        changedByRole: params.actorRole,
        changedAt: FieldValue.serverTimestamp(),
        previousData: existing
          ? {
              totalInvoice: existing.totalInvoice,
              needsReview: existing.needsReview,
              pricePer1000Snapshot: existing.pricePer1000Snapshot,
            }
          : null,
        updatedData: {
          totalInvoice,
          needsReview,
          pricePer1000Snapshot,
          totalJobs,
          totalPondCount,
          totalBillingQuantity,
        },
        note: existing
          ? 'Invoice dibuat ulang'
          : validPrice
            ? 'Invoice mingguan dibuat'
            : 'Invoice butuh pemeriksaan harga',
      })

      createdOrUpdatedIds.push(periodKey)
    })
  }

  return { createdOrUpdatedIds, skippedIds }
}

async function deliverInvoiceViaFonnte(params: {
  invoiceId: string
  token: string
  appPublicUrl?: string
  actorId: string
  actorName: string
  actorRole: 'owner' | 'system'
  isRetry: boolean
  component?: InvoiceDeliveryComponent | 'all'
  forceResendAll?: boolean
}) {
  const invRef = db.collection('weekly_invoices').doc(params.invoiceId)
  const invSnap = await invRef.get()
  if (!invSnap.exists) {
    throw new HttpsError('not-found', 'Invoice tidak ditemukan.')
  }
  const inv = invSnap.data() as WeeklyInvoiceRecord
  if (inv.deletedAt) {
    throw new HttpsError('failed-precondition', 'Invoice berada di arsip terhapus.')
  }
  if (inv.needsReview || !inv.hasValidPrice) {
    throw new HttpsError(
      'failed-precondition',
      'Invoice membutuhkan pemeriksaan harga dan tidak dapat dikirim.',
    )
  }

  const publicAccessToken = inv.publicAccessToken || generatePublicInvoiceToken()
  const components = normalizeDeliveryComponents(inv.deliveryComponents)
  const requestedList: InvoiceDeliveryComponent[] =
    params.component && params.component !== 'all'
      ? [params.component]
      : (['text', 'pdf', 'link'] as InvoiceDeliveryComponent[]).filter(
          (c) => params.forceResendAll || components[c].status !== 'sent',
        )

  if (requestedList.length === 0 && inv.whatsappStatus === 'sent' && !params.forceResendAll) {
    return {
      ok: true,
      status: 'sent' as const,
      deliveryComponents: components,
      response: 'Ketiga komponen sudah terkirim sebelumnya (duplikasi dicegah).',
    }
  }

  const phone = normalizePhoneForFonnte(inv.customerPhone)
  const appBase = params.appPublicUrl || 'https://affiliate-kpi-7fc41.web.app'
  const publicUrl = buildPublicInvoiceUrl(appBase, inv.id, publicAccessToken)
  const pdfBytes = requestedList.includes('pdf') ? buildInvoicePdfBytes(inv) : null
  const responses: string[] = []

  const stepLogs: Array<{
    component: InvoiceDeliveryComponent
    message: string
    status: 'sent' | 'failed'
    apiResponse: string
  }> = []

  for (const comp of requestedList) {
    const stepNowIso = new Date().toISOString()
    let messageBody = ''
    let sendRes

    if (comp === 'text') {
      messageBody = inv.whatsappMessage
      sendRes = await sendViaFonnte(params.token, phone, messageBody)
    } else if (comp === 'pdf') {
      const filename = `${inv.invoiceNumber.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`
      messageBody = `[PDF Invoice] ${filename} — ${inv.customerName}`
      sendRes = await sendFileViaFonnte(
        params.token,
        phone,
        `Terlampir file PDF Invoice ${inv.invoiceNumber} (${inv.customerName}) dari HOMYPACK.`,
        pdfBytes!,
        filename,
      )
    } else {
      messageBody = formatWhatsappLinkMessage({
        customerName: inv.customerName,
        invoiceNumber: inv.invoiceNumber,
        periodStart: inv.periodStart,
        periodEnd: inv.periodEnd,
        url: publicUrl,
      })
      sendRes = await sendViaFonnte(params.token, phone, messageBody)
    }

    const compStatus = sendRes.ok ? ('sent' as const) : ('failed' as const)
    components[comp] = {
      status: compStatus,
      sentAt: sendRes.ok ? stepNowIso : components[comp].sentAt ?? null,
      error: sendRes.ok ? null : sendRes.errorMessage ?? 'Gagal mengirim lewat Fonnte',
      apiResponse: sendRes.rawResponse,
    }
    responses.push(`${comp.toUpperCase()}: ${sendRes.ok ? 'sent' : sendRes.errorMessage ?? 'failed'}`)
    stepLogs.push({
      component: comp,
      message: messageBody,
      status: compStatus,
      apiResponse: sendRes.rawResponse,
    })
  }

  const nextStatus = computeOverallWhatsappStatus(components)
  const allOk = nextStatus === 'sent' && requestedList.every((c) => components[c].status === 'sent')
  const combinedResponse = responses.join(' | ')

  await db.runTransaction(async (tx) => {
    for (const s of stepLogs) {
      const logRef = db.collection('whatsapp_logs').doc()
      tx.set(logRef, {
        id: logRef.id,
        invoiceId: inv.id,
        periodKey: inv.periodKey,
        invoiceNumber: inv.invoiceNumber,
        customerId: inv.customerId,
        customerName: inv.customerName,
        phone,
        message: s.message,
        component: s.component,
        provider: 'fonnte',
        status: s.status,
        apiResponse: s.apiResponse,
        isSimulation: false,
        triggeredBy: params.actorId,
        createdAt: FieldValue.serverTimestamp(),
      })
    }

    // Pengiriman WhatsApp tidak otomatis mengubah paymentStatus
    tx.update(invRef, {
      publicAccessToken,
      deliveryComponents: components,
      whatsappStatus: nextStatus,
      lastApiResponse: combinedResponse,
      ...(allOk ? { whatsappSentAt: FieldValue.serverTimestamp() } : {}),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: params.actorId,
    })

    const auditRef = db.collection('billing_audit_logs').doc()
    tx.set(auditRef, {
      id: auditRef.id,
      invoiceId: inv.id,
      periodKey: inv.periodKey,
      customerId: inv.customerId,
      customerName: inv.customerName,
      action: params.isRetry ? 'whatsapp_retry' : 'whatsapp_send',
      changedBy: params.actorId,
      changedByName: params.actorName,
      changedByRole: params.actorRole,
      changedAt: FieldValue.serverTimestamp(),
      previousData: { whatsappStatus: inv.whatsappStatus },
      updatedData: { whatsappStatus: nextStatus, deliveryComponents: components },
      note: `Pengiriman WhatsApp (${requestedList.join(', ')}): ${combinedResponse}`,
    })
  })

  return {
    ok: allOk,
    status: nextStatus,
    deliveryComponents: components,
    publicUrl,
    response: combinedResponse,
  }
}

/**
 * Cloud Scheduler: Setiap Sabtu pukul 21:00 WIB (Asia/Jakarta).
 * Hanya berjalan jika billing_settings/global memiliki enabled=true & autoSendEnabled=true.
 */
export const weeklyPondBillingScheduler = onSchedule(
  {
    schedule: '0 21 * * 6',
    timeZone: 'Asia/Jakarta',
    region: 'asia-southeast2',
    secrets: [fonnteTokenSecret],
  },
  async () => {
    const settingsSnap = await db.collection('billing_settings').doc('global').get()
    const settings = settingsSnap.data()
    if (!settings || settings.enabled !== true || settings.autoSendEnabled !== true) {
      logger.info('weeklyPondBillingScheduler dilewati karena enabled/autoSendEnabled belum aktif.')
      return
    }

    const { periodStart, periodEnd } = getJakartaWeekPeriod()
    const gen = await runWeeklyBillingGeneration({
      periodStart,
      periodEnd,
      actorId: 'scheduler',
      actorName: 'Firebase Cloud Scheduler',
      actorRole: 'system',
    })

    const invSnap = await db
      .collection('weekly_invoices')
      .where('periodStart', '==', periodStart)
      .where('periodEnd', '==', periodEnd)
      .get()

    const token = fonnteTokenSecret.value()
    for (const d of invSnap.docs) {
      const inv = d.data() as WeeklyInvoiceRecord
      if (inv.needsReview || !inv.hasValidPrice) continue
      if (inv.whatsappStatus === 'sent') continue
      await deliverInvoiceViaFonnte({
        invoiceId: d.id,
        token,
        actorId: 'scheduler',
        actorName: 'Firebase Cloud Scheduler',
        actorRole: 'system',
        isRetry: inv.whatsappStatus === 'failed',
      })
    }

    logger.info('weeklyPondBillingScheduler selesai', {
      periodStart,
      periodEnd,
      createdOrUpdated: gen.createdOrUpdatedIds.length,
      skippedDuplicates: gen.skippedIds.length,
    })
  },
)

/**
 * HTTPS Callable (khusus Owner/Admin) untuk generate manual atau kirim/retry Fonnte dari dashboard.
 */
export const runWeeklyBillingManual = onCall(
  {
    region: 'asia-southeast2',
    secrets: [fonnteTokenSecret],
  },
  async (request) => {
    const owner = await assertOwner(request.auth?.uid)
    const data = (request.data ?? {}) as {
      action?: 'generate' | 'send_single'
      periodStart?: string
      periodEnd?: string
      regenerateNeedsReview?: boolean
      onlyCustomerId?: string
      invoiceId?: string
      isRetry?: boolean
      component?: InvoiceDeliveryComponent | 'all'
      forceResendAll?: boolean
    }

    if (data.action === 'generate') {
      const def = getJakartaWeekPeriod()
      const periodStart = data.periodStart || def.periodStart
      const periodEnd = data.periodEnd || def.periodEnd
      return runWeeklyBillingGeneration({
        periodStart,
        periodEnd,
        actorId: owner.uid,
        actorName: owner.name,
        actorRole: owner.role,
        regenerateNeedsReview: Boolean(data.regenerateNeedsReview),
        onlyCustomerId: data.onlyCustomerId,
      })
    }

    if (data.action === 'send_single') {
      if (!data.invoiceId) {
        throw new HttpsError('invalid-argument', 'invoiceId wajib diisi.')
      }
      const settingsSnap = await db.collection('billing_settings').doc('global').get()
      const settings = settingsSnap.data()
      if (!settings || settings.enabled !== true) {
        throw new HttpsError(
          'failed-precondition',
          'Sistem WhatsApp Billing belum diaktifkan (enabled = false).',
        )
      }
      return deliverInvoiceViaFonnte({
        invoiceId: data.invoiceId,
        token: fonnteTokenSecret.value(),
        actorId: owner.uid,
        actorName: owner.name,
        actorRole: owner.role,
        isRetry: Boolean(data.isRetry),
        component: data.component,
        forceResendAll: Boolean(data.forceResendAll),
      })
    }

    throw new HttpsError('invalid-argument', 'Action tidak dikenal.')
  },
)

/**
 * Endpoint publik (tanpa login) untuk melihat detail invoice customer + download PDF
 * menggunakan token unik per invoice (terisolasi per customer).
 */
export const publicInvoiceApi = onRequest({ region: 'asia-southeast2', cors: true }, async (req, res) => {
  const invoiceId = String(req.query.id ?? '').trim()
  const token = String(req.query.token ?? '').trim()
  const format = String(req.query.format ?? 'json').trim().toLowerCase()

  if (!invoiceId || !token) {
    res.status(400).json({ error: 'Parameter id dan token wajib diisi.' })
    return
  }
  const invSnap = await db.collection('weekly_invoices').doc(invoiceId).get()
  if (!invSnap.exists) {
    res.status(404).json({ error: 'Invoice tidak ditemukan.' })
    return
  }
  const inv = invSnap.data() as WeeklyInvoiceRecord
  if (inv.deletedAt || !inv.publicAccessToken || !constantTimeEqual(inv.publicAccessToken, token)) {
    res.status(403).json({ error: 'Link invoice tidak valid atau Anda tidak memiliki akses ke invoice ini.' })
    return
  }

  if (format === 'pdf') {
    const pdfBytes = buildInvoicePdfBytes(inv)
    const safeFilename = `${inv.invoiceNumber.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`)
    res.status(200).send(Buffer.from(pdfBytes))
    return
  }

  res.status(200).json({
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    customerName: inv.customerName,
    companyName: inv.companyName ?? '',
    customerPhone: inv.customerPhone ?? '',
    periodStart: inv.periodStart,
    periodEnd: inv.periodEnd,
    timezone: inv.timezone ?? 'Asia/Jakarta',
    items: inv.items ?? [],
    totalJobs: inv.totalJobs,
    totalQuantity: inv.totalQuantity,
    totalOutput: inv.totalOutput,
    totalPondCount: inv.totalPondCount,
    totalBillingQuantity: inv.totalBillingQuantity,
    hasValidPrice: inv.hasValidPrice,
    needsReview: inv.needsReview,
    pricePer1000Snapshot: inv.pricePer1000Snapshot,
    totalInvoice: inv.totalInvoice,
    paymentStatus: inv.paymentStatus,
    createdAt: inv.createdAt,
  })
})
