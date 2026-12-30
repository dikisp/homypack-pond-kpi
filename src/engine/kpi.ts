/**
 * ENGINE KPI — HOMYPACK ERP · KPI Produksi Mesin Pond
 * Semua business logic perhitungan dipusatkan di sini (pure functions),
 * UI hanya menerima hasil. Mudah diuji & dipakai ulang modul ERP lain.
 *
 * Rumus resmi:
 *  - Estimasi hasil        = Jumlah lembar pond × Jumlah Up
 *  - Reject Rate (%)       = (Total Reject ÷ Total Hasil Aktual) × 100
 *  - Produktivitas per jam = Total Hasil Aktual ÷ Total Jam Kerja Produksi
 *
 * Catatan keadilan evaluasi:
 *  Tingkat kesulitan antar-pekerjaan TIDAK disamakan. Karena itu data
 *  jumlah Up, ukuran atas/bawah, dan durasi pengerjaan selalu disimpan,
 *  sehingga produktivitas/jam & rata-rata Up dapat dipakai Owner sebagai
 *  konteks sebelum menyimpulkan kinerja seorang operator.
 */
import { calculateTotalLC } from './pondPricing.ts'
import type {
  Employee,
  KpiSummary,
  KpiTarget,
  OperatorKpi,
  PondProduction,
} from './types.ts'

/* ------------------------------------------------------------------ */
/* Format & waktu                                                      */
/* ------------------------------------------------------------------ */

export const fmtNum = (n: number) =>
  new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(n || 0)

export const fmtPct = (n: number) =>
  `${(Number.isFinite(n) ? n : 0).toFixed(1).replace('.', ',')}%`

export const fmtHours = (h: number) =>
  `${(Number.isFinite(h) ? h : 0).toFixed(1).replace('.', ',')} jam`

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return (
    d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) +
    ' · ' +
    d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  )
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
}

/** Durasi kerja dalam jam (hanya jika start & end tersedia). */
export function durationHours(start: string, end: string | null): number {
  if (!end) return 0
  const diff = new Date(end).getTime() - new Date(start).getTime()
  return diff > 0 ? diff / 3_600_000 : 0
}

export function fmtDuration(start: string, end: string | null): string {
  const h = durationHours(start, end)
  if (!h) return '—'
  if (h < 1) return `${Math.round(h * 60)} menit`
  const jam = Math.floor(h)
  const menit = Math.round((h - jam) * 60)
  return menit ? `${jam} jam ${menit} mnt` : `${jam} jam`
}

/* ------------------------------------------------------------------ */
/* Perhitungan inti                                                    */
/* ------------------------------------------------------------------ */

/** Estimasi hasil produksi satu pekerjaan. */
export const calcEstimated = (sheetQuantity: number, upCount: number) =>
  Math.max(0, Math.round((sheetQuantity || 0) * (upCount || 0)))

/** Reject rate satu pekerjaan (%) — basis hasil aktual sesuai spesifikasi. */
export function calcRejectRate(reject: number, actual: number): number {
  if (!actual || actual <= 0) return 0
  return (reject / actual) * 100
}

/** Kategori Up untuk rekap Dashboard KPI Owner. */
export function upBucket(upCount: number): '1' | '2' | '3+' {
  if (upCount <= 1) return '1'
  if (upCount === 2) return '2'
  return '3+'
}

/** Hasil untuk KPI: aktual bila sudah diisi, selain itu estimasi (untuk baris selesai tanpa aktual). */
export const effectiveActual = (p: PondProduction) =>
  p.actualOutput > 0 ? p.actualOutput : p.status === 'completed' ? p.estimatedOutput : 0

/** Total LC dihitung konsisten berdasarkan ukuran atas & bawah (12×20 == 20×12 → 1×, beda → 2×). */
export function effectiveLcDetails(p: PondProduction) {
  return calculateTotalLC(
    p.sheetQuantity || 0,
    p.topLength || 0,
    p.topWidth || 0,
    p.bottomLength || 0,
    p.bottomWidth || 0,
  )
}

export const effectiveTotalLC = (p: PondProduction) => effectiveLcDetails(p).totalLC

