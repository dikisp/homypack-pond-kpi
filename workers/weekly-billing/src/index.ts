/**
 * CLOUDFLARE WORKER — HOMYPACK KPI POND WEEKLY WHATSAPP BILLING
 * Pengganti Firebase Cloud Functions + Cloud Scheduler agar berjalan 100% gratis
 * di Cloudflare Workers + Firebase Spark Plan (Auth + Firestore + Hosting).
 *
 * - Cron Trigger: '0 14 * * 6' (Setiap Sabtu 21:00 WIB / Asia/Jakarta)
 * - HTTP API:     POST /billing (generate / send_single / run_scheduled)
 */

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
  getJakartaNowParts,
  getJakartaWeekPeriod,
  normalizeDeliveryComponents,
  normalizePhoneForFonnte,
  parsePeriodBoundsWib,
  shouldRunAtSchedule,
  STATUS_LABEL,
  type CustomerRecord,
  type InvoiceDeliveryComponent,
  type ProductionRecord,
  type ProductionStatus,
  type WeeklyInvoiceItem,
  type WeeklyInvoiceRecord,
} from './billingCore.ts'
import {
  createFirestoreRestClient,
  fsTimestamp,
  getGoogleAccessToken,
  verifyFirebaseIdToken,
} from './firestoreRest.ts'
import { sendFileViaFonnte, sendViaFonnte } from './fonnte.ts'
import { buildInvoicePdfBytes } from './pdfGenerator.ts'
import {
  calculatePondJobCost,
  isValidPricePer1000,
  sumRoundedJobSubtotals,
} from './pondPricing.ts'
import { handleLayoutingProxyRequest } from '../../../server/homypackLayoutingService.ts'
import { handleReversePondApiRequest } from './pondCancelHandler.ts'

export interface WorkerEnv {
  FIREBASE_PROJECT_ID: string
  FIREBASE_CLIENT_EMAIL: string
  FIREBASE_PRIVATE_KEY: string
  FONNTE_TOKEN: string
  ALLOWED_ORIGINS?: string
  APP_PUBLIC_URL?: string
  WORKER_ADMIN_SECRET?: string
  HOMYPACK_API_BASE_URL?: string
  HOMYPACK_API_TOKEN?: string
  ERP_POND_API_TOKEN?: string
}

type FsClient = ReturnType<typeof createFirestoreRestClient>

const randomId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

