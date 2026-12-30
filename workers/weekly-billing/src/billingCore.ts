import { isValidPricePer1000 } from './pondPricing.ts'

export type ProductionStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled'
export type PaymentStatus = 'unpaid' | 'dp' | 'paid'
export type WhatsappStatus = 'waiting' | 'sent' | 'failed'

export const STATUS_LABEL: Record<ProductionStatus, string> = {
  pending: 'Belum Dikerjakan',
  in_progress: 'Sedang Dikerjakan',
  completed: 'Selesai',
  cancelled: 'Dibatalkan',
}

const WIB_OFFSET_MS = 7 * 3_600_000
const DAY_MS = 86_400_000
const MONTHS_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
]

export interface CustomerRecord {
  id: string
  customerId: string
  customerName: string
  companyName?: string
  type: 'internal' | 'external'
  phone?: string
  status: 'active' | 'inactive'
  pricePer1000?: number | null
  effectiveDate?: string | null
}

export interface ProductionRecord {
  id: string
  productName: string
  customerId?: string
  customerName: string
  customerType: 'internal' | 'external'
  topLength: number
  topWidth: number
  bottomLength: number
  bottomWidth: number
  upCount: number
  sheetQuantity: number
  startTime: string
  status: ProductionStatus
  billedPeriodKey?: string | null
}

export interface WeeklyInvoiceItem {
  productionId: string
  productName: string
  startTime: string
  status: ProductionStatus
  statusLabel: string
  topLength: number
  topWidth: number
  bottomLength: number
  bottomWidth: number
  sheetQuantity: number
  upCount: number
  totalOutput: number
  pondMultiplier: 1 | 2
  totalPondCount: number
  billingQuantity: number
  pricePer1000Snapshot: number | null
  subtotal: number | null
}

export type InvoiceDeliveryComponent = 'text' | 'pdf' | 'link'

export interface DeliveryComponentStatus {
  status: WhatsappStatus
  sentAt?: string | null
  error?: string | null
  apiResponse?: string | null
}

export interface InvoiceDeliveryComponents {
  text: DeliveryComponentStatus
  pdf: DeliveryComponentStatus
  link: DeliveryComponentStatus
}

export interface WeeklyInvoiceRecord {
  id: string
  periodKey: string
  invoiceNumber: string
  customerId: string
  customerName: string
  companyName?: string
  customerPhone: string
  periodStart: string
  periodEnd: string
  timezone: 'Asia/Jakarta'
  items: WeeklyInvoiceItem[]
  totalJobs: number
  totalQuantity: number
  totalOutput: number
  totalPondCount: number
  totalBillingQuantity: number
  completedJobs: number
  processingJobs: number
  pendingJobs: number
  cancelledJobs: number
  hasValidPrice: boolean
  needsReview: boolean
  reviewReason?: string | null
  pricePer1000Snapshot: number | null
  totalInvoice: number | null
  paymentStatus: PaymentStatus
  whatsappStatus: WhatsappStatus
  whatsappMessage: string
  publicAccessToken?: string
  deliveryComponents?: InvoiceDeliveryComponents
  deletedAt?: string | null
  createdAt: string
  updatedAt: string
  createdBy: string
  updatedBy: string
}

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

function toWibYmd(utcMs: number): string {
  const d = new Date(utcMs + WIB_OFFSET_MS)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function fmtPeriodDateId(ymd: string): string {
  const parts = ymd.split('-').map(Number)
  if (parts.length !== 3 || parts.some((x) => !Number.isFinite(x))) return ymd
  const [y, m, d] = parts
  return `${String(d).padStart(2, '0')} ${MONTHS_ID[(m - 1) % 12]} ${y}`
}

export function parsePeriodBoundsWib(periodStart: string, periodEnd: string) {
  return {
    startMs: new Date(`${periodStart}T00:00:00.000+07:00`).getTime(),
    endMs: new Date(`${periodEnd}T23:59:59.999+07:00`).getTime(),
  }
}

export function getJakartaWeekPeriod(refDate: Date = new Date()) {
  const wib = new Date(refDate.getTime() + WIB_OFFSET_MS)
  const dow = wib.getUTCDay()
  const daysSinceMonday = dow === 0 ? 6 : dow - 1
  const wibMidnightMs = Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate())
  const mondayWibMs = wibMidnightMs - daysSinceMonday * DAY_MS
  const saturdayWibMs = mondayWibMs + 5 * DAY_MS
  const periodStart = toWibYmd(mondayWibMs - WIB_OFFSET_MS)
  const periodEnd = toWibYmd(saturdayWibMs - WIB_OFFSET_MS)
  return { periodStart, periodEnd, ...parsePeriodBoundsWib(periodStart, periodEnd) }
}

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

