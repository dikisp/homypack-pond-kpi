/**
 * Data DEMO (Mode Demo) — dibuat relatif terhadap tanggal hari ini
 * agar filter "Hari Ini / 7 Hari / Bulan Ini" langsung berisi data
 * saat aplikasi pertama kali dibuka.
 * Di mode Firebase live, seed ini TIDAK digunakan; data dibaca dari Firestore.
 */
import type {
  AdminNotification,
  AuditLog,
  BillingAuditLog,
  BillingSettings,
  Customer,
  CustomerPriceHistory,
  Employee,
  HomypackCancelRequest,
  KpiTarget,
  PondProduction,
  WeeklyInvoice,
  WhatsappLog,
} from './types'
import { DEFAULT_BILLING_SETTINGS } from './billing'
import { calculateTotalLC } from './pondPricing'

const DAY = 86_400_000

function at(daysAgo: number, hour: number, minute = 0): Date {
  const d = new Date(Date.now() - daysAgo * DAY)
  d.setHours(hour, minute, 0, 0)
  return d
}

export interface DemoSeed {
  employees: Employee[]
  customers: Customer[]
  customerPriceHistory: CustomerPriceHistory[]
  productions: PondProduction[]
  targets: KpiTarget[]
  auditLogs: AuditLog[]
  weeklyInvoices: WeeklyInvoice[]
  whatsappLogs: WhatsappLog[]
  billingSettings: BillingSettings
  billingAuditLogs: BillingAuditLog[]
  adminNotifications: AdminNotification[]
  homypackCancelRequests: HomypackCancelRequest[]
}

