import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createServiceAccountJwt,
  fromFirestoreFields,
  fsTimestamp,
  toFirestoreFields,
} from '../workers/weekly-billing/src/firestoreRest.ts'
import {
  buildInvoiceNumber,
  buildPeriodKey,
  buildPublicInvoiceUrl,
  computeOverallWhatsappStatus,
  constantTimeEqual,
  formatWhatsappLinkMessage,
  generatePublicInvoiceToken,
  getJakartaNowParts,
  getJakartaWeekPeriod,
  normalizeDeliveryComponents,
  normalizePhoneForFonnte,
  shouldRunAtSchedule,
  type WeeklyInvoiceRecord,
} from '../workers/weekly-billing/src/billingCore.ts'
import { buildInvoicePdfBytes } from '../workers/weekly-billing/src/pdfGenerator.ts'
import { formatBillingScheduleLabel } from '../src/engine/billing.ts'

test('Firestore REST value serializer/deserializer round-trips nested objects & arrays', () => {
  const input = {
    invoiceNumber: 'INV-HP-20261221-CUSTA',
    totalInvoice: 300000,
    rate: 12.5,
    hasValidPrice: true,
    reviewReason: null,
    createdAt: fsTimestamp('2026-12-26T14:00:00.000Z'),
    items: [
      {
        productName: 'Dus Makanan',
        sheetQuantity: 600,
        pondMultiplier: 2,
      },
    ],
  }

  const encoded = toFirestoreFields(input)
  assert.equal(encoded.totalInvoice && 'integerValue' in encoded.totalInvoice, true)
  assert.equal(encoded.rate && 'doubleValue' in encoded.rate, true)
  assert.equal(encoded.createdAt && 'timestampValue' in encoded.createdAt, true)

  const decoded = fromFirestoreFields(encoded)
  assert.equal(decoded.invoiceNumber, 'INV-HP-20261221-CUSTA')
  assert.equal(decoded.totalInvoice, 300000)
  assert.equal(decoded.rate, 12.5)
  assert.equal(decoded.hasValidPrice, true)
  assert.equal(decoded.reviewReason, null)
  assert.equal(decoded.createdAt, '2026-12-26T14:00:00.000Z')
  assert.deepEqual(decoded.items, input.items)
})