export function formatWhatsappInvoiceMessage(inv: {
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
  const productionDetails = inv.items
    .map(
      (item, idx) =>
        `${idx + 1}. ${item.productName} | Atas ${item.topLength}×${item.topWidth} cm · Bawah ${item.bottomLength}×${item.bottomWidth} cm | ${fmtCount(item.sheetQuantity)} lbr (${item.pondMultiplier}× pond = ${fmtCount(item.totalPondCount)} hitungan) | Status: ${item.statusLabel}`,
    )
    .join('\n')

  const invoiceDetails = inv.items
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

  return [
    `Yth. Bapak/Ibu ${inv.customerName},`,
    '',
    'Berikut laporan seluruh pekerjaan dan tagihan jasa pond HOMYPACK.',
    '',
    `PERIODE: ${fmtPeriodDateId(inv.periodStart)} - ${fmtPeriodDateId(inv.periodEnd)}`,
    '',
    'DETAIL PEKERJAAN:',
    '',
    productionDetails || '-',
    '',
    'RINGKASAN PRODUKSI:',
    `- Total pekerjaan: ${fmtCount(inv.totalJobs)}`,
    `- Total lembar: ${fmtCount(inv.totalQuantity)}`,
    `- Total hasil pond: ${fmtCount(inv.totalOutput)}`,
    `- Selesai: ${fmtCount(inv.completedJobs)}`,
    `- Sedang dikerjakan: ${fmtCount(inv.processingJobs)}`,
    `- Belum dikerjakan: ${fmtCount(inv.pendingJobs)}`,
    '',
    'RINCIAN BIAYA:',
    '',
    invoiceDetails || '-',
    '',
    `TOTAL TAGIHAN: ${fmtRupiah(inv.totalInvoice)}`,
    '',
    `NOMOR INVOICE: ${inv.invoiceNumber}`,
    '',
    'Terima kasih telah menggunakan jasa pond HOMYPACK.',
    '',
    'Salam,',
    'HOMYPACK',
  ].join('\n')
}

export function generatePublicInvoiceToken(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

export function normalizeDeliveryComponents(
  raw?: Partial<InvoiceDeliveryComponents> | null,
): InvoiceDeliveryComponents {
  const norm = (c?: Partial<DeliveryComponentStatus> | null): DeliveryComponentStatus => ({
    status: c?.status === 'sent' || c?.status === 'failed' ? c.status : 'waiting',
    sentAt: c?.sentAt ?? null,
    error: c?.error ?? null,
    apiResponse: c?.apiResponse ?? null,
  })
  return {
    text: norm(raw?.text),
    pdf: norm(raw?.pdf),
    link: norm(raw?.link),
  }
}

export function computeOverallWhatsappStatus(c: InvoiceDeliveryComponents): WhatsappStatus {
  if (c.text.status === 'sent' && c.pdf.status === 'sent' && c.link.status === 'sent') {
    return 'sent'
  }
  if (c.text.status === 'failed' || c.pdf.status === 'failed' || c.link.status === 'failed') {
    return 'failed'
  }
  return 'waiting'
}

export function buildPublicInvoiceUrl(
  appPublicUrl: string,
  invoiceId: string,
  publicAccessToken: string,
): string {
  const cleanBase = String(appPublicUrl || 'https://affiliate-kpi-7fc41.web.app').replace(/\/+$/, '')
  return `${cleanBase}/invoice/${encodeURIComponent(invoiceId)}?token=${encodeURIComponent(publicAccessToken)}`
}

export function formatWhatsappLinkMessage(params: {
  customerName: string
  invoiceNumber: string
  periodStart: string
  periodEnd: string
  url: string
}): string {
  return [
    `Yth. Bapak/Ibu ${params.customerName},`,
    '',
    `Berikut link invoice online HOMYPACK (${params.invoiceNumber}) periode ${fmtPeriodDateId(params.periodStart)} - ${fmtPeriodDateId(params.periodEnd)}:`,
    params.url,
    '',
    'Link di atas dapat langsung dibuka di HP tanpa perlu login untuk melihat rincian pekerjaan, status pembayaran, dan mengunduh file PDF.',
    '',
    'Terima kasih,',
    'HOMYPACK',
  ].join('\n')
}

export type BillingScheduleDay =
  | 'daily'
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday'

const WIB_WEEKDAYS: Array<Exclude<BillingScheduleDay, 'daily'>> = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
]

export function normalizeScheduleDay(raw: unknown): BillingScheduleDay {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'daily' || (WIB_WEEKDAYS as string[]).includes(s)) {
    return s as BillingScheduleDay
  }
  return 'saturday'
}