/* ------------------------------------------------------------------ */
/* Agregasi KPI                                                        */
/* ------------------------------------------------------------------ */

function baseAccumulator() {
  return {
    totalJobs: 0,
    totalSheets: 0,
    totalLC: 0,
    totalEstimated: 0,
    totalActual: 0,
    totalReject: 0,
    jobs1Up: 0,
    jobs2Up: 0,
    jobs3UpPlus: 0,
    totalWorkHours: 0,
    totalUpWeighted: 0, // untuk rata-rata Up terbobot lembar
  }
}

function accumulate(acc: ReturnType<typeof baseAccumulator>, p: PondProduction) {
  acc.totalJobs += 1
  acc.totalSheets += p.sheetQuantity || 0
  acc.totalLC += effectiveTotalLC(p)
  acc.totalEstimated += p.estimatedOutput || 0
  acc.totalActual += effectiveActual(p)
  acc.totalReject += p.rejectQuantity || 0
  const b = upBucket(p.upCount)
  if (b === '1') acc.jobs1Up += 1
  else if (b === '2') acc.jobs2Up += 1
  else acc.jobs3UpPlus += 1
  acc.totalWorkHours += durationHours(p.startTime, p.endTime)
  acc.totalUpWeighted += (p.upCount || 0) * (p.sheetQuantity || 0)
}

function finalize(
  acc: ReturnType<typeof baseAccumulator>,
  extra: { operatorCount: number },
): KpiSummary {
  return {
    operatorCount: extra.operatorCount,
    totalJobs: acc.totalJobs,
    totalSheets: acc.totalSheets,
    totalLC: acc.totalLC,
    totalEstimated: acc.totalEstimated,
    totalActual: acc.totalActual,
    totalReject: acc.totalReject,
    rejectRate: calcRejectRate(acc.totalReject, acc.totalActual),
    jobs1Up: acc.jobs1Up,
    jobs2Up: acc.jobs2Up,
    jobs3UpPlus: acc.jobs3UpPlus,
    totalWorkHours: acc.totalWorkHours,
    productivityPerHour:
      acc.totalWorkHours > 0 ? acc.totalActual / acc.totalWorkHours : 0,
    avgUp: acc.totalSheets > 0 ? acc.totalUpWeighted / acc.totalSheets : 0,
  }
}

/** Ringkasan KPI global / satu operator dari daftar produksi (yang sudah difilter). */
export function summarize(
  productions: PondProduction[],
  operatorCount: number,
): KpiSummary {
  const acc = baseAccumulator()
  productions.forEach((p) => accumulate(acc, p))
  return finalize(acc, { operatorCount })
}

/** Tabel perbandingan per operator — sumber Dashboard KPI & Laporan Kinerja. */
export function summarizePerOperator(
  productions: PondProduction[],
  employees: Employee[],
  targets: KpiTarget[],
): OperatorKpi[] {
  const map = new Map<string, ReturnType<typeof baseAccumulator>>()
  const nameById = new Map(employees.map((e) => [e.id, e]))

  productions.forEach((p) => {
    if (!map.has(p.employeeId)) map.set(p.employeeId, baseAccumulator())
    accumulate(map.get(p.employeeId)!, p)
  })

  const rows: OperatorKpi[] = [...map.entries()].map(([employeeId, acc]) => {
    const emp = nameById.get(employeeId)
    const s = finalize(acc, { operatorCount: 0 })
    const target =
      targets.find((t) => t.scope === employeeId) ??
      targets.find((t) => t.scope === 'global')
    const achievementPct =
      target && target.targetActualOutput > 0
        ? (s.totalActual / target.targetActualOutput) * 100
        : null
    return {
      employeeId,
      employeeName: emp?.name ?? productions.find((p) => p.employeeId === employeeId)?.employeeName ?? '—',
      role: emp?.role ?? 'operator',
      isActive: emp?.isActive ?? true,
      totalJobs: s.totalJobs,
      totalSheets: s.totalSheets,
      totalLC: s.totalLC,
      totalEstimated: s.totalEstimated,
      totalActual: s.totalActual,
      totalReject: s.totalReject,
      rejectRate: s.rejectRate,
      jobs1Up: s.jobs1Up,
      jobs2Up: s.jobs2Up,
      jobs3UpPlus: s.jobs3UpPlus,
      totalWorkHours: s.totalWorkHours,
      productivityPerHour: s.productivityPerHour,
      avgUp: s.avgUp,
      target,
      achievementPct,
    }
  })

  return rows.sort((a, b) => b.totalActual - a.totalActual)
}