async function computeWeeklyBillingCandidates(
  fs: FsClient,
  params: {
    periodStart: string
    periodEnd: string
    onlyCustomerId?: string
  },
) {
  const { startMs, endMs } = parsePeriodBoundsWib(params.periodStart, params.periodEnd)

  const [custDocs, prodDocs, existingInvoiceDocs] = await Promise.all([
    fs.listCollection('customers'),
    fs.listCollection('pond_productions'),
    fs.listCollection('weekly_invoices'),
  ])

  const customers: CustomerRecord[] = custDocs
    .map((d) => {
      const v = d.data
      const cName = String(v.customerName ?? v.name ?? '')
      const rawPrice = v.pricePer1000
      const pricePer1000 =
        typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null
      return {
        id: d.id,
        customerId: String(v.customerId ?? d.id),
        customerName: cName,
        companyName: String(v.companyName ?? v.company ?? ''),
        type: (v.type === 'internal' ? 'internal' : 'external') as 'internal' | 'external',
        phone: String(v.phone ?? ''),
        status: v.status === 'inactive' ? ('inactive' as const) : ('active' as const),
        pricePer1000,
        effectiveDate: v.effectiveDate ? String(v.effectiveDate) : null,
      }
    })
    .filter(
      (c) =>
        c.type === 'external' &&
        c.status !== 'inactive' &&
        (!params.onlyCustomerId || c.id === params.onlyCustomerId),
    )

  const customerById = new Map(customers.map((c) => [c.id, c]))
  const customerByName = new Map(customers.map((c) => [c.customerName.trim().toLowerCase(), c]))

  const existingByPeriodKey = new Map<string, WeeklyInvoiceRecord>(
    existingInvoiceDocs.map((d) => [d.id, d.data as unknown as WeeklyInvoiceRecord]),
  )

  const jobsByCustomer = new Map<string, ProductionRecord[]>()
  for (const d of prodDocs) {
    const v = d.data
    if (v.customerType !== 'external') continue
    const startIso = String(v.startTime ?? '')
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

  const candidates = []
  for (const [customerId, jobs] of jobsByCustomer.entries()) {
    if (!jobs.length) continue
    const customer = customerById.get(customerId)
    if (!customer) continue

    const periodKey = buildPeriodKey(customerId, params.periodStart, params.periodEnd)
    const existing = existingByPeriodKey.get(periodKey) ?? null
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

    candidates.push({
      customer,
      periodKey,
      existing,
      sortedJobs,
      items,
      validPrice,
      pricePer1000Snapshot,
      totalJobs,
      totalQuantity,
      totalOutput,
      totalPondCount,
      totalBillingQuantity,
      completedJobs,
      processingJobs,
      pendingJobs,
      cancelledJobs,
      totalInvoice,
      allItemsValid,
      invoiceNumber,
      needsReview,
      reviewReason,
      whatsappMessage,
    })
  }

  return candidates
}

async function runWeeklyBillingGeneration(
  fs: FsClient,
  params: {
    periodStart: string
    periodEnd: string
    actorId: string
    actorName: string
    actorRole: 'owner' | 'system'
    regenerateNeedsReview?: boolean
    onlyCustomerId?: string
  },
) {
  const candidates = await computeWeeklyBillingCandidates(fs, {
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    onlyCustomerId: params.onlyCustomerId,
  })

  const createdOrUpdatedIds: string[] = []
  const skippedIds: string[] = []

  for (const c of candidates) {
    const {
      customer,
      periodKey,
      existing,
      sortedJobs,
      items,
      validPrice,
      pricePer1000Snapshot,
      totalJobs,
      totalQuantity,
      totalOutput,
      totalPondCount,
      totalBillingQuantity,
      completedJobs,
      processingJobs,
      pendingJobs,
      cancelledJobs,
      totalInvoice,
      allItemsValid,
      invoiceNumber,
      needsReview,
      reviewReason,
      whatsappMessage,
    } = c
    const customerId = customer.id

    if (
      existing &&
      (existing.deletedAt || !existing.needsReview || !params.regenerateNeedsReview)
    ) {
      skippedIds.push(periodKey)
      continue
    }

    const nowIso = new Date().toISOString()
    const createdAtVal = existing?.createdAt
      ? fsTimestamp(existing.createdAt)
      : fsTimestamp(nowIso)

    const publicAccessToken = existing?.publicAccessToken || generatePublicInvoiceToken()
    const deliveryComponents = normalizeDeliveryComponents(existing?.deliveryComponents)

    await fs.setDoc(`weekly_invoices/${periodKey}`, {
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
      publicAccessToken,
      deliveryComponents,
      createdAt: createdAtVal,
      updatedAt: fsTimestamp(nowIso),
      createdBy: existing?.createdBy ?? params.actorId,
      updatedBy: params.actorId,
    })

    if (allItemsValid) {
      for (const job of sortedJobs) {
        await fs.patchDoc(`pond_productions/${job.id}`, {
          billedInvoiceId: periodKey,
          billedPeriodKey: periodKey,
          billedAt: fsTimestamp(nowIso),
        })
      }
      await fs.patchDoc(`admin_notifications/notif_${periodKey}`, {
        id: `notif_${periodKey}`,
        resolved: true,
        resolvedAt: fsTimestamp(nowIso),
      })
    } else {
      await fs.setDoc(`admin_notifications/notif_${periodKey}`, {
        id: `notif_${periodKey}`,
        type: 'missing_price',
        customerId,
        customerName: customer.customerName,
        periodKey,
        title: `Harga belum lengkap: ${customer.customerName}`,
        message: `${totalJobs} pekerjaan (${fmtCount(totalPondCount)} hitungan pond) membutuhkan pemeriksaan harga.`,
        resolved: false,
        createdAt: fsTimestamp(nowIso),
      })
    }

    const auditId = randomId('baudit')
    await fs.setDoc(`billing_audit_logs/${auditId}`, {
      id: auditId,
      invoiceId: periodKey,
      periodKey,
      customerId,
      customerName: customer.customerName,
      action: existing ? 'regenerate' : 'create',
      changedBy: params.actorId,
      changedByName: params.actorName,
      changedByRole: params.actorRole,
      changedAt: fsTimestamp(nowIso),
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
        ? 'Invoice dibuat ulang (Cloudflare Worker)'
        : validPrice
          ? 'Invoice mingguan dibuat (Cloudflare Worker)'
          : 'Invoice butuh pemeriksaan harga (Cloudflare Worker)',
    })

    createdOrUpdatedIds.push(periodKey)
  }

  return { createdOrUpdatedIds, skippedIds }
}

async function deliverInvoiceViaFonnte(
  fs: FsClient,
  params: {
    invoiceId: string
    token: string
    appPublicUrl: string
    actorId: string
    actorName: string
    actorRole: 'owner' | 'system'
    isRetry: boolean
    component?: InvoiceDeliveryComponent | 'all'
    forceResendAll?: boolean
  },
) {
  const invSnap = await fs.getDoc(`weekly_invoices/${params.invoiceId}`)
  if (!invSnap) {
    throw new Error('Invoice tidak ditemukan.')
  }
  const inv = invSnap.data as unknown as WeeklyInvoiceRecord
  if (inv.deletedAt) {
    throw new Error('Invoice berada di arsip terhapus dan tidak dapat dikirim.')
  }
  if (inv.needsReview || !inv.hasValidPrice) {
    throw new Error('Invoice membutuhkan pemeriksaan harga dan tidak dapat dikirim.')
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
      publicUrl: buildPublicInvoiceUrl(params.appPublicUrl, inv.id, publicAccessToken),
      response: 'Ketiga komponen (Teks, PDF, Link) sudah terkirim sebelumnya (duplikasi dicegah).',
    }
  }

  const phone = normalizePhoneForFonnte(inv.customerPhone)
  const pdfBytes = requestedList.includes('pdf') ? buildInvoicePdfBytes(inv) : null
  const publicUrl = buildPublicInvoiceUrl(params.appPublicUrl, inv.id, publicAccessToken)
  const responses: string[] = []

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

    const logId = randomId('walog')
    await fs.setDoc(`whatsapp_logs/${logId}`, {
      id: logId,
      invoiceId: inv.id,
      periodKey: inv.periodKey,
      invoiceNumber: inv.invoiceNumber,
      customerId: inv.customerId,
      customerName: inv.customerName,
      phone,
      message: messageBody,
      component: comp,
      provider: 'fonnte',
      status: compStatus,
      apiResponse: sendRes.rawResponse,
      isSimulation: false,
      triggeredBy: params.actorId,
      createdAt: fsTimestamp(stepNowIso),
    })
  }

  const nextStatus = computeOverallWhatsappStatus(components)
  const allOk = nextStatus === 'sent' && requestedList.every((c) => components[c].status === 'sent')
  const combinedResponse = responses.join(' | ')
  const nowIso = new Date().toISOString()

  await fs.patchDoc(`weekly_invoices/${inv.id}`, {
    publicAccessToken,
    deliveryComponents: components,
    whatsappStatus: nextStatus,
    lastApiResponse: combinedResponse,
    ...(allOk ? { whatsappSentAt: fsTimestamp(nowIso) } : {}),
    updatedAt: fsTimestamp(nowIso),
    updatedBy: params.actorId,
  })

  const auditId = randomId('baudit')
  await fs.setDoc(`billing_audit_logs/${auditId}`, {
    id: auditId,
    invoiceId: inv.id,
    periodKey: inv.periodKey,
    customerId: inv.customerId,
    customerName: inv.customerName,
    action: params.isRetry ? 'whatsapp_retry' : 'whatsapp_send',
    changedBy: params.actorId,
    changedByName: params.actorName,
    changedByRole: params.actorRole,
    changedAt: fsTimestamp(nowIso),
    previousData: { whatsappStatus: inv.whatsappStatus },
    updatedData: { whatsappStatus: nextStatus, deliveryComponents: components },
    note: `Pengiriman WhatsApp (${requestedList.join(', ')}): ${combinedResponse}`,
  })

  return {
    ok: allOk,
    status: nextStatus,
    deliveryComponents: components,
    publicUrl,
    response: combinedResponse,
  }
}

