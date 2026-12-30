import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_BILLING_SETTINGS,
  buildPeriodKey,
  buildWhatsappShareUrl,
  generateWeeklyInvoices,
  getJakartaWeekPeriod,
  rebuildEditedInvoice,
  runMandatoryBillingSimulation,
} from '../src/engine/billing.ts'
import { buildInvoicePdfDocument } from '../src/engine/invoicePdf.ts'
import {
  areDimensionsEqual,
  calculateBillingQuantity,
  calculatePondJobCost,
  calculateTotalLC,
  getPondMultiplier,
} from '../src/engine/pondPricing.ts'
import { summarize, summarizePerOperator } from '../src/engine/kpi.ts'
import type { Customer, PondProduction } from '../src/engine/types.ts'

test('Initial activation flags default to false', () => {
  assert.equal(DEFAULT_BILLING_SETTINGS.enabled, false)
  assert.equal(DEFAULT_BILLING_SETTINGS.autoSendEnabled, false)
  assert.equal(DEFAULT_BILLING_SETTINGS.timezone, 'Asia/Jakarta')
  assert.equal(DEFAULT_BILLING_SETTINGS.scheduleHourWib, '21:00')
})

test('Mandatory 6-row pond pricing table (Section E, Rp100.000 per 1.000)', () => {
  const cases = [
    { top: [12, 20], bot: [12, 20], qty: 600, mult: 1, count: 600, bill: 1000, cost: 100000 },
    { top: [12, 20], bot: [14, 22], qty: 600, mult: 2, count: 1200, bill: 2000, cost: 200000 },
    { top: [12, 20], bot: [12, 20], qty: 1000, mult: 1, count: 1000, bill: 1000, cost: 100000 },
    { top: [12, 20], bot: [14, 22], qty: 1000, mult: 2, count: 2000, bill: 2000, cost: 200000 },
    { top: [12, 20], bot: [12, 20], qty: 1500, mult: 1, count: 1500, bill: 2000, cost: 200000 },
    { top: [12, 20], bot: [14, 22], qty: 1500, mult: 2, count: 3000, bill: 3000, cost: 300000 },
  ] as const

  for (const c of cases) {
    const res = calculatePondJobCost({
      topLength: c.top[0],
      topWidth: c.top[1],
      bottomLength: c.bot[0],
      bottomWidth: c.bot[1],
      quantity: c.qty,
      pricePer1000: 100000,
    })
    assert.equal(res.valid, true)
    assert.equal(res.multiplier, c.mult)
    assert.equal(res.totalPondCount, c.count)
    assert.equal(res.billingQuantity, c.bill)
    assert.equal(res.totalPrice, c.cost)
  }
})

test('Orientation normalization treats 12x20 and 20x12 as equal (multiplier 1)', () => {
  assert.equal(areDimensionsEqual(12, 20, 20, 12), true)
  assert.equal(getPondMultiplier(12, 20, 20, 12), 1)
  assert.equal(getPondMultiplier(12, 20, 14, 20), 2)
  assert.equal(calculateBillingQuantity(1), 1000)
  assert.equal(calculateBillingQuantity(1001), 2000)
})

test('Validation rejects zero/negative quantity, invalid dimensions, or missing customer price', () => {
  const zeroQty = calculatePondJobCost({
    topLength: 12,
    topWidth: 20,
    bottomLength: 12,
    bottomWidth: 20,
    quantity: 0,
    pricePer1000: 100000,
  })
  assert.equal(zeroQty.valid, false)
  assert.equal(zeroQty.totalPrice, null)

  const missingDim = calculatePondJobCost({
    topLength: 0,
    topWidth: 20,
    bottomLength: 12,
    bottomWidth: 20,
    quantity: 500,
    pricePer1000: 100000,
  })
  assert.equal(missingDim.valid, false)
  assert.equal(missingDim.totalPrice, null)

  const missingPrice = calculatePondJobCost({
    topLength: 12,
    topWidth: 20,
    bottomLength: 12,
    bottomWidth: 20,
    quantity: 500,
    pricePer1000: null,
  })
  assert.equal(missingPrice.valid, false)
  assert.equal(missingPrice.totalPrice, null)
})