/* ------------------------------------------------------------------ */
/* Filter periode (dipakai Dashboard, Riwayat & Laporan)               */
/* ------------------------------------------------------------------ */

export type PeriodPreset =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'thisMonth'
  | 'lastMonth'
  | 'custom'

export const PERIOD_LABEL: Record<PeriodPreset, string> = {
  all: 'Semua',
  today: 'Hari Ini',
  yesterday: 'Kemarin',
  last7: '7 Hari Terakhir',
  thisMonth: 'Bulan Ini',
  lastMonth: 'Bulan Sebelumnya',
  custom: 'Custom',
}

function startOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

/** Mengubah preset menjadi rentang [from, to). `to` null = sampai sekarang. */
export function periodRange(
  preset: PeriodPreset,
  customFrom?: string,
  customTo?: string,
): { from: Date | null; to: Date | null } {
  const now = new Date()
  const today = startOfDay(now)
  switch (preset) {
    case 'today':
      return { from: today, to: null }
    case 'yesterday': {
      const y = new Date(today)
      y.setDate(y.getDate() - 1)
      return { from: y, to: today }
    }
    case 'last7': {
      const f = new Date(today)
      f.setDate(f.getDate() - 6)
      return { from: f, to: null }
    }
    case 'thisMonth':
      return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: null }
    case 'lastMonth':
      return {
        from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
        to: new Date(now.getFullYear(), now.getMonth(), 1),
      }
    case 'custom': {
      const from = customFrom ? startOfDay(new Date(customFrom)) : null
      let to: Date | null = null
      if (customTo) {
        to = startOfDay(new Date(customTo))
        to.setDate(to.getDate() + 1)
      }
      return { from, to }
    }
    default:
      return { from: null, to: null }
  }
}

export function filterByPeriod(
  productions: PondProduction[],
  preset: PeriodPreset,
  customFrom?: string,
  customTo?: string,
): PondProduction[] {
  const { from, to } = periodRange(preset, customFrom, customTo)
  if (!from && !to) return productions
  return productions.filter((p) => {
    const t = new Date(p.startTime).getTime()
    if (from && t < from.getTime()) return false
    if (to && t >= to.getTime()) return false
    return true
  })
}

export const isToday = (iso: string) => {
  const d = new Date(iso)
  const n = new Date()
  return (
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate()
  )
}

/* ------------------------------------------------------------------ */
/* Hak akses (diterapkan di UI + Firestore Rules — lihat firestore.rules) */
/* ------------------------------------------------------------------ */

import type { Role } from './types.ts'

export const can = {
  /** Melihat KPI semua karyawan & laporan seluruh operator */
  viewAllKpi: (role: Role) => role === 'owner' || role === 'viewer',
  /** Menginput pekerjaan pond baru */
  inputProduction: (role: Role) => role === 'owner' || role === 'operator',
  /** Mengedit data produksi */
  editProduction: (role: Role) => role === 'owner' || role === 'operator',
  /** Menghapus data produksi — khusus Owner/Admin */
  deleteProduction: (role: Role) => role === 'owner',
  /** Mengelola akun, target KPI & audit log */
  manageAccounts: (role: Role) => role === 'owner',
  /** Mengelola Master Customer Luar, Harga Jasa & Billing WhatsApp */
  manageBilling: (role: Role) => role === 'owner',
  /** Melihat Customer Luar, Harga Jasa & Billing WhatsApp */
  viewBilling: (role: Role) => role === 'owner' || role === 'viewer',
}

/** Operator hanya boleh mengubah pekerjaannya sendiri yang belum selesai/batal. */
export function operatorCanEdit(role: Role, prod: PondProduction, userId: string): boolean {
  if (role === 'owner') return prod.status !== 'cancelled'
  if (role !== 'operator') return false
  return prod.employeeId === userId && (prod.status === 'in_progress' || prod.status === 'pending')
}
