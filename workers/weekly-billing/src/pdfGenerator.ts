/**
 * ZERO-DEPENDENCY PDF 1.4 INVOICE GENERATOR (Cloudflare Workers + Node.js compatible)
 * Menghasilkan file PDF A4 resmi berlogo HOMYPACK dengan nominal identik
 * dengan dokumen invoice Firestore.
 */
import { fmtCount, fmtPeriodDateId, fmtRupiah, type WeeklyInvoiceRecord } from './billingCore.ts'

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN = 40
const CONTENT_W = PAGE_W - MARGIN * 2

const PAYMENT_LABEL: Record<string, string> = {
  unpaid: 'Belum Dibayar',
  dp: 'DP',
  paid: 'Lunas',
}

function pdfY(topPt: number): number {
  return PAGE_H - topPt
}

function sanitizePdfAscii(text: string): string {
  return String(text ?? '')
    .replace(/\u00d7/g, 'x')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7e]/g, ' ')
}

function escapePdfText(text: string): string {
  return sanitizePdfAscii(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
}

function estimateCharWidthPt(ch: string, bold: boolean): number {
  const c = ch.charCodeAt(0)
  let base = 0.55
  if (ch === ' ') base = 0.28
  else if ('iIljtfr.,:;!\'|'.includes(ch)) base = 0.28
  else if ('mwMW@'.includes(ch)) base = 0.84
  else if (c >= 65 && c <= 90) base = 0.68
  else if (c >= 48 && c <= 57) base = 0.56
  return bold ? base * 1.05 : base
}

function estimateTextWidth(text: string, fontSize: number, bold: boolean): number {
  const clean = sanitizePdfAscii(text)
  let w = 0
  for (let i = 0; i < clean.length; i += 1) {
    w += estimateCharWidthPt(clean[i], bold) * fontSize
  }
  return w
}

function wrapText(text: string, maxWidthPt: number, fontSize: number, bold: boolean): string[] {
  const words = sanitizePdfAscii(text).trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['-']
  const lines: string[] = []
  let current = words[0]
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`
    if (estimateTextWidth(candidate, fontSize, bold) <= maxWidthPt) {
      current = candidate
    } else {
      lines.push(current)
      current = words[i]
    }
  }
  lines.push(current)
  return lines
}

function formatIssuedDateWib(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date()
  if (Number.isNaN(d.getTime())) return '-'
  const wib = new Date(d.getTime() + 7 * 3_600_000)
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  const dd = String(wib.getUTCDate()).padStart(2, '0')
  const mm = months[wib.getUTCMonth()]
  const yyyy = wib.getUTCFullYear()
  return `${dd} ${mm} ${yyyy}`
}

class PageCanvas {
  ops: string[] = []

  setFillRgb(r: number, g: number, b: number) {
    this.ops.push(`${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} rg`)
  }

  setStrokeRgb(r: number, g: number, b: number) {
    this.ops.push(`${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} RG`)
  }

  fillRect(x: number, topY: number, w: number, h: number) {
    this.ops.push(`${x.toFixed(2)} ${pdfY(topY + h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`)
  }

  strokeRect(x: number, topY: number, w: number, h: number, lineWidth = 0.75) {
    this.ops.push(`${lineWidth.toFixed(2)} w`)
    this.ops.push(`${x.toFixed(2)} ${pdfY(topY + h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`)
  }

  drawLine(x1: number, topY1: number, x2: number, topY2: number, lineWidth = 0.75) {
    this.ops.push(`${lineWidth.toFixed(2)} w`)
    this.ops.push(`${x1.toFixed(2)} ${pdfY(topY1).toFixed(2)} m ${x2.toFixed(2)} ${pdfY(topY2).toFixed(2)} l S`)
  }

  drawText(
    text: string,
    x: number,
    baselineTopY: number,
    opts: { size?: number; bold?: boolean; align?: 'left' | 'right' | 'center' } = {},
  ) {
    const size = opts.size ?? 9
    const bold = Boolean(opts.bold)
    const align = opts.align ?? 'left'
    const clean = sanitizePdfAscii(text)
    const width = estimateTextWidth(clean, size, bold)
    let drawX = x
    if (align === 'right') drawX = x - width
    else if (align === 'center') drawX = x - width / 2

    const font = bold ? '/F2' : '/F1'
    this.ops.push(
      `BT ${font} ${size.toFixed(2)} Tf 1 0 0 1 ${drawX.toFixed(2)} ${pdfY(baselineTopY).toFixed(2)} Tm (${escapePdfText(clean)}) Tj ET`,
    )
  }

  toStreamString(): string {
    return this.ops.join('\n')
  }
}

export function buildInvoicePdfBytes(invoice: WeeklyInvoiceRecord): Uint8Array {
  const pages: PageCanvas[] = []
  const newPage = () => {
    const p = new PageCanvas()
    pages.push(p)
    return p
  }

  let page = newPage()

  // Top HOMYPACK brand accent strip
  page.setFillRgb(20, 96, 214)
  page.fillRect(0, 0, PAGE_W, 10)

  // Logo Mark "H" + HOMYPACK Wordmark
  let y = 32
  page.setFillRgb(20, 96, 214)
  page.fillRect(MARGIN, y, 28, 28)
  page.setFillRgb(255, 255, 255)
  page.drawText('H', MARGIN + 14, y + 20, { size: 16, bold: true, align: 'center' })

  page.setFillRgb(19, 24, 34)
  page.drawText('HOMYPACK', MARGIN + 36, y + 13, { size: 16, bold: true })
  page.setFillRgb(79, 86, 97)
  page.drawText('Divisi Jasa Pond & Produksi Packaging', MARGIN + 36, y + 26, { size: 8.5 })

  page.setFillRgb(20, 96, 214)
  page.drawText('INVOICE', PAGE_W - MARGIN, y + 13, { size: 18, bold: true, align: 'right' })
  page.setFillRgb(19, 24, 34)
  page.drawText(invoice.invoiceNumber, PAGE_W - MARGIN, y + 27, { size: 9, align: 'right' })

  y += 42
  page.setStrokeRgb(228, 232, 237)
  page.drawLine(MARGIN, y, PAGE_W - MARGIN, y, 0.8)

  // Customer & Meta Columns
  y += 18
  page.setFillRgb(79, 86, 97)
  page.drawText('DITAGIHKAN KEPADA', MARGIN, y, { size: 8, bold: true })
  page.drawText('RINCIAN DOKUMEN', PAGE_W - MARGIN - 180, y, { size: 8, bold: true })

  y += 15
  page.setFillRgb(19, 24, 34)
  page.drawText(invoice.customerName || '-', MARGIN, y, { size: 11, bold: true })
  let leftY = y + 13
  page.setFillRgb(79, 86, 97)
  if (invoice.companyName) {
    page.drawText(invoice.companyName, MARGIN, leftY, { size: 8.5 })
    leftY += 12
  }
  page.drawText(`WhatsApp: ${invoice.customerPhone || '-'}`, MARGIN, leftY, { size: 8.5 })

  const metaRows: Array<[string, string]> = [
    ['Tanggal Terbit', formatIssuedDateWib(invoice.createdAt)],
    ['Periode', `${fmtPeriodDateId(invoice.periodStart)} - ${fmtPeriodDateId(invoice.periodEnd)}`],
    ['Status Bayar', PAYMENT_LABEL[invoice.paymentStatus] ?? invoice.paymentStatus],
  ]
  let rightY = y
  for (const [k, v] of metaRows) {
    page.setFillRgb(79, 86, 97)
    page.drawText(k, PAGE_W - MARGIN - 180, rightY, { size: 8.5 })
    page.setFillRgb(19, 24, 34)
    page.drawText(v, PAGE_W - MARGIN, rightY, { size: 8.5, bold: true, align: 'right' })
    rightY += 13
  }

  y = Math.max(leftY, rightY) + 18

  const col = {
    no: MARGIN + 5,
    produk: MARGIN + 25,
    ukuran: MARGIN + 178,
    lembar: MARGIN + 278,
    lc: MARGIN + 332,
    tagihan: MARGIN + 390,
    tarif: MARGIN + 448,
    subtotal: PAGE_W - MARGIN - 5,
  }

  const drawTableHeader = (p: PageCanvas, topY: number) => {
    p.setFillRgb(245, 247, 249)
    p.fillRect(MARGIN, topY, CONTENT_W, 22)
    p.setStrokeRgb(228, 232, 237)
    p.drawLine(MARGIN, topY, PAGE_W - MARGIN, topY, 0.7)
    p.drawLine(MARGIN, topY + 22, PAGE_W - MARGIN, topY + 22, 0.7)

    p.setFillRgb(79, 86, 97)
    const ty = topY + 14.5
    p.drawText('No', col.no, ty, { size: 7.5, bold: true })
    p.drawText('Produk & Status', col.produk, ty, { size: 7.5, bold: true })
    p.drawText('Atas / Bawah', col.ukuran, ty, { size: 7.5, bold: true })
    p.drawText('Lembar', col.lembar, ty, { size: 7.5, bold: true, align: 'right' })
    p.drawText('Total LC', col.lc, ty, { size: 7.5, bold: true, align: 'right' })
    p.drawText('Dasar Tagih', col.tagihan, ty, { size: 7.5, bold: true, align: 'right' })
    p.drawText('Tarif/1rb', col.tarif, ty, { size: 7.5, bold: true, align: 'right' })
    p.drawText('Subtotal', col.subtotal, ty, { size: 7.5, bold: true, align: 'right' })
    return topY + 22
  }

  y = drawTableHeader(page, y)

  invoice.items.forEach((item, idx) => {
    const prodLines = wrapText(item.productName || '-', 140, 8, true)
    const rowH = Math.max(28, prodLines.length * 10.5 + 14)

    if (y + rowH > PAGE_H - 135) {
      page = newPage()
      y = drawTableHeader(page, 42)
    }

    const baseY = y + 13
    page.setFillRgb(79, 86, 97)
    page.drawText(String(idx + 1), col.no, baseY, { size: 8 })

    page.setFillRgb(19, 24, 34)
    prodLines.forEach((ln, li) => {
      page.drawText(ln, col.produk, baseY + li * 10.5, { size: 8, bold: true })
    })
    page.setFillRgb(79, 86, 97)
    page.drawText(item.statusLabel || item.status, col.produk, baseY + prodLines.length * 10.5, {
      size: 7,
    })

    page.setFillRgb(19, 24, 34)
    page.drawText(
      `${item.topLength}x${item.topWidth} / ${item.bottomLength}x${item.bottomWidth}`,
      col.ukuran,
      baseY,
      { size: 7.8 },
    )
    page.setFillRgb(79, 86, 97)
    page.drawText(`${item.pondMultiplier}x pond`, col.ukuran, baseY + 10.5, { size: 7 })

    page.setFillRgb(19, 24, 34)
    page.drawText(fmtCount(item.sheetQuantity), col.lembar, baseY, { size: 8, align: 'right' })
    page.drawText(fmtCount(item.totalPondCount), col.lc, baseY, { size: 8, align: 'right' })
    page.drawText(fmtCount(item.billingQuantity), col.tagihan, baseY, { size: 8, align: 'right' })
    page.drawText(
      item.pricePer1000Snapshot !== null ? fmtRupiah(item.pricePer1000Snapshot) : '-',
      col.tarif,
      baseY,
      { size: 7.8, align: 'right' },
    )
    page.drawText(
      item.subtotal !== null ? fmtRupiah(item.subtotal) : 'Belum Valid',
      col.subtotal,
      baseY,
      { size: 8, bold: true, align: 'right' },
    )

    y += rowH
    page.setStrokeRgb(228, 232, 237)
    page.drawLine(MARGIN, y, PAGE_W - MARGIN, y, 0.4)
  })

  if (y + 115 > PAGE_H - 42) {
    page = newPage()
    y = 44
  }

  // Summary & Total Box
  y += 16
  page.setFillRgb(239, 246, 254)
  page.fillRect(MARGIN, y, CONTENT_W, 64)
  page.setStrokeRgb(20, 96, 214)
  page.strokeRect(MARGIN, y, CONTENT_W, 64, 0.8)

  page.setFillRgb(79, 86, 97)
  page.drawText(
    `Ringkasan: ${fmtCount(invoice.totalJobs)} pekerjaan | ${fmtCount(invoice.totalQuantity)} lembar | ${fmtCount(invoice.totalPondCount)} hitungan LC | Dasar tagih ${fmtCount(invoice.totalBillingQuantity)} lbr`,
    MARGIN + 14,
    y + 20,
    { size: 8.2 },
  )
  page.drawText(
    `Selesai: ${fmtCount(invoice.completedJobs)} | Sedang dikerjakan: ${fmtCount(invoice.processingJobs)} | Belum dikerjakan: ${fmtCount(invoice.pendingJobs)}`,
    MARGIN + 14,
    y + 34,
    { size: 8 },
  )

  page.setFillRgb(20, 96, 214)
  page.drawText('TOTAL TAGIHAN', MARGIN + 14, y + 52, { size: 9.5, bold: true })
  page.drawText(fmtRupiah(invoice.totalInvoice), PAGE_W - MARGIN - 14, y + 52, {
    size: 13.5,
    bold: true,
    align: 'right',
  })

  // Footer
  page.setFillRgb(79, 86, 97)
  page.drawText(
    'Dokumen invoice resmi HOMYPACK KPI Pond System - Nominal dihitung sesuai data produksi Firestore.',
    MARGIN,
    PAGE_H - 28,
    { size: 7.5 },
  )

  // Serialize PDF 1.4 objects
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = [0]
  let bytePos = 0

  const pushStr = (s: string) => {
    const b = enc.encode(s)
    parts.push(b)
    bytePos += b.length
  }

  pushStr('%PDF-1.4\n')

  const totalObjects = 4 + pages.length * 2
  const pageObjIds: number[] = []
  for (let i = 0; i < pages.length; i += 1) {
    pageObjIds.push(5 + i * 2)
  }

  const addObj = (id: number, body: string) => {
    offsets[id] = bytePos
    pushStr(`${id} 0 obj\n${body}\nendobj\n`)
  }

  addObj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  addObj(2, `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`)
  addObj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  addObj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')

  pages.forEach((p, idx) => {
    const pageId = 5 + idx * 2
    const contentId = pageId + 1
    const streamStr = p.toStreamString()
    const streamBytes = enc.encode(streamStr)
    addObj(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
    offsets[contentId] = bytePos
    pushStr(`${contentId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`)
    parts.push(streamBytes)
    bytePos += streamBytes.length
    pushStr('\nendstream\nendobj\n')
  })

  const xrefStart = bytePos
  pushStr(`xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`)
  for (let id = 1; id <= totalObjects; id += 1) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  }
  pushStr(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`)

  const out = new Uint8Array(bytePos)
  let cursor = 0
  for (const chunk of parts) {
    out.set(chunk, cursor)
    cursor += chunk.length
  }
  return out
}