export function normalizeScheduleHourWib(raw: unknown): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw ?? '').trim())
  if (!m) return '21:00'
  const h = Number(m[1])
  const min = Number(m[2])
  if (!Number.isInteger(h) || h < 0 || h > 23) return '21:00'
  if (!Number.isInteger(min) || min < 0 || min > 59) return '21:00'
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

export function getJakartaNowParts(nowMs: number = Date.now()) {
  const wib = new Date(nowMs + WIB_OFFSET_MS)
  const weekday = WIB_WEEKDAYS[wib.getUTCDay()]
  const ymd = toWibYmd(nowMs)
  const hour = wib.getUTCHours()
  const minute = wib.getUTCMinutes()
  const hhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  return {
    ymd,
    weekday,
    hour,
    minute,
    hhmm,
    totalMinutes: hour * 60 + minute,
  }
}

export function shouldRunAtSchedule(
  settings: {
    scheduleDay?: unknown
    scheduleHourWib?: unknown
    lastScheduledRunKey?: unknown
  },
  nowMs: number = Date.now(),
) {
  const targetDay = normalizeScheduleDay(settings.scheduleDay)
  const targetHhmm = normalizeScheduleHourWib(settings.scheduleHourWib)
  const [th, tm] = targetHhmm.split(':').map(Number)
  const targetMin = th * 60 + tm
  const now = getJakartaNowParts(nowMs)
  const slotKey = `${now.ymd}_${targetDay}_${targetHhmm}`

  const dayMatches = targetDay === 'daily' || targetDay === now.weekday
  const windowMatches = now.totalMinutes >= targetMin && now.totalMinutes < targetMin + 15
  const alreadyRanThisSlot = String(settings.lastScheduledRunKey ?? '') === slotKey

  const due = dayMatches && windowMatches && !alreadyRanThisSlot
  let reason = 'Jadwal cocok dan siap dieksekusi.'
  if (!dayMatches) {
    reason = `Hari ini (${now.weekday}) bukan jadwal target (${targetDay}).`
  } else if (!windowMatches) {
    reason = `Jam WIB sekarang (${now.hhmm}) di luar jendela jadwal (${targetHhmm}–${String(Math.floor((targetMin + 14) / 60)).padStart(2, '0')}:${String((targetMin + 14) % 60).padStart(2, '0')}).`
  } else if (alreadyRanThisSlot) {
    reason = `Slot jadwal ${slotKey} sudah pernah dijalankan.`
  }

  return {
    due,
    reason,
    slotKey,
    currentYmd: now.ymd,
    currentDay: now.weekday,
    currentHhmm: now.hhmm,
    targetDay,
    targetHhmm,
  }
}