async function runWeeklyScheduledFlow(
  env: WorkerEnv,
  opts?: {
    force?: boolean
    periodStart?: string
    periodEnd?: string
    actorId?: string
    actorName?: string
  },
) {
  const accessToken = await getGoogleAccessToken(
    env.FIREBASE_CLIENT_EMAIL,
    env.FIREBASE_PRIVATE_KEY,
  )
  const fs = createFirestoreRestClient(env.FIREBASE_PROJECT_ID, accessToken)

  const settingsDoc = await fs.getDoc('billing_settings/global')
  const settings = settingsDoc?.data
  if (!settings || settings.enabled !== true || settings.autoSendEnabled !== true) {
    return {
      skipped: true,
      reason: 'enabled/autoSendEnabled belum aktif di billing_settings/global',
    }
  }

  const sched = shouldRunAtSchedule(settings)
  if (!opts?.force && !sched.due) {
    return {
      skipped: true,
      reason: sched.reason,
      schedule: sched,
    }
  }

  const def = getJakartaWeekPeriod()
  const periodStart = opts?.periodStart || def.periodStart
  const periodEnd = opts?.periodEnd || def.periodEnd
  const actorId = opts?.actorId || 'scheduler'
  const actorName = opts?.actorName || 'Cloudflare Worker Scheduler'

  const gen = await runWeeklyBillingGeneration(fs, {
    periodStart,
    periodEnd,
    actorId,
    actorName,
    actorRole: opts?.force ? 'owner' : 'system',
  })

  const allInvoices = await fs.listCollection('weekly_invoices')
  const sentResults: Array<{ invoiceId: string; status: string; ok: boolean }> = []

  for (const d of allInvoices) {
    const inv = d.data as unknown as WeeklyInvoiceRecord
    if (inv.deletedAt) continue
    if (inv.periodStart !== periodStart || inv.periodEnd !== periodEnd) continue
    if (inv.needsReview || !inv.hasValidPrice) continue
    if (inv.whatsappStatus === 'sent') continue

    const res = await deliverInvoiceViaFonnte(fs, {
      invoiceId: d.id,
      token: env.FONNTE_TOKEN,
      appPublicUrl: env.APP_PUBLIC_URL || 'https://affiliate-kpi-7fc41.web.app',
      actorId,
      actorName,
      actorRole: opts?.force ? 'owner' : 'system',
      isRetry: inv.whatsappStatus === 'failed',
    })
    sentResults.push({ invoiceId: d.id, status: res.status, ok: res.ok })
  }

  await fs.patchDoc('billing_settings/global', {
    lastScheduledRunKey: sched.slotKey,
    lastScheduledRunAt: fsTimestamp(new Date().toISOString()),
  })

  return {
    skipped: false,
    forced: Boolean(opts?.force),
    periodStart,
    periodEnd,
    schedule: sched,
    createdOrUpdated: gen.createdOrUpdatedIds.length,
    skippedDuplicates: gen.skippedIds.length,
    sentResults,
  }
}

