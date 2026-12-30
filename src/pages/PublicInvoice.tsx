import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import {
  buildPublicPdfDownloadUrl,
  fmtCount,
  fmtPeriodDateId,
  fmtRupiah,
} from '../engine/billing'
import { downloadInvoicePdf } from '../engine/invoicePdf'
import type { WeeklyInvoice } from '../engine/types'
import { AlertBox, PaymentBadge, StatusBadge } from '../components/ui'
import { IconAlertTriangle, IconCheckCircle, IconDownload } from '../components/icons'

function formatIssuedDateWib(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date()
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  })
}

export default function PublicInvoice() {
  const { invoiceId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const token = (searchParams.get('token') ?? '').trim()
  const { mode, weeklyInvoices } = useApp()

  const [invoice, setInvoice] = useState<WeeklyInvoice | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const workerUrl = String(import.meta.env.VITE_BILLING_WORKER_URL ?? '')
    .trim()
    .replace(/\/+$/, '')

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError('')

      if (!invoiceId || !token) {
        setError('Link invoice tidak lengkap. Pastikan menggunakan link lengkap dari pesan WhatsApp HOMYPACK.')
        setLoading(false)
        return
      }

      if (workerUrl) {
        try {
          const resp = await fetch(
            `${workerUrl}/public/invoice?id=${encodeURIComponent(invoiceId)}&token=${encodeURIComponent(token)}`,
          )
          const data = (await resp.json()) as WeeklyInvoice & { error?: string }
          if (cancelled) return
          if (!resp.ok || data.error) {
            setError(data.error || 'Link invoice tidak valid atau Anda tidak memiliki akses ke invoice ini.')
            setInvoice(null)
            setLoading(false)
            return
          }
          setInvoice({
            ...data,
            whatsappStatus: data.whatsappStatus ?? 'sent',
            whatsappMessage: data.whatsappMessage ?? '',
            updatedBy: data.updatedBy ?? 'system',
            createdBy: data.createdBy ?? 'system',
            updatedAt: data.updatedAt ?? data.createdAt,
          })
          setLoading(false)
          return
        } catch {
          if (cancelled) return
          // Lanjutkan cek fallback lokal bila mode demo/offline
        }
      }

      const localMatch = weeklyInvoices.find(
        (inv) =>
          inv.id === invoiceId &&
          !inv.deletedAt &&
          Boolean(inv.publicAccessToken) &&
          inv.publicAccessToken === token,
      )
      if (localMatch) {
        setInvoice(localMatch)
      } else {
        setError(
          mode === 'demo'
            ? 'Invoice tidak ditemukan atau token akses tidak cocok.'
            : 'Gagal memuat invoice online. Pastikan koneksi internet lancar atau gunakan link dari WhatsApp HOMYPACK.',
        )
      }
      setLoading(false)
    }

    load()
    return () => {
      cancelled = true
    }
  }, [invoiceId, token, workerUrl, mode, weeklyInvoices])

  const directPdfUrl =
    invoice && workerUrl && token ? buildPublicPdfDownloadUrl(workerUrl, invoice.id, token) : ''

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <div className="text-center">
          <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-line border-t-brand-600" />
          <p className="mt-3 text-sm font-medium text-ink-subtle">Memuat detail invoice HOMYPACK…</p>
        </div>
      </div>
    )
  }

  if (error || !invoice) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
        <div className="ui-surface w-full max-w-md space-y-4 p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <IconAlertTriangle className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-ink">Link Invoice Tidak Valid</h1>
            <p className="text-sm text-ink-subtle">{error || 'Invoice tidak ditemukan.'}</p>
          </div>
          <p className="text-xs text-ink-subtle">
            Jika Anda membutuhkan salinan terbaru, silakan hubungi admin HOMYPACK.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-canvas px-3 py-5 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-4xl space-y-4">
        {/* Top Action Bar Mobile Friendly */}
        <div className="ui-surface flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-sm font-semibold text-white">
              H
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">Invoice Resmi HOMYPACK</p>
              <p className="font-mono text-xs text-ink-subtle">{invoice.invoiceNumber}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadInvoicePdf(invoice)}
              className="btn-primary h-9 px-3.5 text-[13px]"
            >
              <IconDownload className="h-4 w-4" />
              Download PDF
            </button>
            {directPdfUrl && (
              <a
                href={directPdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary h-9 px-3 text-[13px]"
              >
                Buka PDF Langsung
              </a>
            )}
          </div>
        </div>

        {/* Dokumen Utama */}
        <div className="ui-surface overflow-hidden">
          <div className="h-1.5 w-full bg-brand-600" />
          <div className="space-y-5 p-4 sm:p-6">
            {/* Kop */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand-600 text-lg font-semibold text-white">
                  H
                </div>
                <div>
                  <h1 className="text-lg font-semibold text-ink">HOMYPACK</h1>
                  <p className="text-xs text-ink-subtle">Divisi Jasa Pond &amp; Produksi Packaging</p>
                </div>
              </div>
              <div className="text-left sm:text-right">
                <p className="text-xs font-semibold tracking-wider text-brand-700">INVOICE JASA POND</p>
                <p className="text-base font-semibold text-ink">{invoice.invoiceNumber}</p>
                <div className="mt-1.5">
                  <PaymentBadge status={invoice.paymentStatus} />
                </div>
              </div>
            </div>

            {/* Info Customer & Periode */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-line bg-surface-muted p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">
                  Ditagihkan Kepada
                </p>
                <p className="mt-1 text-base font-semibold text-ink">{invoice.customerName}</p>
                {invoice.companyName && (
                  <p className="text-xs text-ink-muted">{invoice.companyName}</p>
                )}
                <p className="mt-0.5 font-mono text-xs text-ink-subtle">
                  WA: {invoice.customerPhone || '-'}
                </p>
              </div>
              <div className="rounded-lg border border-line bg-surface-muted p-3.5 text-xs sm:text-right">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">
                  Rincian Periode
                </p>
                <p className="mt-1 text-sm font-semibold text-ink">
                  {fmtPeriodDateId(invoice.periodStart)} – {fmtPeriodDateId(invoice.periodEnd)}
                </p>
                <p className="mt-1 text-ink-subtle">
                  Tanggal Terbit: <b className="text-ink">{formatIssuedDateWib(invoice.createdAt)}</b>
                </p>
                <p className="mt-0.5 text-ink-subtle">Timezone: Asia/Jakarta (WIB)</p>
              </div>
            </div>

            {/* Rincian Pekerjaan Mobile Card (untuk HP layar kecil) */}
            <div className="space-y-2.5 sm:hidden">
              <p className="text-xs font-semibold text-ink">Rincian Pekerjaan &amp; Biaya</p>
              {invoice.items.map((item, idx) => (
                <div key={`${item.productionId}-${idx}`} className="rounded-lg border border-line p-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-ink">
                      {idx + 1}. {item.productName}
                    </p>
                    <StatusBadge status={item.status} />
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-1.5 text-ink-muted">
                    <span>Ukuran Atas: {item.topLength} × {item.topWidth} cm</span>
                    <span>Ukuran Bawah: {item.bottomLength} × {item.bottomWidth} cm</span>
                    <span>Lembar: {fmtCount(item.sheetQuantity)} lbr</span>
                    <span>Pengali: {item.pondMultiplier}× pond</span>
                    <span>Total LC: {fmtCount(item.totalPondCount)}</span>
                    <span>Dasar Tagih: {fmtCount(item.billingQuantity)}</span>
                    <span>Tarif/1rb: {item.pricePer1000Snapshot ? fmtRupiah(item.pricePer1000Snapshot) : '-'}</span>
                    <span className="font-semibold text-ink">
                      Subtotal: {item.subtotal !== null ? fmtRupiah(item.subtotal) : '-'}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Tabel Desktop/Tablet */}
            <div className="hidden overflow-x-auto rounded-lg border border-line sm:block">
              <table className="ui-table w-full">
                <thead>
                  <tr>
                    <th>No</th>
                    <th>Produk &amp; Status</th>
                    <th>Atas / Bawah (cm)</th>
                    <th className="text-right">Lembar</th>
                    <th className="text-right">Total LC</th>
                    <th className="text-right">Dasar Tagih</th>
                    <th className="text-right">Tarif/1.000</th>
                    <th className="text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.items.map((item, idx) => (
                    <tr key={`${item.productionId}-${idx}`}>
                      <td className="text-ink-subtle">{idx + 1}</td>
                      <td>
                        <p className="font-medium text-ink">{item.productName}</p>
                        <div className="mt-0.5">
                          <StatusBadge status={item.status} />
                        </div>
                      </td>
                      <td className="font-mono text-xs">
                        {item.topLength}×{item.topWidth} / {item.bottomLength}×{item.bottomWidth}
                        <span className="ml-1 text-ink-subtle">({item.pondMultiplier}×)</span>
                      </td>
                      <td className="text-right">{fmtCount(item.sheetQuantity)}</td>
                      <td className="text-right">{fmtCount(item.totalPondCount)}</td>
                      <td className="text-right">{fmtCount(item.billingQuantity)}</td>
                      <td className="text-right">
                        {item.pricePer1000Snapshot !== null ? fmtRupiah(item.pricePer1000Snapshot) : '-'}
                      </td>
                      <td className="text-right font-semibold text-ink">
                        {item.subtotal !== null ? fmtRupiah(item.subtotal) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Ringkasan & Total Tagihan */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg bg-surface-muted p-4 text-xs text-ink-muted">
                <p className="mb-1.5 font-semibold text-ink">RINGKASAN PRODUKSI</p>
                <p>Total pekerjaan: <b className="text-ink">{fmtCount(invoice.totalJobs)}</b></p>
                <p>Total lembar: <b className="text-ink">{fmtCount(invoice.totalQuantity)} lbr</b></p>
                <p>Total hitungan LC: <b className="text-ink">{fmtCount(invoice.totalPondCount)}</b></p>
                <p>Dasar tagihan: <b className="text-ink">{fmtCount(invoice.totalBillingQuantity)} lbr</b></p>
              </div>
              <div className="flex flex-col justify-center rounded-lg bg-brand-50 p-4 sm:text-right">
                <p className="text-xs font-medium text-brand-700">TOTAL TAGIHAN</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tabular-nums">
                  {fmtRupiah(invoice.totalInvoice)}
                </p>
                {invoice.paymentStatus === 'paid' && (
                  <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 sm:justify-end">
                    <IconCheckCircle className="h-3.5 w-3.5" />
                    Pembayaran Lunas
                  </p>
                )}
              </div>
            </div>

            <AlertBox tone="sky">
              Dokumen ini dapat diunduh langsung dalam format PDF menggunakan tombol{' '}
              <b>Download PDF</b> di atas. Nilai tagihan sama persis dengan invoice resmi HOMYPACK.
            </AlertBox>
          </div>
        </div>
      </div>
    </div>
  )
}
