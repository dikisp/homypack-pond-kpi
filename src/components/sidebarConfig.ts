import { can } from '../engine/kpi.ts'
import type { Role } from '../engine/types.ts'

export type SidebarGroupId =
  | 'dashboard'
  | 'produksi'
  | 'customer'
  | 'tagihan'
  | 'laporan'
  | 'pengaturan'

export type SidebarItemId =
  | 'dash-kpi'
  | 'dash-my'
  | 'prod-input'
  | 'prod-data'
  | 'prod-queue'
  | 'cust-external'
  | 'cust-internal'
  | 'cust-harga'
  | 'bill-invoice'
  | 'bill-wa-logs'
  | 'bill-audit'
  | 'bill-simulation'
  | 'lap-kinerja'
  | 'set-akun'
  | 'set-target'

export interface SidebarSubItem {
  id: SidebarItemId
  label: string
  to: string
  show: (role: Role) => boolean
}

export interface SidebarGroup {
  id: SidebarGroupId
  label: string
  items: SidebarSubItem[]
}

/**
 * Satu halaman (atau satu tab halaman) = satu menu. Filter yang sudah ada di
 * dalam halaman, seperti periode laporan atau status bayar, tidak dibuatkan
 * menu sendiri; URL-nya tetap berfungsi.
 *
 * Grup yang hanya punya satu submenu untuk role tertentu ditampilkan sebagai
 * tautan langsung tanpa dropdown (lihat Layout).
 */
export const SIDEBAR_GROUPS: SidebarGroup[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    items: [
      { id: 'dash-kpi', label: 'Ringkasan KPI', to: '/kpi', show: (r) => can.viewAllKpi(r) },
      { id: 'dash-my', label: 'Dashboard Saya', to: '/dashboard', show: () => true },
    ],
  },
  {
    id: 'produksi',
    label: 'Produksi',
    items: [
      { id: 'prod-input', label: 'Input Produksi', to: '/input', show: (r) => can.inputProduction(r) },
      { id: 'prod-data', label: 'Data Produksi', to: '/riwayat', show: () => true },
      { id: 'prod-queue', label: 'Antrian', to: '/riwayat?status=pending', show: () => true },
    ],
  },
  {
    id: 'customer',
    label: 'Customer',
    items: [
      { id: 'cust-external', label: 'Customer Luar', to: '/customers', show: (r) => can.viewBilling(r) },
      { id: 'cust-internal', label: 'Customer Internal', to: '/customers?type=internal', show: (r) => can.viewBilling(r) },
      { id: 'cust-harga', label: 'Harga Jasa', to: '/harga-jasa', show: (r) => can.viewBilling(r) },
    ],
  },
  {
    id: 'tagihan',
    label: 'Tagihan',
    items: [
      { id: 'bill-invoice', label: 'Invoice', to: '/billing', show: (r) => can.viewBilling(r) },
      { id: 'bill-wa-logs', label: 'Riwayat WhatsApp', to: '/billing?tab=wa_logs', show: (r) => can.viewBilling(r) },
      { id: 'bill-audit', label: 'Riwayat Perubahan', to: '/billing?tab=audit', show: (r) => can.viewBilling(r) },
      { id: 'bill-simulation', label: 'Simulasi Tagihan', to: '/billing?tab=simulation', show: (r) => can.viewBilling(r) },
    ],
  },
  {
    id: 'laporan',
    label: 'Laporan',
    items: [
      { id: 'lap-kinerja', label: 'Laporan Kinerja', to: '/laporan', show: (r) => can.viewAllKpi(r) },
    ],
  },
  {
    id: 'pengaturan',
    label: 'Pengaturan',
    items: [
      { id: 'set-akun', label: 'Akun & Hak Akses', to: '/akun', show: (r) => can.manageAccounts(r) },
      { id: 'set-target', label: 'Target KPI', to: '/target', show: (r) => can.manageAccounts(r) },
    ],
  },
]

export function getVisibleSidebarGroups(role: Role): SidebarGroup[] {
  return SIDEBAR_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((it) => it.show(role)),
  })).filter((g) => g.items.length > 0)
}

/**
 * Mencocokkan submenu paling spesifik terhadap URL aktif (pathname + search).
 * Query param yang tidak dikenal menu jatuh ke item tanpa query param.
 */
export function resolveActiveNav(
  groups: SidebarGroup[],
  pathname: string,
  search: string,
): { groupId: SidebarGroupId | null; itemId: SidebarItemId | null } {
  const currentParams = new URLSearchParams(search)
  let best: { groupId: SidebarGroupId; itemId: SidebarItemId; paramCount: number } | null = null

  for (const g of groups) {
    for (const item of g.items) {
      const [path, qs = ''] = item.to.split('?')
      if (path !== pathname) continue
      const params = Array.from(new URLSearchParams(qs).entries())
      if (!params.every(([k, v]) => currentParams.get(k) === v)) continue
      if (!best || params.length > best.paramCount) {
        best = { groupId: g.id, itemId: item.id, paramCount: params.length }
      }
    }
  }

  return { groupId: best?.groupId ?? null, itemId: best?.itemId ?? null }
}
