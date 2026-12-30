import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getVisibleSidebarGroups,
  resolveActiveNav,
} from '../src/components/sidebarConfig.ts'
import type { Role } from '../src/engine/types.ts'

const menuOf = (role: Role) =>
  Object.fromEntries(getVisibleSidebarGroups(role).map((g) => [g.id, g.items.map((i) => i.to)]))

const BILLING = ['/billing', '/billing?tab=wa_logs', '/billing?tab=audit', '/billing?tab=simulation']
const CUSTOMER = ['/customers', '/customers?type=internal', '/harga-jasa']

test('Owner sees every page, grouped by function', () => {
  assert.deepEqual(menuOf('owner'), {
    dashboard: ['/kpi', '/dashboard'],
    produksi: ['/input', '/riwayat', '/riwayat?status=pending'],
    customer: CUSTOMER,
    tagihan: BILLING,
    laporan: ['/laporan'],
    pengaturan: ['/akun', '/target'],
  })
})

test('Operator only sees Dashboard & Produksi', () => {
  assert.deepEqual(menuOf('operator'), {
    dashboard: ['/dashboard'],
    produksi: ['/input', '/riwayat', '/riwayat?status=pending'],
  })
})

test('Viewer does not see Pengaturan or Input Produksi', () => {
  assert.deepEqual(menuOf('viewer'), {
    dashboard: ['/kpi', '/dashboard'],
    produksi: ['/riwayat', '/riwayat?status=pending'],
    customer: CUSTOMER,
    tagihan: BILLING,
    laporan: ['/laporan'],
  })
})

test('No duplicate targets, labels, or ids in the sidebar', () => {
  const items = getVisibleSidebarGroups('owner').flatMap((g) => g.items)
  for (const key of ['to', 'label', 'id'] as const) {
    assert.equal(new Set(items.map((i) => i[key])).size, items.length, `Duplicate ${key}`)
  }
})

test('resolveActiveNav finds the parent group and submenu, including old menu URLs', () => {
  const groups = getVisibleSidebarGroups('owner')
  const cases: Array<[string, string, string | null, string | null]> = [
    ['/kpi', '', 'dashboard', 'dash-kpi'],
    ['/input', '?id=abc', 'produksi', 'prod-input'],
    ['/riwayat', '', 'produksi', 'prod-data'],
    ['/riwayat', '?status=pending', 'produksi', 'prod-queue'],
    ['/riwayat', '?status=in_progress', 'produksi', 'prod-data'],
    ['/riwayat', '?type=external', 'produksi', 'prod-data'],
    ['/customers', '?type=internal', 'customer', 'cust-internal'],
    ['/billing', '', 'tagihan', 'bill-invoice'],
    ['/billing', '?tab=invoices&pay=unpaid', 'tagihan', 'bill-invoice'],
    ['/billing', '?tab=invoices&section=activation', 'tagihan', 'bill-invoice'],
    ['/billing', '?tab=wa_logs', 'tagihan', 'bill-wa-logs'],
    ['/billing', '?tab=audit&pay=paid', 'tagihan', 'bill-audit'],
    ['/laporan', '?preset=today', 'laporan', 'lap-kinerja'],
    ['/akun', '?view=roles', 'pengaturan', 'set-akun'],
    ['/target', '', 'pengaturan', 'set-target'],
    ['/tidak-ada', '', null, null],
  ]
  for (const [path, search, groupId, itemId] of cases) {
    assert.deepEqual(resolveActiveNav(groups, path, search), { groupId, itemId }, path + search)
  }
})
