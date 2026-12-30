/**
 * ENGINE BILLING & WHATSAPP MINGGUAN — HOMYPACK ERP
 * Menggunakan pure calculation engine pondPricing.ts untuk perhitungan biaya jasa pond
 * (per 1.000 lembar, pengali ukuran atas/bawah ternormalisasi, pembulatan per item),
 * periode Senin–Sabtu (WIB), anti-duplikasi (customerId + periodStart + periodEnd),
 * snapshot harga, generator pesan WhatsApp Fonnte, dan simulasi pengujian wajib.
 */
import {
  calculatePondJobCost,
  isValidPricePer1000,
  sumRoundedJobSubtotals,
} from './pondPricing.ts'
import {
  STATUS_LABEL,
  type AdminNotification,
  type BillingAuditLog,
  type BillingScheduleDay,
  type BillingSettings,
  type Customer,
  type DeliveryComponentStatus,
  type InvoiceDeliveryComponents,
  type PondProduction,
  type Role,
  type WeeklyInvoice,
  type WeeklyInvoiceItem,
} from './types.ts'

export const BILLING_SCHEDULE_DAY_LABEL: Record<BillingScheduleDay, string> = {
  daily: 'Setiap Hari',
  monday: 'Setiap Senin',
  tuesday: 'Setiap Selasa',
  wednesday: 'Setiap Rabu',
  thursday: 'Setiap Kamis',
  friday: 'Setiap Jumat',
  saturday: 'Setiap Sabtu',
  sunday: 'Setiap Minggu',
}

export const BILLING_SCHEDULE_DAY_OPTIONS: BillingScheduleDay[] = [
  'saturday',
  'daily',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'sunday',
]

export const BILLING_SCHEDULE_MINUTE_OPTIONS = ['00', '15', '30', '45'] as const

export function normalizeBillingScheduleDay(raw: unknown): BillingScheduleDay {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s in BILLING_SCHEDULE_DAY_LABEL) return s as BillingScheduleDay
  return 'saturday'
}

export function normalizeBillingScheduleHourWib(raw: unknown): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw ?? '').trim())
  if (!m) return '21:00'
  const h = Number(m[1])
  const min = Number(m[2])
  if (!Number.isInteger(h) || h < 0 || h > 23) return '21:00'
  if (!Number.isInteger(min) || min < 0 || min > 59) return '21:00'
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

export function generatePublicInvoiceToken(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function createInitialDeliveryComponents(
  existing?: Partial<InvoiceDeliveryComponents> | null,
): InvoiceDeliveryComponents {
  const norm = (c?: Partial<DeliveryComponentStatus> | null): DeliveryComponentStatus => ({
    status: c?.status === 'sent' || c?.status === 'failed' ? c.status : 'waiting',
    sentAt: c?.sentAt ?? null,
    error: c?.error ?? null,
    apiResponse: c?.apiResponse ?? null,
  })
  return {
    text: norm(existing?.text),
    pdf: norm(existing?.pdf),
    link: norm(existing?.link),
  }
}

export function buildPublicInvoiceUrl(
  baseUrl: string,
  invoiceId: string,
  publicAccessToken: string,
): string {
  const cleanBase = String(baseUrl || 'https://affiliate-kpi-7fc41.web.app').replace(/\/+$/, '')
  return `${cleanBase}/invoice/${encodeURIComponent(invoiceId)}?token=${encodeURIComponent(publicAccessToken)}`
}

export function buildPublicPdfDownloadUrl(
  workerOrFnBaseUrl: string,
  invoiceId: string,
  publicAccessToken: string,
): string {
  const cleanBase = String(workerOrFnBaseUrl || '').replace(/\/+$/, '')
  return `${cleanBase}/public/invoice-pdf?id=${encodeURIComponent(invoiceId)}&token=${encodeURIComponent(publicAccessToken)}`
}

export function formatBillingScheduleLabel(
  day: BillingScheduleDay | unknown,
  hourWib: unknown,
): string {
  const d = normalizeBillingScheduleDay(day)
  const h = normalizeBillingScheduleHourWib(hourWib)
  return `${BILLING_SCHEDULE_DAY_LABEL[d]} pukul ${h} WIB`
}

export const BILLING_RULES = {
  pricingSystem: 'PER_CUSTOMER (Tarif per 1.000 lembar)',
  billableJobs: 'ALL_JOBS',
  reportPeriod: 'Senin - Sabtu',
  scheduleDay: 'Sabtu',
  scheduleTimeWib: '21:00 WIB',
  cronExpression: '0 21 * * 6',
  timezone: 'Asia/Jakarta',
  whatsappProvider: 'Fonnte',
  backend: 'Firebase Cloud Functions',
  scheduler: 'Firebase Cloud Scheduler',
} as const

export const DEFAULT_BILLING_SETTINGS: BillingSettings = {
  id: 'global',
  enabled: false,
  autoSendEnabled: false,
  provider: 'fonnte',
  scheduleDay: 'saturday',
  scheduleHourWib: '21:00',
  timezone: 'Asia/Jakarta',
}

const WIB_OFFSET_MS = 7 * 3_600_000
const DAY_MS = 86_400_000

const MONTHS_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
]