async function runScheduleSimulation(
  fs: FsClient,
  params: { periodStart: string; periodEnd: string },
) {
  const [settingsDoc, candidates] = await Promise.all([
    fs.getDoc('billing_settings/global'),
    computeWeeklyBillingCandidates(fs, {
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
    }),
  ])

  const settings = settingsDoc?.data ?? {}
  const sched = shouldRunAtSchedule(settings)
  const nowParts = getJakartaNowParts()

  const items = candidates.map((c) => {
    const normalizedPhone = normalizePhoneForFonnte(c.customer.phone)
    const existingStatus = c.existing?.deletedAt
      ? 'deleted'
      : c.existing?.whatsappStatus ?? 'none'
    let skipReason: string | null = null
    if (c.existing?.deletedAt) {
      skipReason = 'Invoice berada di arsip terhapus'
    } else if (c.needsReview || !c.allItemsValid) {
      skipReason = c.reviewReason || 'Harga customer belum valid'
    } else if (!normalizedPhone) {
      skipReason = 'Nomor WhatsApp customer belum diisi'
    } else if (existingStatus === 'sent') {
      skipReason = 'Invoice periode ini sudah terkirim (anti-duplikasi)'
    }

    return {
      customerId: c.customer.id,
      customerName: c.customer.customerName,
      phone: c.customer.phone ?? '',
      normalizedPhone,
      invoiceNumber: c.invoiceNumber,
      periodKey: c.periodKey,
      totalJobs: c.totalJobs,
      totalQuantity: c.totalQuantity,
      totalPondCount: c.totalPondCount,
      totalBillingQuantity: c.totalBillingQuantity,
      totalInvoice: c.totalInvoice,
      hasValidPrice: c.allItemsValid,
      needsReview: c.needsReview,
      existingStatus,
      willSend: skipReason === null,
      skipReason,
      whatsappMessage: c.whatsappMessage,
    }
  })

  return {
    checkedAtIso: new Date().toISOString(),
    serverTimeWib: `${nowParts.ymd} ${nowParts.hhmm} WIB`,
    weekday: nowParts.weekday,
    enabled: settings.enabled === true,
    autoSendEnabled: settings.autoSendEnabled === true,
    targetDay: sched.targetDay,
    targetHhmm: sched.targetHhmm,
    scheduleDue: sched.due,
    scheduleReason: sched.reason,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    readyCount: items.filter((i) => i.willSend).length,
    alreadySentCount: items.filter((i) => i.existingStatus === 'sent').length,
    reviewCount: items.filter((i) => i.needsReview).length,
    items,
  }
}