test('Per-item rounding happens separately before summing invoice total', () => {
  const customers: Customer[] = [
    {
      id: 'cus-round',
      customerId: 'cus-round',
      name: 'Customer Rounding',
      customerName: 'Customer Rounding',
      type: 'external',
      phone: '081200001111',
      status: 'active',
      pricePer1000: 100000,
    },
  ]

  const makeJob = (id: string, qty: number): PondProduction => ({
    id,
    employeeId: 'emp-andi',
    employeeName: 'Andi',
    productName: `Produk ${id}`,
    customerId: 'cus-round',
    customerName: 'Customer Rounding',
    customerType: 'external',
    topLength: 12,
    topWidth: 20,
    bottomLength: 12,
    bottomWidth: 20,
    upCount: 1,
    sheetQuantity: qty,
    estimatedOutput: qty,
    actualOutput: qty,
    rejectQuantity: 0,
    startTime: '2026-12-23T10:00:00.000+07:00',
    endTime: '2026-12-23T11:00:00.000+07:00',
    status: 'completed',
    notes: '',
    createdBy: 'emp-andi',
    updatedBy: 'emp-andi',
    createdAt: '2026-12-23T10:00:00.000+07:00',
    updatedAt: '2026-12-23T11:00:00.000+07:00',
  })

  // 400 + 400 = 800 lembar jika digabung, namun per item harus 1.000 + 1.000 = 2.000 -> Rp200.000
  const res = generateWeeklyInvoices({
    customers,
    productions: [makeJob('j1', 400), makeJob('j2', 400)],
    periodStart: '2026-12-21',
    periodEnd: '2026-12-26',
    existingInvoices: [],
    actorId: 'emp-owner',
    actorName: 'Owner',
    actorRole: 'owner',
  })

  assert.equal(res.upsertedInvoices.length, 1)
  const inv = res.upsertedInvoices[0]
  assert.equal(inv.totalQuantity, 800)
  assert.equal(inv.totalBillingQuantity, 2000)
  assert.equal(inv.totalInvoice, 200000)
  assert.equal(inv.items[0].subtotal, 100000)
  assert.equal(inv.items[1].subtotal, 100000)
})

test('Jakarta Monday-Saturday period calculation', () => {
  const satWib = new Date('2026-12-26T21:00:00.000+07:00')
  const period = getJakartaWeekPeriod(satWib)
  assert.equal(period.periodStart, '2026-12-21')
  assert.equal(period.periodEnd, '2026-12-26')
})

test('Mandatory simulation + WhatsApp format + duplicate prevention', () => {
  const res = runMandatoryBillingSimulation()
  assert.equal(res.passed, true, JSON.stringify(res.checks, null, 2))
  assert.equal(res.invoices.length, 2)
  assert.equal(res.duplicateRunSkippedCount, 2)

  const invA = res.invoices.find((i) => i.customerId === 'sim-cust-a')!
  assert.equal(invA.totalInvoice, 300000)
  assert.match(invA.whatsappMessage, /Ukuran atas: 12 × 20 cm/)
  assert.match(invA.whatsappMessage, /Ukuran bawah: 14 × 22 cm/)
  assert.match(invA.whatsappMessage, /Pengali pond: 2×/)
  assert.match(invA.whatsappMessage, /Total hitungan: 1\.200 lembar/)
  assert.match(invA.whatsappMessage, /Dasar tagihan: 2\.000 lembar/)
  assert.match(invA.whatsappMessage, /Harga: Rp100\.000 \/ 1\.000/)
  assert.match(invA.whatsappMessage, /Subtotal: Rp200\.000/)
  assert.match(invA.whatsappMessage, /TOTAL TAGIHAN: Rp300\.000/)
})