export function fmtRupiah(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) {
    return 'Belum Valid (Harga Belum Ditetapkan)'
  }
  return `Rp${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(n))}`
}

export function fmtCount(n: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(n || 0))
}

export function isValidCustomerPrice(price: unknown): price is number {
  return isValidPricePer1000(price)
}

export function normalizePhoneForFonnte(phone: string | undefined | null): string {
  const digits = String(phone ?? '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.startsWith('0')) return `62${digits.slice(1)}`
  if (digits.startsWith('62')) return digits
  if (digits.startsWith('8')) return `62${digits}`
  return digits
}

/** Membangun URL https://wa.me/... untuk membagikan invoice langsung ke nomor customer. */
export function buildWhatsappShareUrl(
  phone: string | undefined | null,
  message: string,
): string | null {
  const normalized = normalizePhoneForFonnte(phone)
  if (!normalized) return null
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`
}

function toWibYmd(utcMs: number): string {
  const d = new Date(utcMs + WIB_OFFSET_MS)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function todayWibYmd(): string {
  return toWibYmd(Date.now())
}

export function fmtPeriodDateId(ymd: string): string {
  const parts = ymd.split('-').map(Number)
  if (parts.length !== 3 || parts.some((x) => !Number.isFinite(x))) return ymd
  const [y, m, d] = parts
  return `${String(d).padStart(2, '0')} ${MONTHS_ID[(m - 1) % 12]} ${y}`
}

/**
 * Mengembalikan periode Senin–Sabtu dalam zona waktu Asia/Jakarta (WIB).
 * Jika refDate hari Minggu, mengambil pekan Senin–Sabtu yang baru saja berakhir.
 */
export function getJakartaWeekPeriod(refDate: Date | string = new Date()): {
  periodStart: string
  periodEnd: string
  startMs: number
  endMs: number
} {
  const baseMs = typeof refDate === 'string' ? new Date(refDate).getTime() : refDate.getTime()
  const wib = new Date(baseMs + WIB_OFFSET_MS)
  const dow = wib.getUTCDay()
  const daysSinceMonday = dow === 0 ? 6 : dow - 1

  const wibMidnightMs = Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate())
  const mondayWibMs = wibMidnightMs - daysSinceMonday * DAY_MS
  const saturdayWibMs = mondayWibMs + 5 * DAY_MS

  const periodStart = toWibYmd(mondayWibMs - WIB_OFFSET_MS)
  const periodEnd = toWibYmd(saturdayWibMs - WIB_OFFSET_MS)
  return {
    periodStart,
    periodEnd,
    ...parsePeriodBoundsWib(periodStart, periodEnd),
  }
}

export function parsePeriodBoundsWib(
  periodStart: string,
  periodEnd: string,
): { startMs: number; endMs: number } {
  const startMs = new Date(`${periodStart}T00:00:00.000+07:00`).getTime()
  const endMs = new Date(`${periodEnd}T23:59:59.999+07:00`).getTime()
  return { startMs, endMs }
}

/** ID periode unik untuk pencegahan duplikasi: customerId + periodStart + periodEnd */
export function buildPeriodKey(customerId: string, periodStart: string, periodEnd: string): string {
  return `${customerId}_${periodStart}_${periodEnd}`
}

export function buildInvoiceNumber(
  customerId: string,
  periodStart: string,
  opts?: { customerName?: string; customerPhone?: string },
): string {
  const datePart = periodStart.replace(/-/g, '')
  const nameSlug = (opts?.customerName ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16)
    .replace(/-+$/g, '')
  const fallbackSlug =
    customerId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 10) || 'CUST'
  const basePart = nameSlug || fallbackSlug
  const phoneSuffix = String(opts?.customerPhone ?? '')
    .replace(/\D/g, '')
    .slice(-4)
  return phoneSuffix
    ? `INV-HP-${datePart}-${basePart}-${phoneSuffix}`
    : `INV-HP-${datePart}-${basePart}`
}

/** Generator pesan WhatsApp sesuai template final + rincian pond per 1.000 lembar. */
export function formatWhatsappInvoiceMessage(invoice: {
  customerName: string
  periodStart: string
  periodEnd: string
  items: WeeklyInvoiceItem[]
  totalJobs: number
  totalQuantity: number
  totalOutput: number
  completedJobs: number
  processingJobs: number
  pendingJobs: number
  hasValidPrice: boolean
  totalInvoice: number | null
  invoiceNumber: string
}): string {
  const productionDetails =
    invoice.items.length > 0
      ? invoice.items
          .map(
            (item, idx) =>
              `${idx + 1}. ${item.productName} | Atas ${item.topLength}×${item.topWidth} cm · Bawah ${item.bottomLength}×${item.bottomWidth} cm | ${fmtCount(item.sheetQuantity)} lbr (${item.pondMultiplier}× pond = ${fmtCount(item.totalPondCount)} hitungan) | Status: ${item.statusLabel}`,
          )
          .join('\n')
      : '-'

  const invoiceDetails =
    invoice.items.length > 0
      ? invoice.items
          .map((item) => {
            const lines = [
              `Produk: ${item.productName}`,
              '',
              `Ukuran atas: ${item.topLength} × ${item.topWidth} cm`,
              `Ukuran bawah: ${item.bottomLength} × ${item.bottomWidth} cm`,
              `Jumlah produksi: ${fmtCount(item.sheetQuantity)} lembar`,
              `Pengali pond: ${item.pondMultiplier}×`,
              `Total hitungan: ${fmtCount(item.totalPondCount)} lembar`,
              `Dasar tagihan: ${fmtCount(item.billingQuantity)} lembar`,
              item.pricePer1000Snapshot !== null
                ? `Harga: ${fmtRupiah(item.pricePer1000Snapshot)} / 1.000`
                : 'Harga: Belum ditetapkan',
              '',
              item.subtotal !== null
                ? `Subtotal: ${fmtRupiah(item.subtotal)}`
                : 'Subtotal: Belum Valid (Membutuhkan Pemeriksaan)',
            ]
            return lines.join('\n')
          })
          .join('\n\n')
      : '-'

  return [
    `Yth. Bapak/Ibu ${invoice.customerName},`,
    '',
    'Berikut laporan seluruh pekerjaan dan tagihan jasa pond HOMYPACK.',
    '',
    `PERIODE: ${fmtPeriodDateId(invoice.periodStart)} - ${fmtPeriodDateId(invoice.periodEnd)}`,
    '',
    'DETAIL PEKERJAAN:',
    '',
    productionDetails,
    '',
    'RINGKASAN PRODUKSI:',
    `- Total pekerjaan: ${fmtCount(invoice.totalJobs)}`,
    `- Total lembar: ${fmtCount(invoice.totalQuantity)}`,
    `- Total hasil pond: ${fmtCount(invoice.totalOutput)}`,
    `- Selesai: ${fmtCount(invoice.completedJobs)}`,
    `- Sedang dikerjakan: ${fmtCount(invoice.processingJobs)}`,
    `- Belum dikerjakan: ${fmtCount(invoice.pendingJobs)}`,
    '',
    'RINCIAN BIAYA:',
    '',
    invoiceDetails,
    '',
    `TOTAL TAGIHAN: ${fmtRupiah(invoice.totalInvoice)}`,
    '',
    `NOMOR INVOICE: ${invoice.invoiceNumber}`,
    '',
    'Terima kasih telah menggunakan jasa pond HOMYPACK.',
    '',
    'Salam,',
    'HOMYPACK',
  ].join('\n')
}

export interface GenerateInvoicesInput {
  customers: Customer[]
  productions: PondProduction[]
  periodStart: string
  periodEnd: string
  existingInvoices: WeeklyInvoice[]
  actorId: string
  actorName: string
  actorRole: Role | 'system'
  nowIso?: string
  regenerateNeedsReview?: boolean
  onlyCustomerId?: string
}

export interface GenerateInvoicesOutput {
  upsertedInvoices: WeeklyInvoice[]
  skippedExistingPeriodKeys: string[]
  notifications: AdminNotification[]
  auditLogs: BillingAuditLog[]
  billedProductionLinks: Array<{ productionId: string; invoiceId: string; periodKey: string }>
}

/**
 * Menghasilkan invoice mingguan per customer luar menggunakan pondPricing engine.
 * - Mengambil SEMUA status pekerjaan dalam periode Senin–Sabtu
 * - Setiap item dibulatkan ke atas per 1.000 lembar secara terpisah sebelum dijumlahkan
 * - Harga dan dasar tagihan disimpan sebagai snapshot pada invoice
 */
export function generateWeeklyInvoices(input: GenerateInvoicesInput): GenerateInvoicesOutput {
  const now = input.nowIso ?? new Date().toISOString()
  const { startMs, endMs } = parsePeriodBoundsWib(input.periodStart, input.periodEnd)

  const externalCustomers = input.customers.filter(
    (c) =>
      c.type === 'external' &&
      c.status !== 'inactive' &&
      (!input.onlyCustomerId || c.id === input.onlyCustomerId),
  )

  const customerById = new Map<string, Customer>(externalCustomers.map((c) => [c.id, c]))
  const customerByName = new Map<string, Customer>(
    externalCustomers.map((c) => [(c.customerName || c.name).trim().toLowerCase(), c]),
  )

  const existingByPeriodKey = new Map<string, WeeklyInvoice>(
    input.existingInvoices.map((inv) => [inv.periodKey, inv]),
  )

  const jobsByCustomer = new Map<string, PondProduction[]>()
  for (const job of input.productions) {
    if (job.customerType !== 'external') continue
    const t = new Date(job.startTime).getTime()
    if (!Number.isFinite(t) || t < startMs || t > endMs) continue

    const resolved =
      (job.customerId ? customerById.get(job.customerId) : undefined) ??
      customerByName.get(job.customerName.trim().toLowerCase())

    if (!resolved) continue
    const targetPeriodKey = buildPeriodKey(resolved.id, input.periodStart, input.periodEnd)
    if (job.billedPeriodKey && job.billedPeriodKey !== targetPeriodKey) continue

    const list = jobsByCustomer.get(resolved.id) ?? []
    list.push(job)
    jobsByCustomer.set(resolved.id, list)
  }

  const upsertedInvoices: WeeklyInvoice[] = []
  const skippedExistingPeriodKeys: string[] = []
  const notifications: AdminNotification[] = []
  const auditLogs: BillingAuditLog[] = []
  const billedProductionLinks: Array<{ productionId: string; invoiceId: string; periodKey: string }> = []

  for (const [customerId, jobs] of jobsByCustomer.entries()) {
    if (!jobs.length) continue
    const customer = customerById.get(customerId)
    if (!customer) continue

    const periodKey = buildPeriodKey(customerId, input.periodStart, input.periodEnd)
    const existing = existingByPeriodKey.get(periodKey)

    if (
      existing &&
      (existing.deletedAt || !existing.needsReview || !input.regenerateNeedsReview)
    ) {
      skippedExistingPeriodKeys.push(periodKey)
      continue
    }

    const sortedJobs = [...jobs].sort((a, b) => a.startTime.localeCompare(b.startTime))
    const validPrice = isValidPricePer1000(customer.pricePer1000)
    const pricePer1000Snapshot = validPrice ? Number(customer.pricePer1000) : null

    const items: WeeklyInvoiceItem[] = sortedJobs.map((job) => {
      const sheetQty = Number(job.sheetQuantity || 0)
      const up = Number(job.upCount || 0)
      const totalOutput = Math.max(0, Math.round(sheetQty * up))
      const calc = calculatePondJobCost({
        topLength: job.topLength,
        topWidth: job.topWidth,
        bottomLength: job.bottomLength,
        bottomWidth: job.bottomWidth,
        quantity: sheetQty,
        pricePer1000: pricePer1000Snapshot,
      })

      return {
        productionId: job.id,
        productName: job.productName,
        startTime: job.startTime,
        status: job.status,
        statusLabel: STATUS_LABEL[job.status] ?? job.status,
        topLength: Number(job.topLength || 0),
        topWidth: Number(job.topWidth || 0),
        bottomLength: Number(job.bottomLength || 0),
        bottomWidth: Number(job.bottomWidth || 0),
        sheetQuantity: sheetQty,
        upCount: up,
        totalOutput,
        pondMultiplier: calc.multiplier,
        totalPondCount: calc.totalPondCount,
        billingQuantity: calc.billingQuantity,
        pricePer1000Snapshot,
        subtotal: calc.totalPrice,
      }
    })

    const totalJobs = items.length
    const totalQuantity = items.reduce((sum, it) => sum + it.sheetQuantity, 0)
    const totalOutput = items.reduce((sum, it) => sum + it.totalOutput, 0)
    const totalPondCount = items.reduce((sum, it) => sum + it.totalPondCount, 0)
    const totalBillingQuantity = items.reduce((sum, it) => sum + it.billingQuantity, 0)
    const completedJobs = items.filter((it) => it.status === 'completed').length
    const processingJobs = items.filter((it) => it.status === 'in_progress').length
    const pendingJobs = items.filter((it) => it.status === 'pending').length
    const cancelledJobs = items.filter((it) => it.status === 'cancelled').length

    const totalInvoice = sumRoundedJobSubtotals(items)
    const allItemsValid = validPrice && totalInvoice !== null

    const customerDisplayName = customer.customerName || customer.name
    const invoiceNumber =
      existing?.invoiceNumber ??
      buildInvoiceNumber(customerId, input.periodStart, {
        customerName: customerDisplayName,
        customerPhone: customer.phone,
      })
    const needsReview = !allItemsValid
    const reviewReason = !validPrice
      ? `Harga jasa pond per 1.000 lembar untuk "${customerDisplayName}" belum ditetapkan. Lengkapi harga di menu Harga Jasa Per Customer lalu buat ulang invoice.`
      : needsReview
        ? `Ada pekerjaan "${customerDisplayName}" dengan ukuran atau jumlah lembar tidak valid.`
        : null

    const whatsappMessage = formatWhatsappInvoiceMessage({
      customerName: customerDisplayName,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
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

    const invoice: WeeklyInvoice = {
      id: periodKey,
      periodKey,
      invoiceNumber,
      customerId,
      customerName: customerDisplayName,
      companyName: customer.companyName || customer.company || '',
      customerPhone: customer.phone ?? '',
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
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
      ...(existing?.paidAmount !== undefined ? { paidAmount: existing.paidAmount } : {}),
      paymentNote: existing?.paymentNote ?? '',
      paymentUpdatedAt: existing?.paymentUpdatedAt ?? null,
      whatsappStatus: existing?.whatsappStatus ?? 'waiting',
      whatsappMessage,
      whatsappSentAt: existing?.whatsappSentAt ?? null,
      lastApiResponse: existing?.lastApiResponse ?? null,
      publicAccessToken: existing?.publicAccessToken || generatePublicInvoiceToken(),
      deliveryComponents: createInitialDeliveryComponents(existing?.deliveryComponents),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      createdBy: existing?.createdBy ?? input.actorId,
      updatedBy: input.actorId,
    }

    upsertedInvoices.push(invoice)

    if (allItemsValid) {
      for (const job of sortedJobs) {
        billedProductionLinks.push({
          productionId: job.id,
          invoiceId: invoice.id,
          periodKey,
        })
      }
    } else {
      notifications.push({
        id: `notif_${periodKey}`,
        type: 'missing_price',
        customerId,
        customerName: customerDisplayName,
        periodKey,
        title: `Harga belum lengkap: ${customerDisplayName}`,
        message: `${totalJobs} pekerjaan (${fmtCount(totalPondCount)} hitungan pond) membutuhkan pemeriksaan sebelum invoice dikirim.`,
        resolved: false,
        createdAt: now,
        resolvedAt: null,
      })
    }

    auditLogs.push({
      id: `baudit_${periodKey}_${existing ? 'regen' : 'create'}_${Date.now().toString(36)}`,
      invoiceId: invoice.id,
      periodKey,
      customerId,
      customerName: customerDisplayName,
      action: existing ? 'regenerate' : 'create',
      changedBy: input.actorId,
      changedByName: input.actorName,
      changedByRole: input.actorRole,
      changedAt: now,
      previousData: existing
        ? {
            totalInvoice: existing.totalInvoice,
            needsReview: existing.needsReview,
            pricePer1000Snapshot: existing.pricePer1000Snapshot,
          }
        : null,
      updatedData: {
        totalInvoice: invoice.totalInvoice,
        needsReview: invoice.needsReview,
        pricePer1000Snapshot: invoice.pricePer1000Snapshot,
        totalJobs: invoice.totalJobs,
        totalPondCount: invoice.totalPondCount,
        totalBillingQuantity: invoice.totalBillingQuantity,
      },
      note: existing
        ? 'Invoice dibuat ulang setelah pemeriksaan harga'
        : allItemsValid
          ? 'Invoice mingguan dibuat otomatis (per 1.000 lembar)'
          : 'Invoice ditandai membutuhkan pemeriksaan (harga belum valid)',
    })
  }

  return {
    upsertedInvoices,
    skippedExistingPeriodKeys,
    notifications,
    auditLogs,
    billedProductionLinks,
  }
}

export interface SimulationTestResult {
  passed: boolean
  checks: Array<{ label: string; expected: string; actual: string; ok: boolean }>
  invoices: WeeklyInvoice[]
  duplicateRunSkippedCount: number
}

/**
 * Simulasi Pengujian Wajib:
 * 1. Menguji seluruh 6 skenario tabel (Bagian E, harga Rp100.000 / 1.000 lembar)
 * 2. Menguji normalisasi orientasi (12×20 vs 20×12 -> pengali 1×)
 * 3. Menguji pembulatan per item secara terpisah sebelum penjumlahan subtotal
 * 4. Menguji Customer A & B terpisah, seluruh status tercatat, dan anti-duplikasi
 */
export function runMandatoryBillingSimulation(): SimulationTestResult {
  const periodStart = '2026-12-21'
  const periodEnd = '2026-12-26'
  const now = '2026-12-26T21:00:00.000+07:00'

  const simCustomers: Customer[] = [
    {
      id: 'sim-cust-a',
      customerId: 'sim-cust-a',
      name: 'Customer A',
      customerName: 'Customer A',
      type: 'external',
      company: 'PT Customer A',
      companyName: 'PT Customer A',
      phone: '081200000001',
      status: 'active',
      pricePer1000: 100000,
      effectiveDate: '2026-12-01',
    },
    {
      id: 'sim-cust-b',
      customerId: 'sim-cust-b',
      name: 'Customer B',
      customerName: 'Customer B',
      type: 'external',
      company: 'CV Customer B',
      companyName: 'CV Customer B',
      phone: '081200000002',
      status: 'active',
      pricePer1000: 150000,
      effectiveDate: '2026-12-01',
    },
  ]

  const simProductions: PondProduction[] = [
    {
      id: 'sim-job-a1',
      employeeId: 'emp-andi',
      employeeName: 'Andi Pratama',
      productName: 'Dus Makanan (Sama 12×20)',
      customerId: 'sim-cust-a',
      customerName: 'Customer A',
      customerType: 'external',
      topLength: 12,
      topWidth: 20,
      bottomLength: 12,
      bottomWidth: 20,
      upCount: 1,
      sheetQuantity: 600,
      estimatedOutput: 600,
      actualOutput: 590,
      rejectQuantity: 10,
      startTime: '2026-12-22T09:00:00.000+07:00',
      endTime: '2026-12-22T12:00:00.000+07:00',
      status: 'completed',
      notes: '',
      createdBy: 'emp-andi',
      updatedBy: 'emp-andi',
      createdAt: '2026-12-22T09:00:00.000+07:00',
      updatedAt: '2026-12-22T12:00:00.000+07:00',
    },
    {
      id: 'sim-job-a2',
      employeeId: 'emp-budi',
      employeeName: 'Budi Santoso',
      productName: 'Dus Makanan (Beda 12×20 vs 14×22)',
      customerId: 'sim-cust-a',
      customerName: 'Customer A',
      customerType: 'external',
      topLength: 12,
      topWidth: 20,
      bottomLength: 14,
      bottomWidth: 22,
      upCount: 2,
      sheetQuantity: 600,
      estimatedOutput: 1200,
      actualOutput: 0,
      rejectQuantity: 0,
      startTime: '2026-12-24T10:00:00.000+07:00',
      endTime: null,
      status: 'in_progress',
      notes: '',
      createdBy: 'emp-budi',
      updatedBy: 'emp-budi',
      createdAt: '2026-12-24T10:00:00.000+07:00',
      updatedAt: '2026-12-24T10:00:00.000+07:00',
    },
    {
      id: 'sim-job-b1',
      employeeId: 'emp-sari',
      employeeName: 'Sari Wulandari',
      productName: 'Box Kue (Orientasi 12×20 vs 20×12)',
      customerId: 'sim-cust-b',
      customerName: 'Customer B',
      customerType: 'external',
      topLength: 12,
      topWidth: 20,
      bottomLength: 20,
      bottomWidth: 12,
      upCount: 2,
      sheetQuantity: 1500,
      estimatedOutput: 3000,
      actualOutput: 0,
      rejectQuantity: 0,
      startTime: '2026-12-25T13:00:00.000+07:00',
      endTime: null,
      status: 'pending',
      notes: '',
      createdBy: 'emp-sari',
      updatedBy: 'emp-sari',
      createdAt: '2026-12-25T13:00:00.000+07:00',
      updatedAt: '2026-12-25T13:00:00.000+07:00',
    },
  ]

  const run1 = generateWeeklyInvoices({
    customers: simCustomers,
    productions: simProductions,
    periodStart,
    periodEnd,
    existingInvoices: [],
    actorId: 'sim-runner',
    actorName: 'Simulasi Pengujian Wajib',
    actorRole: 'system',
    nowIso: now,
  })

  const run2 = generateWeeklyInvoices({
    customers: simCustomers,
    productions: simProductions,
    periodStart,
    periodEnd,
    existingInvoices: run1.upsertedInvoices,
    actorId: 'sim-runner',
    actorName: 'Simulasi Pengujian Wajib',
    actorRole: 'system',
    nowIso: now,
  })

  const invA = run1.upsertedInvoices.find((i) => i.customerId === 'sim-cust-a')
  const invB = run1.upsertedInvoices.find((i) => i.customerId === 'sim-cust-b')

  // Tabel 6 skenario wajib (harga simulasi Rp100.000 / 1.000)
  const tableScenarios = [
    { top: [12, 20], bot: [12, 20], qty: 600, expCount: 600, expBill: 1000, expCost: 100000 },
    { top: [12, 20], bot: [14, 22], qty: 600, expCount: 1200, expBill: 2000, expCost: 200000 },
    { top: [12, 20], bot: [12, 20], qty: 1000, expCount: 1000, expBill: 1000, expCost: 100000 },
    { top: [12, 20], bot: [14, 22], qty: 1000, expCount: 2000, expBill: 2000, expCost: 200000 },
    { top: [12, 20], bot: [12, 20], qty: 1500, expCount: 1500, expBill: 2000, expCost: 200000 },
    { top: [12, 20], bot: [14, 22], qty: 1500, expCount: 3000, expBill: 3000, expCost: 300000 },
  ].map((s) => {
    const r = calculatePondJobCost({
      topLength: s.top[0],
      topWidth: s.top[1],
      bottomLength: s.bot[0],
      bottomWidth: s.bot[1],
      quantity: s.qty,
      pricePer1000: 100000,
    })
    return {
      ok:
        r.totalPondCount === s.expCount &&
        r.billingQuantity === s.expBill &&
        r.totalPrice === s.expCost,
      actual: `${r.totalPondCount}/${r.billingQuantity}/${r.totalPrice}`,
    }
  })

  const checks = [
    {
      label: '6 skenario tabel Bagian E (Rp100.000/1.000)',
      expected: '6/6 skenario tepat',
      actual: `${tableScenarios.filter((t) => t.ok).length}/6 lulus`,
      ok: tableScenarios.every((t) => t.ok),
    },
    {
      label: 'Customer A: Pembulatan per item (600→1.000 + 1.200→2.000) @ Rp100.000',
      expected: '3.000 tagihan · Rp300.000',
      actual: `${fmtCount(invA?.totalBillingQuantity ?? 0)} tagihan · ${fmtRupiah(invA?.totalInvoice)}`,
      ok: invA?.totalBillingQuantity === 3000 && invA?.totalInvoice === 300000,
    },
    {
      label: 'Customer B: Orientasi sama (12×20 == 20×12), 1.500→2.000 @ Rp150.000',
      expected: '1× pond · 2.000 tagihan · Rp300.000',
      actual: `${invB?.items[0]?.pondMultiplier ?? 0}× pond · ${fmtCount(invB?.totalBillingQuantity ?? 0)} tagihan · ${fmtRupiah(invB?.totalInvoice)}`,
      ok:
        invB?.items[0]?.pondMultiplier === 1 &&
        invB?.totalBillingQuantity === 2000 &&
        invB?.totalInvoice === 300000,
    },
    {
      label: 'Invoice Customer A dan B terpisah + semua status tercatat',
      expected: '2 invoice · completed=1, in_progress=1, pending=1',
      actual: `${run1.upsertedInvoices.length} invoice · c=${invA?.completedJobs ?? 0}, p=${invA?.processingJobs ?? 0}, w=${invB?.pendingJobs ?? 0}`,
      ok:
        run1.upsertedInvoices.length === 2 &&
        invA?.completedJobs === 1 &&
        invA?.processingJobs === 1 &&
        invB?.pendingJobs === 1,
    },
    {
      label: 'Pencegahan duplikasi saat scheduler jalan 2×',
      expected: '0 invoice baru, 2 dilewati',
      actual: `${run2.upsertedInvoices.length} invoice baru, ${run2.skippedExistingPeriodKeys.length} dilewati`,
      ok: run2.upsertedInvoices.length === 0 && run2.skippedExistingPeriodKeys.length === 2,
    },
  ]

  return {
    passed: checks.every((c) => c.ok),
    checks,
    invoices: run1.upsertedInvoices,
    duplicateRunSkippedCount: run2.skippedExistingPeriodKeys.length,
  }
}

export interface EditableInvoicePatch {
  invoiceNumber: string
  customerName: string
  companyName?: string
  customerPhone: string
  periodStart: string
  periodEnd: string
  pricePer1000Snapshot: number | null
  manualTotalOverride?: number | null
  items: WeeklyInvoiceItem[]
}

/**
 * Menghitung ulang ringkasan, total tagihan, dan pesan WhatsApp saat Owner/Admin
 * mengedit detail pekerjaan, jumlah LC, harga, atau total tagihan invoice.
 */
export function rebuildEditedInvoice(
  current: WeeklyInvoice,
  patch: EditableInvoicePatch,
  actorId: string,
  nowIso: string = new Date().toISOString(),
): WeeklyInvoice {
  const cleanItems: WeeklyInvoiceItem[] = patch.items.map((raw) => {
    const sheetQuantity = Math.max(1, Math.round(Number(raw.sheetQuantity || 0)))
    const upCount = Math.max(1, Math.round(Number(raw.upCount || 1)))
    const pondMultiplier: 1 | 2 = raw.pondMultiplier === 2 ? 2 : 1
    const totalPondCount = Math.max(0, Math.round(Number(raw.totalPondCount || 0)))
    const billingQuantity = Math.max(0, Math.round(Number(raw.billingQuantity || 0)))
    const itemPrice =
      raw.pricePer1000Snapshot !== null &&
      raw.pricePer1000Snapshot !== undefined &&
      Number.isFinite(Number(raw.pricePer1000Snapshot)) &&
      Number(raw.pricePer1000Snapshot) > 0
        ? Number(raw.pricePer1000Snapshot)
        : null
    const subtotal =
      raw.subtotal !== null &&
      raw.subtotal !== undefined &&
      Number.isFinite(Number(raw.subtotal)) &&
      Number(raw.subtotal) >= 0
        ? Math.round(Number(raw.subtotal))
        : itemPrice !== null
          ? Math.round((billingQuantity / 1000) * itemPrice)
          : null

    return {
      ...raw,
      productName: raw.productName.trim() || 'Pekerjaan Pond',
      statusLabel: STATUS_LABEL[raw.status] ?? raw.statusLabel ?? raw.status,
      topLength: Number(raw.topLength || 0),
      topWidth: Number(raw.topWidth || 0),
      bottomLength: Number(raw.bottomLength || 0),
      bottomWidth: Number(raw.bottomWidth || 0),
      sheetQuantity,
      upCount,
      totalOutput: sheetQuantity * upCount,
      pondMultiplier,
      totalPondCount,
      billingQuantity,
      pricePer1000Snapshot: itemPrice,
      subtotal,
    }
  })

  const totalJobs = cleanItems.length
  const totalQuantity = cleanItems.reduce((sum, it) => sum + it.sheetQuantity, 0)
  const totalOutput = cleanItems.reduce((sum, it) => sum + it.totalOutput, 0)
  const totalPondCount = cleanItems.reduce((sum, it) => sum + it.totalPondCount, 0)
  const totalBillingQuantity = cleanItems.reduce((sum, it) => sum + it.billingQuantity, 0)
  const completedJobs = cleanItems.filter((it) => it.status === 'completed').length
  const processingJobs = cleanItems.filter((it) => it.status === 'in_progress').length
  const pendingJobs = cleanItems.filter((it) => it.status === 'pending').length
  const cancelledJobs = cleanItems.filter((it) => it.status === 'cancelled').length

  const computedSum =
    cleanItems.length > 0 && cleanItems.every((it) => it.subtotal !== null)
      ? cleanItems.reduce((sum, it) => sum + (it.subtotal ?? 0), 0)
      : null

  const totalInvoice =
    patch.manualTotalOverride !== undefined &&
    patch.manualTotalOverride !== null &&
    Number.isFinite(Number(patch.manualTotalOverride)) &&
    Number(patch.manualTotalOverride) >= 0
      ? Math.round(Number(patch.manualTotalOverride))
      : computedSum

  const headerPrice =
    patch.pricePer1000Snapshot !== null &&
    Number.isFinite(Number(patch.pricePer1000Snapshot)) &&
    Number(patch.pricePer1000Snapshot) > 0
      ? Number(patch.pricePer1000Snapshot)
      : cleanItems.find((i) => i.pricePer1000Snapshot !== null)?.pricePer1000Snapshot ?? null

  const hasValidPrice = totalInvoice !== null && cleanItems.length > 0
  const needsReview = !hasValidPrice

  const whatsappMessage = formatWhatsappInvoiceMessage({
    customerName: patch.customerName.trim() || current.customerName,
    periodStart: patch.periodStart,
    periodEnd: patch.periodEnd,
    items: cleanItems,
    totalJobs,
    totalQuantity,
    totalOutput,
    completedJobs,
    processingJobs,
    pendingJobs,
    hasValidPrice,
    totalInvoice,
    invoiceNumber: patch.invoiceNumber.trim() || current.invoiceNumber,
  })

  return {
    ...current,
    invoiceNumber: patch.invoiceNumber.trim() || current.invoiceNumber,
    customerName: patch.customerName.trim() || current.customerName,
    companyName: (patch.companyName ?? '').trim(),
    customerPhone: patch.customerPhone.trim(),
    periodStart: patch.periodStart,
    periodEnd: patch.periodEnd,
    items: cleanItems,
    totalJobs,
    totalQuantity,
    totalOutput,
    totalPondCount,
    totalBillingQuantity,
    completedJobs,
    processingJobs,
    pendingJobs,
    cancelledJobs,
    pricePer1000Snapshot: headerPrice,
    hasValidPrice,
    needsReview,
    reviewReason: needsReview
      ? 'Harga atau subtotal item belum lengkap.'
      : null,
    totalInvoice,
    whatsappMessage,
    updatedAt: nowIso,
    updatedBy: actorId,
  }
}