async function sendTestReminderViaFonnte(
  fs: FsClient,
  env: WorkerEnv,
  params: {
    testPhone: string
    periodStart: string
    periodEnd: string
    actorId: string
  },
) {
  const phone = normalizePhoneForFonnte(params.testPhone)
  if (!phone || phone.length < 9) {
    throw new Error('Nomor WhatsApp test tidak valid (minimal 9 digit, contoh 0812xxxx).')
  }

  const [candidates, existingDocs] = await Promise.all([
    computeWeeklyBillingCandidates(fs, {
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
    }),
    fs.listCollection('weekly_invoices'),
  ])
  const sample = candidates.find((c) => c.allItemsValid) ?? candidates[0]
  const nowParts = getJakartaNowParts()
  const nowIso = new Date().toISOString()
  const appPublicUrl = env.APP_PUBLIC_URL || 'https://affiliate-kpi-7fc41.web.app'

  const fallbackExistingDoc = existingDocs.find((d) => {
    const inv = d.data as unknown as WeeklyInvoiceRecord
    return !inv.deletedAt && inv.hasValidPrice
  })

  const sampleRecord: WeeklyInvoiceRecord = sample
    ? {
        id: sample.periodKey,
        periodKey: sample.periodKey,
        invoiceNumber: sample.invoiceNumber,
        customerId: sample.customer.id,
        customerName: sample.customer.customerName,
        companyName: sample.customer.companyName ?? '',
        customerPhone: sample.customer.phone ?? '',
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        timezone: 'Asia/Jakarta',
        items: sample.items,
        totalJobs: sample.totalJobs,
        totalQuantity: sample.totalQuantity,
        totalOutput: sample.totalOutput,
        totalPondCount: sample.totalPondCount,
        totalBillingQuantity: sample.totalBillingQuantity,
        completedJobs: sample.completedJobs,
        processingJobs: sample.processingJobs,
        pendingJobs: sample.pendingJobs,
        cancelledJobs: sample.cancelledJobs,
        hasValidPrice: sample.allItemsValid,
        needsReview: sample.needsReview,
        reviewReason: sample.reviewReason,
        pricePer1000Snapshot: sample.pricePer1000Snapshot,
        totalInvoice: sample.totalInvoice,
        paymentStatus: sample.existing?.paymentStatus ?? 'unpaid',
        whatsappStatus: sample.existing?.whatsappStatus ?? 'waiting',
        whatsappMessage: sample.whatsappMessage,
        publicAccessToken: sample.existing?.publicAccessToken,
        createdAt: sample.existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
        createdBy: params.actorId,
        updatedBy: params.actorId,
      }
    : fallbackExistingDoc
      ? (fallbackExistingDoc.data as unknown as WeeklyInvoiceRecord)
      : {
          id: 'SIMULASI-TEST',
          periodKey: 'SIMULASI-TEST',
          invoiceNumber: 'INV-HP-SIMULASI-01',
          customerId: 'simulation',
          customerName: 'Customer Simulasi HOMYPACK',
          companyName: 'Contoh Packaging',
          customerPhone: phone,
          periodStart: params.periodStart,
          periodEnd: params.periodEnd,
          timezone: 'Asia/Jakarta',
          items: [
            {
              productionId: 'sim-1',
              productName: 'Dus Makanan (Contoh PDF Test)',
              startTime: nowIso,
              status: 'completed',
              statusLabel: 'Selesai',
              topLength: 12,
              topWidth: 20,
              bottomLength: 14,
              bottomWidth: 22,
              sheetQuantity: 600,
              upCount: 2,
              totalOutput: 1200,
              pondMultiplier: 2,
              totalPondCount: 1200,
              billingQuantity: 2000,
              pricePer1000Snapshot: 100000,
              subtotal: 200000,
            },
          ],
          totalJobs: 1,
          totalQuantity: 600,
          totalOutput: 1200,
          totalPondCount: 1200,
          totalBillingQuantity: 2000,
          completedJobs: 1,
          processingJobs: 0,
          pendingJobs: 0,
          cancelledJobs: 0,
          hasValidPrice: true,
          needsReview: false,
          pricePer1000Snapshot: 100000,
          totalInvoice: 200000,
          paymentStatus: 'unpaid',
          whatsappStatus: 'waiting',
          whatsappMessage: `Simulasi invoice HOMYPACK periode ${params.periodStart} s/d ${params.periodEnd} · Total: Rp200.000`,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: params.actorId,
          updatedBy: params.actorId,
        }

  // Pastikan link test menunjuk ke dokumen invoice nyata jika tersedia di Firestore
  const targetDocId = sample?.existing ? sample.periodKey : fallbackExistingDoc?.id
  let publicUrl = ''
  if (targetDocId) {
    const existingToken = sampleRecord.publicAccessToken || generatePublicInvoiceToken()
    if (!sampleRecord.publicAccessToken) {
      await fs.patchDoc(`weekly_invoices/${targetDocId}`, { publicAccessToken: existingToken })
    }
    publicUrl = buildPublicInvoiceUrl(appPublicUrl, targetDocId, existingToken)
  }

  // 1. Kirim Teks Tagihan
  const textBody = `[SIMULASI PENGINGAT REALTIME HOMYPACK]\nWaktu server: ${nowParts.ymd} ${nowParts.hhmm} WIB\nTotal customer terdeteksi periode ini: ${candidates.length}\n\n${sampleRecord.whatsappMessage}`
  const resText = await sendViaFonnte(env.FONNTE_TOKEN, phone, textBody)

  // 2. Kirim File PDF Invoice
  const pdfBytes = buildInvoicePdfBytes(sampleRecord)
  const pdfFilename = `${sampleRecord.invoiceNumber.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`
  const resPdf = await sendFileViaFonnte(
    env.FONNTE_TOKEN,
    phone,
    `[SIMULASI] Lampiran PDF Invoice ${sampleRecord.invoiceNumber} (${sampleRecord.customerName}).`,
    pdfBytes,
    pdfFilename,
  )

  // 3. Kirim Link Invoice Online
  const linkBody = publicUrl
    ? `[SIMULASI LINK INVOICE ONLINE]\n${formatWhatsappLinkMessage({
        customerName: sampleRecord.customerName,
        invoiceNumber: sampleRecord.invoiceNumber,
        periodStart: sampleRecord.periodStart,
        periodEnd: sampleRecord.periodEnd,
        url: publicUrl,
      })}`
    : `[SIMULASI LINK INVOICE ONLINE]\nBelum ada dokumen invoice tersimpan di Firestore untuk periode ini.\nFormat link customer setelah invoice dibuat:\n${appPublicUrl}/invoice/<periodKey>?token=<token_unik>`
  const resLink = await sendViaFonnte(env.FONNTE_TOKEN, phone, linkBody)

  const allOk = resText.ok && resPdf.ok && resLink.ok
  const combinedResponse = `TEXT: ${resText.ok ? 'sent' : resText.errorMessage ?? 'failed'} | PDF: ${resPdf.ok ? 'sent' : resPdf.errorMessage ?? 'failed'} | LINK: ${resLink.ok ? 'sent' : resLink.errorMessage ?? 'failed'}`

  const logId = randomId('walog')
  await fs.setDoc(`whatsapp_logs/${logId}`, {
    id: logId,
    invoiceId: targetDocId ?? 'simulation_test',
    periodKey: targetDocId ?? `sim_${nowParts.ymd}`,
    invoiceNumber: sampleRecord.invoiceNumber,
    customerId: sampleRecord.customerId,
    customerName: `Simulasi Test 3 Komponen (${phone})`,
    phone,
    message: textBody,
    component: 'test',
    provider: 'fonnte',
    status: allOk ? 'sent' : 'failed',
    apiResponse: combinedResponse,
    isSimulation: true,
    triggeredBy: params.actorId,
    createdAt: fsTimestamp(nowIso),
  })

  return {
    ok: allOk,
    status: allOk ? ('sent' as const) : ('failed' as const),
    phone,
    messagePreview: textBody,
    response: combinedResponse,
    errorMessage: [resText.errorMessage, resPdf.errorMessage, resLink.errorMessage]
      .filter(Boolean)
      .join(' | '),
  }
}

function buildCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
  const origin = (request.headers.get('Origin') ?? '').trim()
  const allowed = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  const isLoopback = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  const isFirebaseApp = /^https:\/\/affiliate-kpi-7fc41\.(web\.app|firebaseapp\.com)$/i.test(origin)

  let allowOrigin = '*'
  if (allowed.length > 0) {
    if (origin && (allowed.includes(origin) || isLoopback || isFirebaseApp)) {
      allowOrigin = origin
    } else {
      allowOrigin = allowed[0]
    }
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-Worker-Secret',
    Vary: 'Origin',
  }
}

async function authenticateOwnerOrSecret(
  request: Request,
  env: WorkerEnv,
  fs: FsClient,
  accessToken: string,
): Promise<{ uid: string; name: string }> {
  const secretHeader = request.headers.get('X-Worker-Secret') ?? ''
  if (env.WORKER_ADMIN_SECRET && secretHeader === env.WORKER_ADMIN_SECRET) {
    return { uid: 'worker-admin', name: 'Worker Admin Secret' }
  }

  const authHeader = request.headers.get('Authorization') ?? ''
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  if (!idToken) {
    throw new Error('Header Authorization Bearer Firebase ID Token diperlukan.')
  }

  const verified = await verifyFirebaseIdToken(env.FIREBASE_PROJECT_ID, accessToken, idToken)
  const empSnap = await fs.getDoc(`employees/${verified.uid}`)
  const emp = empSnap?.data
  if (!emp || emp.isActive !== true || emp.role !== 'owner') {
    throw new Error('Hanya Owner/Admin aktif yang diizinkan menjalankan aksi billing.')
  }
  return { uid: verified.uid, name: String(emp.name ?? 'Owner') }
}

async function authenticateLayoutingActor(
  request: Request,
  env: WorkerEnv,
): Promise<{ uid: string; name: string }> {
  const secretHeader = request.headers.get('X-Worker-Secret') ?? ''
  if (env.WORKER_ADMIN_SECRET && secretHeader === env.WORKER_ADMIN_SECRET) {
    return { uid: 'worker-admin', name: 'Worker Admin Secret' }
  }
  const authHeader = request.headers.get('Authorization') ?? ''
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  if (!idToken) {
    throw new Error('Header Authorization Bearer Firebase ID Token diperlukan.')
  }
  const accessToken = await getGoogleAccessToken(
    env.FIREBASE_CLIENT_EMAIL,
    env.FIREBASE_PRIVATE_KEY,
  )
  const fs = createFirestoreRestClient(env.FIREBASE_PROJECT_ID, accessToken)
  const verified = await verifyFirebaseIdToken(env.FIREBASE_PROJECT_ID, accessToken, idToken)
  const empSnap = await fs.getDoc(`employees/${verified.uid}`)
  const emp = empSnap?.data
  if (!emp || emp.isActive !== true || (emp.role !== 'owner' && emp.role !== 'operator')) {
    throw new Error('Hanya Owner atau Operator aktif yang dapat mengakses Layouting HOMYPACK.')
  }
  return { uid: verified.uid, name: String(emp.name ?? 'Operator') }
}