test('Missing price flags needsReview, regenerates cleanly, and keeps snapshot immutable', () => {
  const customers: Customer[] = [
    {
      id: 'cus-noprice',
      customerId: 'cus-noprice',
      name: 'Toko Tanpa Harga',
      customerName: 'Toko Tanpa Harga',
      type: 'external',
      phone: '081299998888',
      status: 'active',
      pricePer1000: null,
    },
  ]

  const productions: PondProduction[] = [
    {
      id: 'job-1',
      employeeId: 'emp-andi',
      employeeName: 'Andi',
      productName: 'Dus Kue',
      customerId: 'cus-noprice',
      customerName: 'Toko Tanpa Harga',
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
      startTime: '2026-12-23T10:00:00.000+07:00',
      endTime: null,
      status: 'in_progress',
      notes: '',
      createdBy: 'emp-andi',
      updatedBy: 'emp-andi',
      createdAt: '2026-12-23T10:00:00.000+07:00',
      updatedAt: '2026-12-23T10:00:00.000+07:00',
    },
  ]

  const first = generateWeeklyInvoices({
    customers,
    productions,
    periodStart: '2026-12-21',
    periodEnd: '2026-12-26',
    existingInvoices: [],
    actorId: 'emp-owner',
    actorName: 'Owner',
    actorRole: 'owner',
  })

  const inv = first.upsertedInvoices[0]
  assert.equal(inv.periodKey, buildPeriodKey('cus-noprice', '2026-12-21', '2026-12-26'))
  assert.equal(inv.hasValidPrice, false)
  assert.equal(inv.needsReview, true)
  assert.equal(inv.totalInvoice, null)
  assert.equal(first.billedProductionLinks.length, 0)

  customers[0].pricePer1000 = 125000
  const regen = generateWeeklyInvoices({
    customers,
    productions,
    periodStart: '2026-12-21',
    periodEnd: '2026-12-26',
    existingInvoices: [inv],
    actorId: 'emp-owner',
    actorName: 'Owner',
    actorRole: 'owner',
    regenerateNeedsReview: true,
    onlyCustomerId: 'cus-noprice',
  })

  const updatedInv = regen.upsertedInvoices[0]
  assert.equal(updatedInv.hasValidPrice, true)
  assert.equal(updatedInv.pricePer1000Snapshot, 125000)
  assert.equal(updatedInv.totalBillingQuantity, 2000)
  assert.equal(updatedInv.totalInvoice, 250000)

  // Ubah tarif master di kemudian hari -> snapshot invoice lama tetap 125.000 & 250.000
  customers[0].pricePer1000 = 300000
  assert.equal(updatedInv.pricePer1000Snapshot, 125000)
  assert.equal(updatedInv.totalInvoice, 250000)
})

test('Pond LC calculation follows equal=1x and different=2x with normalized orientation', () => {
  const same = calculateTotalLC(1100, 12, 20, 12, 20)
  assert.equal(same.dimensionsMatch, true)
  assert.equal(same.multiplier, 1)
  assert.equal(same.totalLC, 1100)

  const rotated = calculateTotalLC(1100, 12, 20, 20, 12)
  assert.equal(rotated.dimensionsMatch, true)
  assert.equal(rotated.multiplier, 1)
  assert.equal(rotated.totalLC, 1100)

  const diff = calculateTotalLC(1100, 12, 20, 14, 22)
  assert.equal(diff.dimensionsMatch, false)
  assert.equal(diff.multiplier, 2)
  assert.equal(diff.totalLC, 2200)
})

test('KPI summarize and summarizePerOperator aggregate totalLC consistently across statuses', () => {
  const jobs: PondProduction[] = [
    {
      id: 'p-1',
      employeeId: 'emp-1',
      employeeName: 'Budi',
      productName: 'Dus A',
      customerName: 'Cust 1',
      customerType: 'external',
      topLength: 12,
      topWidth: 20,
      bottomLength: 12,
      bottomWidth: 20,
      upCount: 2,
      sheetQuantity: 1100,
      estimatedOutput: 2200,
      actualOutput: 2200,
      rejectQuantity: 0,
      startTime: '2026-12-23T08:00:00.000+07:00',
      endTime: '2026-12-23T09:00:00.000+07:00',
      status: 'completed',
      notes: '',
      createdBy: 'emp-1',
      updatedBy: 'emp-1',
      createdAt: '2026-12-23T08:00:00.000+07:00',
      updatedAt: '2026-12-23T09:00:00.000+07:00',
    },
    {
      id: 'p-2',
      employeeId: 'emp-1',
      employeeName: 'Budi',
      productName: 'Dus B',
      customerName: 'Cust 1',
      customerType: 'external',
      topLength: 12,
      topWidth: 20,
      bottomLength: 14,
      bottomWidth: 22,
      upCount: 2,
      sheetQuantity: 1100,
      estimatedOutput: 2200,
      actualOutput: 0,
      rejectQuantity: 0,
      startTime: '2026-12-23T10:00:00.000+07:00',
      endTime: null,
      status: 'pending',
      notes: '',
      createdBy: 'emp-1',
      updatedBy: 'emp-1',
      createdAt: '2026-12-23T10:00:00.000+07:00',
      updatedAt: '2026-12-23T10:00:00.000+07:00',
    },
  ]

  const overall = summarize(jobs, 1)
  assert.equal(overall.totalSheets, 2200)
  assert.equal(overall.totalLC, 3300)

  const byOp = summarizePerOperator(
    jobs,
    [
      {
        id: 'emp-1',
        name: 'Budi',
        role: 'operator',
        pin: '1234',
        isActive: true,
        joinedAt: '2026-01-01',
      },
    ],
    [],
  )
  assert.equal(byOp.length, 1)
  assert.equal(byOp[0].totalSheets, 2200)
  assert.equal(byOp[0].totalLC, 3300)
})