test('createServiceAccountJwt signs a valid RS256 JWT using WebCrypto PKCS#8 key', async () => {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )

  const pkcs8 = new Uint8Array(
    await globalThis.crypto.subtle.exportKey('pkcs8', keyPair.privateKey),
  )
  let b64 = ''
  for (let i = 0; i < pkcs8.length; i += 1) {
    b64 += String.fromCharCode(pkcs8[i])
  }
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(b64)}\n-----END PRIVATE KEY-----`

  const jwt = await createServiceAccountJwt({
    clientEmail: 'firebase-adminsdk-test@affiliate-kpi-7fc41.iam.gserviceaccount.com',
    privateKeyPem: pem,
    nowEpochSec: 1700000000,
  })

  const parts = jwt.split('.')
  assert.equal(parts.length, 3)

  const headerJson = JSON.parse(
    Buffer.from(parts[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
  )
  const payloadJson = JSON.parse(
    Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
  )
  assert.equal(headerJson.alg, 'RS256')
  assert.equal(payloadJson.iss, 'firebase-adminsdk-test@affiliate-kpi-7fc41.iam.gserviceaccount.com')
  assert.equal(payloadJson.exp, 1700003600)

  const sigB64 = parts[2].replace(/-/g, '+').replace(/_/g, '/')
  const sigBytes = Uint8Array.from(Buffer.from(sigB64, 'base64'))
  const verified = await globalThis.crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    keyPair.publicKey,
    sigBytes,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  )
  assert.equal(verified, true)
})

test('Worker billingCore helpers match Jakarta period and Fonnte phone rules', () => {
  assert.equal(normalizePhoneForFonnte('0812-3456-7890'), '6281234567890')
  assert.equal(buildPeriodKey('cus-a', '2026-12-21', '2026-12-26'), 'cus-a_2026-12-21_2026-12-26')
  assert.equal(buildInvoiceNumber('cus-a', '2026-12-21'), 'INV-HP-20261221-CUSA')
  assert.equal(
    buildInvoiceNumber('cus-a', '2026-12-21', {
      customerName: 'Budi Santoso',
      customerPhone: '0812-3456-7890',
    }),
    'INV-HP-20261221-BUDI-SANTOSO-7890',
  )
  const week = getJakartaWeekPeriod(new Date('2026-12-26T14:00:00.000Z'))
  assert.equal(week.periodStart, '2026-12-21')
  assert.equal(week.periodEnd, '2026-12-26')
})

test('shouldRunAtSchedule evaluates dynamic WIB day, 15-min window, and slot deduplication', () => {
  // 2026-12-26 14:03 UTC == Saturday 21:03 WIB
  const sat2103Ms = new Date('2026-12-26T14:03:00.000Z').getTime()
  const nowParts = getJakartaNowParts(sat2103Ms)
  assert.equal(nowParts.weekday, 'saturday')
  assert.equal(nowParts.hhmm, '21:03')

  const hit = shouldRunAtSchedule(
    { scheduleDay: 'saturday', scheduleHourWib: '21:00' },
    sat2103Ms,
  )
  assert.equal(hit.due, true)
  assert.equal(hit.slotKey, '2026-12-26_saturday_21:00')

  const dup = shouldRunAtSchedule(
    {
      scheduleDay: 'saturday',
      scheduleHourWib: '21:00',
      lastScheduledRunKey: '2026-12-26_saturday_21:00',
    },
    sat2103Ms,
  )
  assert.equal(dup.due, false)

  const dailyHit = shouldRunAtSchedule(
    { scheduleDay: 'daily', scheduleHourWib: '21:00' },
    sat2103Ms,
  )
  assert.equal(dailyHit.due, true)

  const wrongDay = shouldRunAtSchedule(
    { scheduleDay: 'friday', scheduleHourWib: '21:00' },
    sat2103Ms,
  )
  assert.equal(wrongDay.due, false)

  assert.equal(
    formatBillingScheduleLabel('friday', '20:15'),
    'Setiap Jumat pukul 20:15 WIB',
  )
})

test('3-component delivery tracking, unique token isolation, and backend PDF generation', () => {
  const tokA = generatePublicInvoiceToken()
  const tokB = generatePublicInvoiceToken()
  assert.equal(tokA.length, 32)
  assert.notEqual(tokA, tokB)
  assert.equal(constantTimeEqual(tokA, tokA), true)
  assert.equal(constantTimeEqual(tokA, tokB), false)

  const urlA = buildPublicInvoiceUrl('https://affiliate-kpi-7fc41.web.app', 'cusA_2026', tokA)
  assert.equal(urlA, `https://affiliate-kpi-7fc41.web.app/invoice/cusA_2026?token=${tokA}`)

  const linkMsg = formatWhatsappLinkMessage({
    customerName: 'PT Maju',
    invoiceNumber: 'INV-HP-20261221-CUSA',
    periodStart: '2026-12-21',
    periodEnd: '2026-12-26',
    url: urlA,
  })
  assert.match(linkMsg, /PT Maju/)
  assert.match(linkMsg, /INV-HP-20261221-CUSA/)
  assert.ok(linkMsg.includes(urlA))

  const partialFail = normalizeDeliveryComponents({
    text: { status: 'sent', sentAt: '2026-12-26T14:00:00Z' },
    pdf: { status: 'failed', error: 'Upload timeout' },
    link: { status: 'sent', sentAt: '2026-12-26T14:00:02Z' },
  })
  assert.equal(computeOverallWhatsappStatus(partialFail), 'failed')

  const afterRetry = normalizeDeliveryComponents({
    ...partialFail,
    pdf: { status: 'sent', sentAt: '2026-12-26T14:05:00Z' },
  })
  assert.equal(computeOverallWhatsappStatus(afterRetry), 'sent')

  const sampleInv: WeeklyInvoiceRecord = {
    id: 'cusA_2026-12-21_2026-12-26',
    periodKey: 'cusA_2026-12-21_2026-12-26',
    invoiceNumber: 'INV-HP-20261221-CUSA',
    customerId: 'cusA',
    customerName: 'Customer Alpha',
    companyName: 'PT Alpha Packaging',
    customerPhone: '081234567890',
    periodStart: '2026-12-21',
    periodEnd: '2026-12-26',
    timezone: 'Asia/Jakarta',
    items: [
      {
        productionId: 'prod-1',
        productName: 'Dus Makanan',
        startTime: '2026-12-22T09:00:00+07:00',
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
    whatsappMessage: 'msg',
    publicAccessToken: tokA,
    deliveryComponents: afterRetry,
    createdAt: '2026-12-26T14:00:00Z',
    updatedAt: '2026-12-26T14:00:00Z',
    createdBy: 'owner-1',
    updatedBy: 'owner-1',
  }

  const pdfBytes = buildInvoicePdfBytes(sampleInv)
  const pdfText = new TextDecoder().decode(pdfBytes)
  assert.ok(pdfText.startsWith('%PDF-1.4'))
  assert.ok(pdfText.trimEnd().endsWith('%%EOF'))
  assert.ok(pdfText.includes('HOMYPACK'))
  assert.ok(pdfText.includes('INV-HP-20261221-CUSA'))
  assert.ok(pdfText.includes('Customer Alpha'))
  assert.ok(pdfText.includes('Rp200.000'))
})
