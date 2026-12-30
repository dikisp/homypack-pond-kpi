/**
 * GENERATOR PDF INVOICE — HOMYPACK ERP
 * Menghasilkan file PDF A4 profesional untuk invoice jasa pond customer luar.
 */
import { jsPDF } from 'jspdf'
import { fmtCount, fmtPeriodDateId, fmtRupiah } from './billing.ts'
import { PAYMENT_STATUS_LABEL, type WeeklyInvoice } from './types.ts'

const BRAND_BLUE: [number, number, number] = [20, 96, 214] // #1460D6 (--color-brand-600)
const BRAND_SOFT: [number, number, number] = [239, 246, 254] // #EFF6FE
const INK: [number, number, number] = [19, 24, 34] // #131822
const INK_MUTED: [number, number, number] = [79, 86, 97] // #4F5661
const LINE: [number, number, number] = [228, 232, 237] // #E4E8ED
const SURFACE_MUTED: [number, number, number] = [245, 247, 249] // #F5F7F9

function formatIssuedDate(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date()
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  })
}

export function buildInvoicePdfDocument(invoice: WeeklyInvoice): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const margin = 14
  const contentW = pageW - margin * 2

  // Strip aksen atas
  doc.setFillColor(...BRAND_BLUE)
  doc.rect(0, 0, pageW, 3.5, 'F')

  // Header Identitas HOMYPACK (kiri) & Metadata INVOICE (kanan)
  let y = 15
  doc.setFillColor(...BRAND_BLUE)
  doc.roundedRect(margin, y - 4.5, 10, 10, 2, 2, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.setTextColor(255, 255, 255)
  doc.text('H', margin + 5, y + 2, { align: 'center' })

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(16)
  doc.setTextColor(...INK)
  doc.text('HOMYPACK', margin + 13, y + 0.5)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(...INK_MUTED)
  doc.text('Divisi Jasa Pond & Produksi Packaging', margin + 13, y + 5.5)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(18)
  doc.setTextColor(...BRAND_BLUE)
  doc.text('INVOICE', pageW - margin, y + 0.5, { align: 'right' })

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(...INK)
  doc.text(invoice.invoiceNumber, pageW - margin, y + 6, { align: 'right' })

  y += 14
  doc.setDrawColor(...LINE)
  doc.setLineWidth(0.3)
  doc.line(margin, y, pageW - margin, y)

  // Informasi Customer & Periode
  y += 7
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.setTextColor(...INK_MUTED)
  doc.text('DITAGIHKAN KEPADA', margin, y)
  doc.text('RINCIAN DOKUMEN', pageW - margin - 62, y)

  y += 5
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(...INK)
  doc.text(invoice.customerName || '-', margin, y)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(...INK_MUTED)
  let leftY = y + 4.5
  if (invoice.companyName) {
    doc.text(invoice.companyName, margin, leftY)
    leftY += 4.2
  }
  doc.text(`WhatsApp: ${invoice.customerPhone || '-'}`, margin, leftY)

  let rightY = y
  const metaRows: Array<[string, string]> = [
    ['Tanggal Terbit', formatIssuedDate(invoice.createdAt)],
    ['Periode', `${fmtPeriodDateId(invoice.periodStart)} - ${fmtPeriodDateId(invoice.periodEnd)}`],
    ['Status Bayar', PAYMENT_STATUS_LABEL[invoice.paymentStatus]],
  ]
  for (const [label, val] of metaRows) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    doc.setTextColor(...INK_MUTED)
    doc.text(label, pageW - margin - 62, rightY)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(...INK)
    doc.text(val, pageW - margin, rightY, { align: 'right' })
    rightY += 4.6
  }

  y = Math.max(leftY, rightY) + 7

  // Header Tabel Rincian Pekerjaan & Biaya
  const col = {
    no: margin + 2,
    produk: margin + 9,
    ukuran: margin + 62,
    lembar: margin + 96,
    lc: margin + 116,
    tagihan: margin + 137,
    tarif: margin + 159,
    subtotal: pageW - margin - 2,
  }

  const drawTableHeader = (topY: number) => {
    doc.setFillColor(...SURFACE_MUTED)
    doc.rect(margin, topY, contentW, 8, 'F')
    doc.setDrawColor(...LINE)
    doc.line(margin, topY, pageW - margin, topY)
    doc.line(margin, topY + 8, pageW - margin, topY + 8)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.5)
    doc.setTextColor(...INK_MUTED)
    const textY = topY + 5.2
    doc.text('No', col.no, textY)
    doc.text('Produk & Status', col.produk, textY)
    doc.text('Atas / Bawah', col.ukuran, textY)
    doc.text('Lembar', col.lembar, textY, { align: 'right' })
    doc.text('Total LC', col.lc, textY, { align: 'right' })
    doc.text('Dasar Tagih', col.tagihan, textY, { align: 'right' })
    doc.text('Tarif/1rb', col.tarif, textY, { align: 'right' })
    doc.text('Subtotal', col.subtotal, textY, { align: 'right' })
    return topY + 8
  }

  y = drawTableHeader(y)

  // Isi Tabel
  invoice.items.forEach((item, idx) => {
    const productLines = doc.splitTextToSize(item.productName || '-', 48) as string[]
    const rowHeight = Math.max(10.5, productLines.length * 3.8 + 5.5)

    if (y + rowHeight > pageH - 46) {
      doc.addPage()
      y = drawTableHeader(16)
    }

    const baseY = y + 4.5
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(...INK_MUTED)
    doc.text(String(idx + 1), col.no, baseY)

    doc.setFont('helvetica', 'bold')
    doc.setTextColor(...INK)
    doc.text(productLines, col.produk, baseY)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7)
    doc.setTextColor(...INK_MUTED)
    doc.text(item.statusLabel || item.status, col.produk, baseY + productLines.length * 3.7)

    doc.setFontSize(7.8)
    doc.setTextColor(...INK)
    doc.text(
      `${item.topLength}x${item.topWidth} / ${item.bottomLength}x${item.bottomWidth}`,
      col.ukuran,
      baseY,
    )
    doc.setFontSize(7)
    doc.setTextColor(...INK_MUTED)
    doc.text(`${item.pondMultiplier}x pond · ${item.upCount} Up`, col.ukuran, baseY + 3.8)

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(...INK)
    doc.text(fmtCount(item.sheetQuantity), col.lembar, baseY, { align: 'right' })
    doc.text(fmtCount(item.totalPondCount), col.lc, baseY, { align: 'right' })
    doc.text(fmtCount(item.billingQuantity), col.tagihan, baseY, { align: 'right' })
    doc.text(
      item.pricePer1000Snapshot !== null ? fmtRupiah(item.pricePer1000Snapshot) : '-',
      col.tarif,
      baseY,
      { align: 'right' },
    )
    doc.setFont('helvetica', 'bold')
    doc.text(
      item.subtotal !== null ? fmtRupiah(item.subtotal) : 'Perlu Cek',
      col.subtotal,
      baseY,
      { align: 'right' },
    )

    y += rowHeight
    doc.setDrawColor(...LINE)
    doc.line(margin, y, pageW - margin, y)
  })

  if (y + 44 > pageH - 18) {
    doc.addPage()
    y = 20
  }

  // Ringkasan Produksi & Total Tagihan
  y += 6
  const boxW = 84
  const summaryLeftW = contentW - boxW - 6

  // Kiri: Ringkasan Produksi
  doc.setFillColor(...SURFACE_MUTED)
  doc.roundedRect(margin, y, summaryLeftW, 28, 2, 2, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.setTextColor(...INK_MUTED)
  doc.text('RINGKASAN PRODUKSI', margin + 4, y + 5.5)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.2)
  doc.setTextColor(...INK)
  doc.text(`Total Pekerjaan: ${fmtCount(invoice.totalJobs)} item`, margin + 4, y + 11)
  doc.text(`Total Lembar Produksi: ${fmtCount(invoice.totalQuantity)} lbr`, margin + 4, y + 15.8)
  doc.text(
    `Total LC / Hitungan Pond: ${fmtCount(invoice.totalPondCount)} lbr`,
    margin + 4,
    y + 20.6,
  )
  doc.text(
    `Total Dasar Tagihan: ${fmtCount(invoice.totalBillingQuantity)} lbr`,
    margin + 4,
    y + 25.4,
  )

  // Kanan: Total Tagihan Box
  const totalBoxX = margin + summaryLeftW + 6
  doc.setFillColor(...BRAND_SOFT)
  doc.roundedRect(totalBoxX, y, boxW, 28, 2, 2, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.setTextColor(...BRAND_BLUE)
  doc.text('TOTAL TAGIHAN', totalBoxX + 5, y + 6.5)

  doc.setFontSize(14)
  doc.setTextColor(...INK)
  doc.text(
    invoice.totalInvoice !== null ? fmtRupiah(invoice.totalInvoice) : 'Belum Valid',
    totalBoxX + 5,
    y + 15,
  )

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(...INK_MUTED)
  const paidInfo =
    invoice.paidAmount && invoice.paidAmount > 0
      ? `Terbayar: ${fmtRupiah(invoice.paidAmount)}`
      : `Status: ${PAYMENT_STATUS_LABEL[invoice.paymentStatus]}`
  doc.text(paidInfo, totalBoxX + 5, y + 21.5)
  if (invoice.paymentNote) {
    const noteTrunc = doc.splitTextToSize(invoice.paymentNote, boxW - 10)[0] ?? ''
    doc.text(noteTrunc, totalBoxX + 5, y + 25.5)
  }

  // Footer
  const footerY = pageH - 16
  doc.setDrawColor(...LINE)
  doc.line(margin, footerY - 4, pageW - margin, footerY - 4)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(...INK_MUTED)
  doc.text('Terima kasih telah menggunakan jasa pond HOMYPACK.', margin, footerY)
  doc.text(`Dicetak: ${formatIssuedDate(new Date().toISOString())} WIB`, pageW - margin, footerY, {
    align: 'right',
  })

  return doc
}

export function downloadInvoicePdf(invoice: WeeklyInvoice): void {
  const doc = buildInvoicePdfDocument(invoice)
  const safeName = (invoice.invoiceNumber || `INVOICE-${invoice.id}`).replace(/[^a-zA-Z0-9_-]/g, '_')
  doc.save(`${safeName}.pdf`)
}