export function buildSeed(): DemoSeed {
  const employees: Employee[] = [
    {
      id: 'emp-owner',
      name: 'Rizky Pratama',
      email: 'owner@homypack.id',
      username: 'owner',
      role: 'owner',
      isActive: true,
      phone: '0812-0000-0001',
      createdAt: at(120, 9).toISOString(),
      demoPassword: 'owner123',
    },
    {
      id: 'emp-andi',
      name: 'Andi Pratama',
      email: 'andi@homypack.id',
      username: 'andi',
      role: 'operator',
      isActive: true,
      phone: '0812-0000-0002',
      createdAt: at(90, 9).toISOString(),
      demoPassword: 'operator123',
    },
    {
      id: 'emp-budi',
      name: 'Budi Santoso',
      email: 'budi@homypack.id',
      username: 'budi',
      role: 'operator',
      isActive: true,
      phone: '0812-0000-0003',
      createdAt: at(90, 9).toISOString(),
      demoPassword: 'operator123',
    },
    {
      id: 'emp-sari',
      name: 'Sari Wulandari',
      email: 'sari@homypack.id',
      username: 'sari',
      role: 'operator',
      isActive: true,
      phone: '0812-0000-0004',
      createdAt: at(60, 9).toISOString(),
      demoPassword: 'operator123',
    },
    {
      id: 'emp-dedi',
      name: 'Dedi Kurniawan',
      email: 'dedi@homypack.id',
      username: 'dedi',
      role: 'operator',
      isActive: false,
      phone: '0812-0000-0005',
      createdAt: at(60, 9).toISOString(),
      demoPassword: 'operator123',
    },
    {
      id: 'emp-viewer',
      name: 'Maya Anggraini',
      email: 'viewer@homypack.id',
      username: 'viewer',
      role: 'viewer',
      isActive: true,
      phone: '0812-0000-0006',
      createdAt: at(40, 9).toISOString(),
      demoPassword: 'viewer123',
    },
  ]

  const seedCreatedAt = at(90, 9).toISOString()
  const seedEffectiveDate = seedCreatedAt.slice(0, 10)
  const customers: Customer[] = [
    {
      id: 'cus-1',
      customerId: 'cus-1',
      name: 'HOMYPACK — Produksi Sendiri',
      customerName: 'HOMYPACK — Produksi Sendiri',
      type: 'internal',
      company: 'HOMYPACK',
      companyName: 'HOMYPACK',
      status: 'active',
      pricePer1000: null,
      createdAt: seedCreatedAt,
      updatedAt: seedCreatedAt,
    },
    {
      id: 'cus-2',
      customerId: 'cus-2',
      name: 'Toko Berkah Jaya',
      customerName: 'Toko Berkah Jaya',
      type: 'external',
      company: 'Toko Berkah Jaya',
      companyName: 'Toko Berkah Jaya',
      phone: '081234560002',
      address: 'Jl. Soekarno Hatta No. 12, Bandung',
      notes: 'Pelanggan rutin box kue & nasi',
      status: 'active',
      pricePer1000: 100000,
      effectiveDate: seedEffectiveDate,
      priceUpdatedAt: seedCreatedAt,
      priceUpdatedBy: 'emp-owner',
      createdAt: seedCreatedAt,
      updatedAt: seedCreatedAt,
    },
    {
      id: 'cus-3',
      customerId: 'cus-3',
      name: 'CV Sumber Rejeki',
      customerName: 'CV Sumber Rejeki',
      type: 'external',
      company: 'CV Sumber Rejeki',
      companyName: 'CV Sumber Rejeki',
      phone: '081234560003',
      address: 'Kawasan Industri Cimahi Kav. 8',
      notes: 'Order mingguan martabak & sambal',
      status: 'active',
      pricePer1000: 125000,
      effectiveDate: seedEffectiveDate,
      priceUpdatedAt: seedCreatedAt,
      priceUpdatedBy: 'emp-owner',
      createdAt: seedCreatedAt,
      updatedAt: seedCreatedAt,
    },
    {
      id: 'cus-4',
      customerId: 'cus-4',
      name: 'Ratna — Online Shop',
      customerName: 'Ratna — Online Shop',
      type: 'external',
      company: 'Ratna Olshop',
      companyName: 'Ratna Olshop',
      phone: '081234560004',
      address: 'Komp. Antapani Blok C4, Bandung',
      notes: 'Harga khusus belum ditetapkan (contoh validasi review admin)',
      status: 'active',
      pricePer1000: null,
      effectiveDate: null,
      createdAt: seedCreatedAt,
      updatedAt: seedCreatedAt,
    },
    {
      id: 'cus-5',
      customerId: 'cus-5',
      name: 'PT Maju Bersama',
      customerName: 'PT Maju Bersama',
      type: 'external',
      company: 'PT Maju Bersama',
      companyName: 'PT Maju Bersama',
      phone: '081234560005',
      address: 'Jl. Kopo Bihbul No. 45, Bandung',
      notes: 'Box donat isi 6',
      status: 'active',
      pricePer1000: 150000,
      effectiveDate: seedEffectiveDate,
      priceUpdatedAt: seedCreatedAt,
      priceUpdatedBy: 'emp-owner',
      createdAt: seedCreatedAt,
      updatedAt: seedCreatedAt,
    },
    {
      id: 'cus-6',
      customerId: 'cus-6',
      name: 'Kedai Kopi Senja',
      customerName: 'Kedai Kopi Senja',
      type: 'external',
      company: 'Kedai Kopi Senja',
      companyName: 'Kedai Kopi Senja',
      phone: '081234560006',
      address: 'Jl. Braga No. 88, Bandung',
      notes: 'Paper bag & cup sleeve',
      status: 'active',
      pricePer1000: 120000,
      effectiveDate: seedEffectiveDate,
      priceUpdatedAt: seedCreatedAt,
      priceUpdatedBy: 'emp-owner',
      createdAt: seedCreatedAt,
      updatedAt: seedCreatedAt,
    },
    {
      id: 'cus-7',
      customerId: 'cus-7',
      name: 'Toko Kue Bu Tini',
      customerName: 'Toko Kue Bu Tini',
      type: 'external',
      company: 'Toko Kue Bu Tini',
      companyName: 'Toko Kue Bu Tini',
      phone: '081234560007',
      address: 'Pasar Baru Lt. 2, Bandung',
      notes: 'Dus kue serabi',
      status: 'active',
      pricePer1000: 110000,
      effectiveDate: seedEffectiveDate,
      priceUpdatedAt: seedCreatedAt,
      priceUpdatedBy: 'emp-owner',
      createdAt: seedCreatedAt,
      updatedAt: seedCreatedAt,
    },
  ]

  const customerPriceHistory: CustomerPriceHistory[] = customers
    .filter((c) => c.type === 'external' && typeof c.pricePer1000 === 'number')
    .map((c, idx) => ({
      id: `cph-seed-${idx + 1}`,
      customerId: c.id,
      customerName: c.customerName,
      previousPricePer1000: null,
      newPricePer1000: c.pricePer1000 ?? null,
      effectiveDate: c.effectiveDate ?? seedEffectiveDate,
      changedBy: 'emp-owner',
      changedByName: 'Rizky Pratama',
      changedAt: seedCreatedAt,
      note: 'Penetapan tarif awal per 1.000 lembar',
    }))

  type Raw = {
    emp: string
    daysAgo: number
    hour: number
    durH: number
    product: string
    customer: string
    ctype: 'internal' | 'external'
    top: [number, number]
    bottom: [number, number]
    up: number
    sheets: number
    rejectPct?: number
    status?: PondProduction['status']
    notes?: string
  }

  const raw: Raw[] = [
    // --- Hari ini (ada yang sedang berjalan) ---
    { emp: 'emp-andi', daysAgo: 0, hour: 8, durH: 2.5, product: 'Box Nasi 20×20 (Pond)', customer: 'HOMYPACK — Produksi Sendiri', ctype: 'internal', top: [22, 22], bottom: [20, 20], up: 1, sheets: 850, rejectPct: 1.2, notes: 'Trim sisa kemarin, pisahkan reject di box terpisah.' },
    { emp: 'emp-andi', daysAgo: 0, hour: 11, durH: 1.5, product: 'Dus Kue Serabi', customer: 'Toko Kue Bu Tini', ctype: 'external', top: [12, 20], bottom: [14, 20], up: 2, sheets: 600, rejectPct: 0.8 },
    { emp: 'emp-sari', daysAgo: 0, hour: 8.5, durH: 2, product: 'Paper Bag Kopi 250g', customer: 'Kedai Kopi Senja', ctype: 'external', top: [10, 18], bottom: [10, 18], up: 2, sheets: 500, rejectPct: 2.1 },
    { emp: 'emp-budi', daysAgo: 0, hour: 9, durH: 0, product: 'Box Martabak Mini', customer: 'CV Sumber Rejeki', ctype: 'external', top: [14, 14], bottom: [12, 12], up: 4, sheets: 400, status: 'in_progress', notes: 'Baru naik 1× jalan, lanjut setelah istirahat.' },
    { emp: 'emp-sari', daysAgo: 0, hour: 13, durH: 0, product: 'Box Kue Lapis (Antrian)', customer: 'Toko Berkah Jaya', ctype: 'external', top: [16, 16], bottom: [14, 14], up: 2, sheets: 500, status: 'pending', notes: 'Menunggu giliran naik mesin pond.' },
    // --- Kemarin & 6 hari terakhir ---
    { emp: 'emp-budi', daysAgo: 1, hour: 8, durH: 3, product: 'Box Nasi 20×20 (Pond)', customer: 'Toko Berkah Jaya', ctype: 'external', top: [22, 22], bottom: [20, 20], up: 1, sheets: 1000, rejectPct: 1.5 },
    { emp: 'emp-sari', daysAgo: 1, hour: 9, durH: 2, product: 'Hangtag Produk', customer: 'Ratna — Online Shop', ctype: 'external', top: [6, 10], bottom: [6, 10], up: 4, sheets: 300, rejectPct: 0.5 },
    { emp: 'emp-andi', daysAgo: 1, hour: 13, durH: 1.8, product: 'Cup Sleeve Kopi', customer: 'Kedai Kopi Senja', ctype: 'external', top: [9, 12], bottom: [9, 10], up: 3, sheets: 700, rejectPct: 1.0 },
    { emp: 'emp-andi', daysAgo: 2, hour: 8, durH: 2.2, product: 'Dus Kue Serabi', customer: 'Toko Kue Bu Tini', ctype: 'external', top: [12, 20], bottom: [12, 20], up: 1, sheets: 900, rejectPct: 0.9, notes: 'Contoh: ukuran atas = bawah → tetap bisa dikoreksi Up-nya oleh operator.' },
    { emp: 'emp-budi', daysAgo: 2, hour: 10, durH: 2.6, product: 'Box Donat Isi 6', customer: 'PT Maju Bersama', ctype: 'external', top: [28, 20], bottom: [26, 18], up: 2, sheets: 550, rejectPct: 1.8 },
    { emp: 'emp-sari', daysAgo: 3, hour: 8, durH: 2.4, product: 'Paper Bag Kopi 250g', customer: 'Kedai Kopi Senja', ctype: 'external', top: [10, 18], bottom: [10, 18], up: 2, sheets: 650, rejectPct: 1.1 },
    { emp: 'emp-andi', daysAgo: 3, hour: 12, durH: 1.4, product: 'Label Dus Sambal', customer: 'CV Sumber Rejeki', ctype: 'external', top: [8, 8], bottom: [8, 8], up: 4, sheets: 800, rejectPct: 0.4 },
    { emp: 'emp-budi', daysAgo: 4, hour: 8, durH: 3.2, product: 'Box Nasi 20×20 (Pond)', customer: 'HOMYPACK — Produksi Sendiri', ctype: 'internal', top: [22, 22], bottom: [20, 20], up: 1, sheets: 1200, rejectPct: 2.4 },
    { emp: 'emp-sari', daysAgo: 4, hour: 13, durH: 1.6, product: 'Box Kue Lapis', customer: 'Toko Berkah Jaya', ctype: 'external', top: [16, 16], bottom: [14, 14], up: 2, sheets: 500, rejectPct: 0.9 },
    { emp: 'emp-andi', daysAgo: 5, hour: 9, durH: 2.1, product: 'Dus Serabi Mini', customer: 'Toko Kue Bu Tini', ctype: 'external', top: [12, 20], bottom: [14, 20], up: 2, sheets: 750, rejectPct: 1.3 },
    { emp: 'emp-budi', daysAgo: 5, hour: 8, durH: 2.8, product: 'Box Martabak Mini', customer: 'CV Sumber Rejeki', ctype: 'external', top: [14, 14], bottom: [12, 12], up: 4, sheets: 450, rejectPct: 1.6 },
    { emp: 'emp-sari', daysAgo: 6, hour: 8, durH: 2.3, product: 'Hangtag Produk', customer: 'Ratna — Online Shop', ctype: 'external', top: [6, 10], bottom: [6, 10], up: 4, sheets: 350, rejectPct: 0.7 },
    { emp: 'emp-andi', daysAgo: 6, hour: 11, durH: 2, product: 'Box Donat Isi 6', customer: 'PT Maju Bersama', ctype: 'external', top: [28, 20], bottom: [26, 18], up: 2, sheets: 600, rejectPct: 1.4 },
    // --- Minggu lalu / awal bulan ---
    { emp: 'emp-budi', daysAgo: 8, hour: 8, durH: 2.5, product: 'Paper Bag Kopi 250g', customer: 'Kedai Kopi Senja', ctype: 'external', top: [10, 18], bottom: [10, 18], up: 2, sheets: 700, rejectPct: 2.0 },
    { emp: 'emp-sari', daysAgo: 9, hour: 9, durH: 2.2, product: 'Box Nasi 20×20 (Pond)', customer: 'HOMYPACK — Produksi Sendiri', ctype: 'internal', top: [22, 22], bottom: [20, 20], up: 1, sheets: 950, rejectPct: 1.1 },
    { emp: 'emp-andi', daysAgo: 10, hour: 8, durH: 1.9, product: 'Cup Sleeve Kopi', customer: 'Kedai Kopi Senja', ctype: 'external', top: [9, 12], bottom: [9, 10], up: 3, sheets: 650, rejectPct: 0.8 },
    { emp: 'emp-budi', daysAgo: 11, hour: 10, durH: 2.7, product: 'Dus Kue Serabi', customer: 'Toko Kue Bu Tini', ctype: 'external', top: [12, 20], bottom: [14, 20], up: 2, sheets: 800, rejectPct: 1.7 },
    { emp: 'emp-sari', daysAgo: 12, hour: 8, durH: 2, product: 'Box Kue Lapis', customer: 'Toko Berkah Jaya', ctype: 'external', top: [16, 16], bottom: [14, 14], up: 3, sheets: 480, rejectPct: 1.0 },
    { emp: 'emp-andi', daysAgo: 13, hour: 9, durH: 3, product: 'Box Nasi 20×20 (Pond)', customer: 'HOMYPACK — Produksi Sendiri', ctype: 'internal', top: [22, 22], bottom: [20, 20], up: 1, sheets: 1100, rejectPct: 1.9 },
    { emp: 'emp-budi', daysAgo: 14, hour: 8, durH: 2.1, product: 'Label Dus Sambal', customer: 'CV Sumber Rejeki', ctype: 'external', top: [8, 8], bottom: [8, 8], up: 4, sheets: 900, rejectPct: 0.6 },
    { emp: 'emp-sari', daysAgo: 15, hour: 11, durH: 0, product: 'Box Donat Isi 6', customer: 'PT Maju Bersama', ctype: 'external', top: [28, 20], bottom: [26, 18], up: 2, sheets: 300, status: 'cancelled', notes: 'Diminta pelanggan berhenti — stok kertas dialihkan.' },
    { emp: 'emp-andi', daysAgo: 18, hour: 8, durH: 2.4, product: 'Paper Bag Kopi 250g', customer: 'Kedai Kopi Senja', ctype: 'external', top: [10, 18], bottom: [10, 18], up: 2, sheets: 620, rejectPct: 1.2 },
    { emp: 'emp-budi', daysAgo: 20, hour: 9, durH: 2.3, product: 'Box Martabak Mini', customer: 'CV Sumber Rejeki', ctype: 'external', top: [14, 14], bottom: [12, 12], up: 4, sheets: 420, rejectPct: 1.5 },
    { emp: 'emp-sari', daysAgo: 22, hour: 8, durH: 2.6, product: 'Dus Kue Serabi', customer: 'Toko Kue Bu Tini', ctype: 'external', top: [12, 20], bottom: [14, 20], up: 2, sheets: 730, rejectPct: 0.9 },
  ]

  const empById = new Map(employees.map((e) => [e.id, e]))
  const customerIdByName = new Map(customers.map((c) => [c.name, c.id]))

  const productions: PondProduction[] = raw.map((r, i) => {
    const start = at(r.daysAgo, Math.floor(r.hour), Math.round((r.hour % 1) * 60))
    const status = r.status ?? 'completed'
    const end =
      status === 'completed'
        ? new Date(start.getTime() + r.durH * 3_600_000).toISOString()
        : null
    const estimated = r.sheets * r.up
    const reject =
      status === 'completed' ? Math.round(estimated * ((r.rejectPct ?? 1) / 100)) : 0
    const actual = status === 'completed' ? estimated - reject : 0
    const emp = empById.get(r.emp)!
    const lc = calculateTotalLC(r.sheets, r.top[0], r.top[1], r.bottom[0], r.bottom[1])
    return {
      id: `prod-${String(i + 1).padStart(3, '0')}`,
      employeeId: r.emp,
      employeeName: emp.name,
      productName: r.product,
      customerId: customerIdByName.get(r.customer),
      customerName: r.customer,
      customerType: r.ctype,
      topLength: r.top[0],
      topWidth: r.top[1],
      bottomLength: r.bottom[0],
      bottomWidth: r.bottom[1],
      upCount: r.up,
      sheetQuantity: r.sheets,
      lcMultiplier: lc.multiplier,
      totalLC: lc.totalLC,
      estimatedOutput: estimated,
      actualOutput: actual,
      rejectQuantity: reject,
      startTime: start.toISOString(),
      endTime: end,
      status,
      notes: r.notes ?? '',
      cancelReason: status === 'cancelled' ? r.notes : undefined,
      createdBy: r.emp,
      updatedBy: r.emp,
      createdAt: start.toISOString(),
      updatedAt: end ?? start.toISOString(),
    }
  })

  const nowIso = new Date().toISOString()
  const targets: KpiTarget[] = [
    {
      id: 'target-global',
      scope: 'global',
      period: 'daily',
      targetSheets: 1200,
      targetActualOutput: 2000,
      targetProductivityPerHour: 450,
      maxRejectRate: 3,
      updatedBy: 'emp-owner',
      updatedByName: 'Rizky Pratama',
      updatedAt: nowIso,
    },
    {
      id: 'target-andi',
      scope: 'emp-andi',
      period: 'daily',
      targetSheets: 1400,
      targetActualOutput: 2400,
      targetProductivityPerHour: 520,
      maxRejectRate: 2.5,
      updatedBy: 'emp-owner',
      updatedByName: 'Rizky Pratama',
      updatedAt: nowIso,
    },
  ]

  const auditLogs: AuditLog[] = productions.slice(0, 4).map((p, i) => ({
    id: `log-seed-${i + 1}`,
    productionId: p.id,
    productionLabel: `${p.productName} — ${p.employeeName}`,
    changedBy: p.employeeId,
    changedByName: p.employeeName,
    changedByRole: 'operator',
    changedAt: p.updatedAt,
    action: 'complete',
    previousData: { status: 'in_progress', actualOutput: 0 },
    updatedData: {
      status: 'completed',
      actualOutput: p.actualOutput,
      rejectQuantity: p.rejectQuantity,
      endTime: p.endTime ?? undefined,
    },
    note: 'Pekerjaan diselesaikan operator',
  }))

  return {
    employees,
    customers,
    customerPriceHistory,
    productions,
    targets,
    auditLogs,
    weeklyInvoices: [],
    whatsappLogs: [],
    billingSettings: { ...DEFAULT_BILLING_SETTINGS },
    billingAuditLogs: [],
    adminNotifications: [],
    homypackCancelRequests: [] as HomypackCancelRequest[],
  }
}