test('WhatsApp share URL normalizes customer phone and handles missing phone', () => {
  const url = buildWhatsappShareUrl('0812-3456-7890', 'Halo HOMYPACK')
  assert.ok(url?.startsWith('https://wa.me/6281234567890?text='))
  assert.ok(url?.includes('Halo%20HOMYPACK'))
  assert.equal(buildWhatsappShareUrl('', 'Halo'), null)
})

test('rebuildEditedInvoice recalculates LC, price, totalInvoice, and WhatsApp message', () => {
  const sim = runMandatoryBillingSimulation()
  const base = sim.invoices[0]
  const edited = rebuildEditedInvoice(
    base,
    {
      invoiceNumber: `${base.invoiceNumber}-REV`,
      customerName: 'Customer A Revisi',
      companyName: 'PT Revisi',
      customerPhone: '081299998888',
      periodStart: base.periodStart,
      periodEnd: base.periodEnd,
      pricePer1000Snapshot: 150000,
      items: [
        {
          ...base.items[0],
          productName: 'Box Nasi Baru',
          sheetQuantity: 1100,
          pondMultiplier: 2,
          totalPondCount: 2200,
          billingQuantity: 3000,
          pricePer1000Snapshot: 150000,
          subtotal: 450000,
        },
      ],
    },
    'emp-owner',
  )

  assert.equal(edited.invoiceNumber, `${base.invoiceNumber}-REV`)
  assert.equal(edited.totalPondCount, 2200)
  assert.equal(edited.totalBillingQuantity, 3000)
  assert.equal(edited.totalInvoice, 450000)
  assert.equal(edited.hasValidPrice, true)
  assert.ok(edited.whatsappMessage.includes('Box Nasi Baru'))
  assert.ok(edited.whatsappMessage.includes('450.000'))
})

test('buildInvoicePdfDocument produces valid PDF bytes', () => {
  const sim = runMandatoryBillingSimulation()
  const doc = buildInvoicePdfDocument(sim.invoices[0])
  const out = doc.output('arraybuffer')
  assert.ok(out.byteLength > 1000)
  const header = new TextDecoder().decode(out.slice(0, 5))
  assert.equal(header, '%PDF-')
})

test('Soft-deleted invoice preserves history and blocks duplicate auto-regeneration', () => {
  const sim = runMandatoryBillingSimulation()
  const deletedInv = { ...sim.invoices[0], deletedAt: '2026-12-27T10:00:00.000+07:00' }
  const res = generateWeeklyInvoices({
    customers: [
      {
        id: deletedInv.customerId,
        customerId: deletedInv.customerId,
        name: deletedInv.customerName,
        customerName: deletedInv.customerName,
        type: 'external',
        status: 'active',
        pricePer1000: 100000,
      },
    ],
    productions: [],
    periodStart: deletedInv.periodStart,
    periodEnd: deletedInv.periodEnd,
    existingInvoices: [deletedInv],
    actorId: 'emp-owner',
    actorName: 'Owner',
    actorRole: 'owner',
    regenerateNeedsReview: true,
  })
  assert.equal(res.upsertedInvoices.length, 0)
})