export default {
  async scheduled(_event: ScheduledEvent, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runWeeklyScheduledFlow(env).then((res) => {
        console.log('[CloudflareWeeklyBilling]', JSON.stringify(res))
      }),
    )
  },

  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const cors = buildCorsHeaders(request, env)
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors })
    }

    const url = new URL(request.url)
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'homypack-weekly-billing-worker',
          projectId: env.FIREBASE_PROJECT_ID,
          cronUtc: '*/15 * * * * (Dinamis mengikuti billing_settings/global WIB)',
        }),
        { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } },
      )
    }

    // Reverse API untuk HOMYPACK ERP (VITE_ERP_POND_API_URL): terima permintaan pembatalan & cek status
    if (
      url.pathname.startsWith('/api/pond/') ||
      url.pathname.startsWith('/api/erp-pond/') ||
      url.pathname.startsWith('/erp-pond/') ||
      url.pathname === '/cancel-request' ||
      url.pathname === '/cancel' ||
      url.pathname === '/api/cancel-request' ||
      url.pathname === '/api/cancel' ||
      url.pathname.startsWith('/cancel-requests') ||
      url.pathname.startsWith('/api/cancel-requests')
    ) {
      const origin = (request.headers.get('Origin') ?? '').trim()
      const reverseCors = {
        ...cors,
        'Access-Control-Allow-Origin': origin || '*',
      }
      try {
        const revResp = await handleReversePondApiRequest(
          request,
          url,
          env,
          async () => {
            const accessToken = await getGoogleAccessToken(
              env.FIREBASE_CLIENT_EMAIL,
              env.FIREBASE_PRIVATE_KEY,
            )
            return createFirestoreRestClient(env.FIREBASE_PROJECT_ID, accessToken)
          },
          reverseCors,
        )
        if (revResp) return revResp
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memproses reverse API ERP Pond.'
        return new Response(JSON.stringify({ ok: false, error: msg }), {
          status: 500,
          headers: { ...reverseCors, 'Content-Type': 'application/json' },
        })
      }
    }

    // Proxy REST API HOMYPACK Layouting (menyimpan HOMYPACK_API_TOKEN aman di Worker Secret)
    if (url.pathname === '/layouting/health' || url.pathname.startsWith('/layouting/groups')) {
      try {
        if (url.pathname !== '/layouting/health') {
          await authenticateLayoutingActor(request, env)
        }
        return await handleLayoutingProxyRequest(
          request,
          {
            baseUrl: env.HOMYPACK_API_BASE_URL ?? '',
            apiToken: env.HOMYPACK_API_TOKEN ?? '',
          },
          '/layouting',
          cors,
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal mengakses proxy layouting.'
        const status = msg.includes('Token') || msg.includes('Authorization') || msg.includes('Owner') ? 403 : 500
        return new Response(JSON.stringify({ ok: false, error: msg }), {
          status,
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }
    }

    // Endpoint Publik Customer (tanpa login, dilindungi token unik kriptografis per invoice)
    if (
      request.method === 'GET' &&
      (url.pathname === '/public/invoice' || url.pathname === '/public/invoice-pdf')
    ) {
      const invoiceId = (url.searchParams.get('id') ?? '').trim()
      const token = (url.searchParams.get('token') ?? '').trim()
      if (!invoiceId || !token) {
        return new Response(JSON.stringify({ error: 'Parameter id dan token wajib diisi.' }), {
          status: 400,
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }
      try {
        const accessToken = await getGoogleAccessToken(
          env.FIREBASE_CLIENT_EMAIL,
          env.FIREBASE_PRIVATE_KEY,
        )
        const fs = createFirestoreRestClient(env.FIREBASE_PROJECT_ID, accessToken)
        const invSnap = await fs.getDoc(`weekly_invoices/${invoiceId}`)
        if (!invSnap) {
          return new Response(JSON.stringify({ error: 'Invoice tidak ditemukan.' }), {
            status: 404,
            headers: { ...cors, 'Content-Type': 'application/json' },
          })
        }
        const inv = invSnap.data as unknown as WeeklyInvoiceRecord
        if (inv.deletedAt || !inv.publicAccessToken || !constantTimeEqual(inv.publicAccessToken, token)) {
          return new Response(
            JSON.stringify({ error: 'Link invoice tidak valid atau Anda tidak memiliki akses ke invoice ini.' }),
            { status: 403, headers: { ...cors, 'Content-Type': 'application/json' } },
          )
        }

        if (url.pathname === '/public/invoice-pdf') {
          const pdfBytes = buildInvoicePdfBytes(inv)
          const pdfBuffer = new Uint8Array(pdfBytes).buffer
          const safeFilename = `${inv.invoiceNumber.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`
          return new Response(pdfBuffer, {
            status: 200,
            headers: {
              ...cors,
              'Content-Type': 'application/pdf',
              'Content-Disposition': `inline; filename="${safeFilename}"`,
              'Cache-Control': 'private, max-age=60',
            },
          })
        }

        return new Response(
          JSON.stringify({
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
            completedJobs: inv.completedJobs,
            processingJobs: inv.processingJobs,
            pendingJobs: inv.pendingJobs,
            cancelledJobs: inv.cancelledJobs,
            hasValidPrice: inv.hasValidPrice,
            needsReview: inv.needsReview,
            pricePer1000Snapshot: inv.pricePer1000Snapshot,
            totalInvoice: inv.totalInvoice,
            paymentStatus: inv.paymentStatus,
            createdAt: inv.createdAt,
            updatedAt: inv.updatedAt,
          }),
          { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } },
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat invoice publik.'
        return new Response(JSON.stringify({ error: msg }), {
          status: 500,
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }
    }

    if (request.method === 'POST' && url.pathname === '/billing') {
      try {
        const accessToken = await getGoogleAccessToken(
          env.FIREBASE_CLIENT_EMAIL,
          env.FIREBASE_PRIVATE_KEY,
        )
        const fs = createFirestoreRestClient(env.FIREBASE_PROJECT_ID, accessToken)
        const actor = await authenticateOwnerOrSecret(request, env, fs, accessToken)

        const body = (await request.json()) as {
          action?:
            | 'generate'
            | 'send_single'
            | 'run_scheduled'
            | 'simulate_schedule'
            | 'test_reminder'
          periodStart?: string
          periodEnd?: string
          regenerateNeedsReview?: boolean
          onlyCustomerId?: string
          invoiceId?: string
          isRetry?: boolean
          component?: InvoiceDeliveryComponent | 'all'
          forceResendAll?: boolean
          force?: boolean
          testPhone?: string
        }

        if (body.action === 'simulate_schedule') {
          const def = getJakartaWeekPeriod()
          const out = await runScheduleSimulation(fs, {
            periodStart: body.periodStart || def.periodStart,
            periodEnd: body.periodEnd || def.periodEnd,
          })
          return new Response(JSON.stringify(out), {
            status: 200,
            headers: { ...cors, 'Content-Type': 'application/json' },
          })
        }

        if (body.action === 'test_reminder') {
          if (!body.testPhone) {
            return new Response(JSON.stringify({ error: 'Nomor WhatsApp test wajib diisi.' }), {
              status: 400,
              headers: { ...cors, 'Content-Type': 'application/json' },
            })
          }
          const def = getJakartaWeekPeriod()
          const out = await sendTestReminderViaFonnte(fs, env, {
            testPhone: body.testPhone,
            periodStart: body.periodStart || def.periodStart,
            periodEnd: body.periodEnd || def.periodEnd,
            actorId: actor.uid,
          })
          return new Response(JSON.stringify(out), {
            status: 200,
            headers: { ...cors, 'Content-Type': 'application/json' },
          })
        }

        if (body.action === 'run_scheduled') {
          const out = await runWeeklyScheduledFlow(env, {
            force: body.force ?? true,
            periodStart: body.periodStart,
            periodEnd: body.periodEnd,
            actorId: actor.uid,
            actorName: actor.name,
          })
          return new Response(JSON.stringify(out), {
            status: 200,
            headers: { ...cors, 'Content-Type': 'application/json' },
          })
        }

        if (body.action === 'generate') {
          const def = getJakartaWeekPeriod()
          const out = await runWeeklyBillingGeneration(fs, {
            periodStart: body.periodStart || def.periodStart,
            periodEnd: body.periodEnd || def.periodEnd,
            actorId: actor.uid,
            actorName: actor.name,
            actorRole: 'owner',
            regenerateNeedsReview: Boolean(body.regenerateNeedsReview),
            onlyCustomerId: body.onlyCustomerId,
          })
          return new Response(JSON.stringify(out), {
            status: 200,
            headers: { ...cors, 'Content-Type': 'application/json' },
          })
        }

        if (body.action === 'send_single') {
          if (!body.invoiceId) {
            return new Response(JSON.stringify({ error: 'invoiceId wajib diisi.' }), {
              status: 400,
              headers: { ...cors, 'Content-Type': 'application/json' },
            })
          }
          const settingsDoc = await fs.getDoc('billing_settings/global')
          if (!settingsDoc?.data || settingsDoc.data.enabled !== true) {
            return new Response(
              JSON.stringify({ error: 'Sistem WhatsApp Billing belum diaktifkan (enabled = false).' }),
              { status: 400, headers: { ...cors, 'Content-Type': 'application/json' } },
            )
          }
          const out = await deliverInvoiceViaFonnte(fs, {
            invoiceId: body.invoiceId,
            token: env.FONNTE_TOKEN,
            appPublicUrl: env.APP_PUBLIC_URL || 'https://affiliate-kpi-7fc41.web.app',
            actorId: actor.uid,
            actorName: actor.name,
            actorRole: 'owner',
            isRetry: Boolean(body.isRetry),
            component: body.component,
            forceResendAll: Boolean(body.forceResendAll),
          })
          return new Response(JSON.stringify(out), {
            status: 200,
            headers: { ...cors, 'Content-Type': 'application/json' },
          })
        }

        return new Response(JSON.stringify({ error: 'Action tidak dikenal.' }), {
          status: 400,
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Internal Worker Error'
        const status = msg.includes('Token') || msg.includes('Authorization') || msg.includes('Owner') ? 403 : 500
        return new Response(JSON.stringify({ error: msg }), {
          status,
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }
    }

    return new Response(JSON.stringify({ error: 'Not Found' }), {
      status: 404,
      headers: { ...cors, 'Content-Type': 'application/json' },
    })
  },
}
