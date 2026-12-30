import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import { fmtCount, fmtRupiah, isValidCustomerPrice, todayWibYmd } from '../engine/billing'
import { calculatePondJobCost } from '../engine/pondPricing'
import { fmtDateTime } from '../engine/kpi'
import {
  AlertBox,
  Badge,
  DEFAULT_PAGE_SIZE,
  EmptyState,
  Modal,
  PageHeader,
  Pagination,
  SectionHeader,
  paginateItems,
} from '../components/ui'
import { IconSearch } from '../components/icons'
import { useFeedback } from '../components/FeedbackPopup'

export default function HargaJasaCustomer() {
  const {
    user,
    customers,
    customerPriceHistory,
    weeklyInvoices,
    updateCustomerPrice,
    generateWeeklyBilling,
  } = useApp()
  const { showPopup } = useFeedback()

  const [draftPrices, setDraftPrices] = useState<Record<string, string>>({})
  const [draftDates, setDraftDates] = useState<Record<string, string>>({})
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [historyPage, setHistoryPage] = useState(1)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [historyCustomerId, setHistoryCustomerId] = useState<string | null>(null)

  const [simCustomerId, setSimCustomerId] = useState('')
  const [simCustomPrice, setSimCustomPrice] = useState('100000')
  const [simTopL, setSimTopL] = useState('12')
  const [simTopW, setSimTopW] = useState('20')
  const [simBotL, setSimBotL] = useState('14')
  const [simBotW, setSimBotW] = useState('22')
  const [simQty, setSimQty] = useState('600')

  const externalCustomers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return customers
      .filter((c) => c.type === 'external')
      .filter((c) => {
        if (!q) return true
        return (
          (c.customerName || c.name).toLowerCase().includes(q) ||
          (c.companyName || c.company || '').toLowerCase().includes(q)
        )
      })
      .sort((a, b) => {
        const aMissing = !isValidCustomerPrice(a.pricePer1000) ? 0 : 1
        const bMissing = !isValidCustomerPrice(b.pricePer1000) ? 0 : 1
        if (aMissing !== bMissing) return aMissing - bMissing
        return (a.customerName || a.name).localeCompare(b.customerName || b.name)
      })
  }, [customers, query])

  const missingCount = useMemo(
    () =>
      customers.filter(
        (c) =>
          c.type === 'external' &&
          c.status !== 'inactive' &&
          !isValidCustomerPrice(c.pricePer1000),
      ).length,
    [customers],
  )

  const reviewInvoicesByCustomer = useMemo(() => {
    const map = new Map<string, typeof weeklyInvoices>()
    for (const inv of weeklyInvoices) {
      if (inv.deletedAt || !inv.needsReview) continue
      const list = map.get(inv.customerId) ?? []
      list.push(inv)
      map.set(inv.customerId, list)
    }
    return map
  }, [weeklyInvoices])

  const selectedSimCustomer = useMemo(
    () => externalCustomers.find((c) => c.id === simCustomerId),
    [externalCustomers, simCustomerId],
  )

  const simPricePer1000 = useMemo(() => {
    if (selectedSimCustomer) {
      return isValidCustomerPrice(selectedSimCustomer.pricePer1000)
        ? selectedSimCustomer.pricePer1000
        : null
    }
    const p = Number(simCustomPrice)
    return isValidCustomerPrice(p) ? p : null
  }, [selectedSimCustomer, simCustomPrice])

  const simResult = useMemo(
    () =>
      calculatePondJobCost({
        topLength: Number(simTopL),
        topWidth: Number(simTopW),
        bottomLength: Number(simBotL),
        bottomWidth: Number(simBotW),
        quantity: Number(simQty),
        pricePer1000: simPricePer1000,
      }),
    [simTopL, simTopW, simBotL, simBotW, simQty, simPricePer1000],
  )

  const modalHistory = useMemo(() => {
    if (!historyCustomerId) return []
    return customerPriceHistory.filter((h) => h.customerId === historyCustomerId)
  }, [historyCustomerId, customerPriceHistory])

  const historyCustomerName = useMemo(
    () => customers.find((c) => c.id === historyCustomerId)?.customerName ?? '',
    [customers, historyCustomerId],
  )

  if (!user || (user.role !== 'owner' && user.role !== 'viewer')) {
    return <AlertBox tone="rose">Halaman ini khusus Owner/Admin dan Viewer.</AlertBox>
  }

  const isOwner = user.role === 'owner'

  const getDraftPrice = (id: string, current?: number | null) =>
    draftPrices[id] !== undefined
      ? draftPrices[id]
      : isValidCustomerPrice(current)
        ? String(current)
        : ''

  const getDraftDate = (id: string, current?: string | null) =>
    draftDates[id] !== undefined ? draftDates[id] : current || todayWibYmd()

  const handleSavePrice = async (
    customerId: string,
    customerName: string,
    currentPrice?: number | null,
    currentDate?: string | null,
  ) => {
    setError('')
    setNotice('')
    const raw = getDraftPrice(customerId, currentPrice).trim()
    const effDate = getDraftDate(customerId, currentDate)
    const parsed = raw ? Number(raw) : null
    if (parsed !== null && (!Number.isFinite(parsed) || parsed <= 0)) {
      setError(`Harga untuk "${customerName}" harus berupa angka lebih dari 0.`)
      return
    }
    setBusyId(customerId)
    try {
      await updateCustomerPrice(customerId, parsed, effDate)
      setDraftPrices((prev) => {
        const next = { ...prev }
        delete next[customerId]
        return next
      })
      setDraftDates((prev) => {
        const next = { ...prev }
        delete next[customerId]
        return next
      })
      const msg =
        parsed === null
          ? `Tarif "${customerName}" dikosongkan. Invoice otomatis tidak akan dikirim sebelum harga diisi.`
          : `Tarif "${customerName}" disimpan: ${fmtRupiah(parsed)} / 1.000 lembar (berlaku mulai ${effDate}). Invoice lama tetap memakai snapshot harga sebelumnya.`
      setNotice(msg)
      showPopup({ title: 'Tarif Customer Disimpan', message: msg, tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan harga customer.')
    } finally {
      setBusyId(null)
    }
  }

  const handleRegenerateReview = async (
    customerId: string,
    customerName: string,
    periodStart: string,
    periodEnd: string,
  ) => {
    setError('')
    setBusyId(customerId)
    try {
      const res = await generateWeeklyBilling(periodStart, periodEnd, {
        regenerateNeedsReview: true,
        onlyCustomerId: customerId,
      })
      const msg = `Invoice ulang untuk "${customerName}" (${periodStart} - ${periodEnd}) selesai diproses (${res.createdOrUpdated} invoice diperbarui).`
      setNotice(msg)
      showPopup({ title: 'Invoice Ulang Selesai', message: msg, tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal membuat ulang invoice.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Tarif Per 1.000 Lembar · Pembulatan Ke Atas Per Item"
        title="Harga Jasa Per Customer"
        description={
          <>
            Tetapkan tarif jasa pond <b>per 1.000 lembar</b> dan tanggal mulai berlaku untuk setiap
            customer luar. Perubahan harga tercatat di riwayat dan <b>tidak mengubah invoice lama</b>.
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/customers" className="btn-secondary">
              Master Customer Luar
            </Link>
            <Link to="/billing" className="btn-primary">
              Tagihan &amp; WA Mingguan
            </Link>
          </div>
        }
      />

      <AlertBox tone={missingCount > 0 ? 'amber' : 'emerald'}>
        {missingCount > 0 ? (
          <span>
            <b>{missingCount} customer luar aktif belum memiliki tarif per 1.000 lembar.</b> Sistem
            tidak menetapkan harga default otomatis. Lengkapi harga agar invoice mingguan valid.
          </span>
        ) : (
          <span>
            <b>Semua customer luar aktif sudah memiliki tarif per 1.000 lembar yang valid.</b>
          </span>
        )}
      </AlertBox>

      {notice && (
        <AlertBox tone="emerald">
          <div className="flex items-center justify-between gap-3">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice('')}
              className="text-[13px] font-medium hover:underline"
            >
              Tutup
            </button>
          </div>
        </AlertBox>
      )}
      {error && <AlertBox tone="rose">{error}</AlertBox>}

      {/* Preview Simulasi Biaya */}
      <div className="ui-surface p-5">
        <SectionHeader
          title="Preview Simulasi Biaya Jasa Pond"
          description="Ukuran atas dan bawah dibandingkan dengan orientasi ternormalisasi (12×20 = 20×12 → 1×; berbeda → 2×). Pembulatan ke atas per 1.000 lembar per item."
        />

        <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-7">
          <div className="sm:col-span-2">
            <label className="label">Sumber Tarif</label>
            <select
              className="input"
              value={simCustomerId}
              onChange={(e) => setSimCustomerId(e.target.value)}
            >
              <option value="">Simulasi Tarif Manual</option>
              {externalCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customerName || c.name} (
                  {isValidCustomerPrice(c.pricePer1000)
                    ? fmtRupiah(c.pricePer1000)
                    : 'Belum ada harga'}
                  )
                </option>
              ))}
            </select>
          </div>
          {!simCustomerId && (
            <div>
              <label className="label">Tarif / 1.000 (Rp)</label>
              <input
                type="number"
                min="1"
                className="input font-medium tabular-nums"
                value={simCustomPrice}
                onChange={(e) => setSimCustomPrice(e.target.value)}
              />
            </div>
          )}
          <div>
            <label className="label">Atas (P × L cm)</label>
            <div className="flex gap-1.5">
              <input
                type="number"
                className="input px-2 text-center"
                value={simTopL}
                onChange={(e) => setSimTopL(e.target.value)}
              />
              <input
                type="number"
                className="input px-2 text-center"
                value={simTopW}
                onChange={(e) => setSimTopW(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="label">Bawah (P × L cm)</label>
            <div className="flex gap-1.5">
              <input
                type="number"
                className="input px-2 text-center"
                value={simBotL}
                onChange={(e) => setSimBotL(e.target.value)}
              />
              <input
                type="number"
                className="input px-2 text-center"
                value={simBotW}
                onChange={(e) => setSimBotW(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="label">Jumlah (lembar)</label>
            <input
              type="number"
              min="1"
              className="input font-medium tabular-nums"
              value={simQty}
              onChange={(e) => setSimQty(e.target.value)}
            />
          </div>
          <div className="rounded-lg bg-brand-50 px-3.5 py-2 sm:col-span-3 lg:col-span-1">
            <p className="text-xs font-medium text-brand-700">Estimasi Biaya</p>
            <p className="mt-1 text-base font-semibold text-brand-700 tabular-nums">
              {simResult.totalPrice !== null ? fmtRupiah(simResult.totalPrice) : '—'}
            </p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-3 text-[13px] text-ink-muted">
          <span>
            Status ukuran: <b className="font-medium text-ink">{simResult.dimensionsMatch ? 'Sama (1× pond)' : 'Berbeda (2× pond)'}</b>
          </span>
          <span>·</span>
          <span>
            Total hitungan pond: <b className="font-medium text-ink">{fmtCount(simResult.totalPondCount)} lembar</b>
          </span>
          <span>·</span>
          <span>
            Dasar tagihan (ceil/1.000): <b className="font-medium text-ink">{fmtCount(simResult.billingQuantity)} lembar</b>
          </span>
          <span>·</span>
          <span>
            Tarif:{' '}
            <b className="font-medium text-ink">
              {simPricePer1000 !== null ? `${fmtRupiah(simPricePer1000)} / 1.000` : 'Belum ditetapkan'}
            </b>
          </span>
        </div>
      </div>

      {/* Pencarian */}
      <div className="ui-surface p-4">
        <label className="label" htmlFor="price-q">Cari Customer</label>
        <div className="relative">
          <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
          <input
            id="price-q"
            className="input pl-9"
            placeholder="Nama customer atau perusahaan…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPage(1)
            }}
          />
        </div>
      </div>

      {/* Tabel Pengaturan Harga */}
      <div className="ui-surface overflow-hidden">
        {externalCustomers.length === 0 ? (
          <EmptyState
            title="Belum ada customer luar"
            desc="Tambahkan customer luar di menu Master Customer Luar terlebih dahulu."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="ui-table min-w-[1000px]">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Status Tarif</th>
                  <th>Tarif Saat Ini</th>
                  <th>Atur Tarif / 1.000 Lembar</th>
                  <th>Tanggal Mulai Berlaku</th>
                  <th>Terakhir Diubah</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {paginateItems(externalCustomers, page, DEFAULT_PAGE_SIZE).pageItems.map((c) => {
                  const hasPrice = isValidCustomerPrice(c.pricePer1000)
                  const name = c.customerName || c.name
                  const pendingReviews = reviewInvoicesByCustomer.get(c.id) ?? []
                  const val = getDraftPrice(c.id, c.pricePer1000)
                  const eff = getDraftDate(c.id, c.effectiveDate)
                  const historyCount = customerPriceHistory.filter((h) => h.customerId === c.id).length
                  return (
                    <tr key={c.id}>
                      <td>
                        <p className="font-medium text-ink">{name}</p>
                        <p className="text-xs text-ink-subtle">
                          {c.companyName || c.company || c.id} ·{' '}
                          {c.status === 'inactive' ? 'Nonaktif' : 'Aktif'}
                        </p>
                      </td>
                      <td className="whitespace-nowrap">
                        {hasPrice ? (
                          <Badge tone="success">Valid</Badge>
                        ) : (
                          <Badge tone="warning">Perlu Pemeriksaan</Badge>
                        )}
                      </td>
                      <td className="whitespace-nowrap font-semibold text-ink">
                        {hasPrice ? `${fmtRupiah(c.pricePer1000)} / 1.000` : '—'}
                      </td>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-ink-subtle">Rp</span>
                          <input
                            type="number"
                            min="1"
                            step="1000"
                            disabled={!isOwner || busyId === c.id}
                            placeholder="Belum ditetapkan"
                            className="input-sm w-36 font-medium tabular-nums"
                            value={val}
                            onChange={(e) =>
                              setDraftPrices((prev) => ({ ...prev, [c.id]: e.target.value }))
                            }
                          />
                        </div>
                      </td>
                      <td>
                        <input
                          type="date"
                          disabled={!isOwner || busyId === c.id}
                          className="input-sm text-xs"
                          value={eff}
                          onChange={(e) =>
                            setDraftDates((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                        />
                      </td>
                      <td className="whitespace-nowrap text-xs text-ink-subtle">
                        {c.priceUpdatedAt ? fmtDateTime(c.priceUpdatedAt) : 'Belum pernah diatur'}
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          {isOwner && (
                            <button
                              type="button"
                              disabled={busyId === c.id}
                              onClick={() =>
                                handleSavePrice(c.id, name, c.pricePer1000, c.effectiveDate)
                              }
                              className="btn-primary h-8 px-3 text-[13px]"
                            >
                              {busyId === c.id ? 'Menyimpan…' : 'Simpan'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setHistoryPage(1)
                              setHistoryCustomerId(c.id)
                            }}
                            className="btn-secondary h-8 px-3 text-[13px]"
                          >
                            Riwayat ({historyCount})
                          </button>
                          {isOwner &&
                            hasPrice &&
                            pendingReviews.map((inv) => (
                              <button
                                key={inv.id}
                                type="button"
                                disabled={busyId === c.id}
                                onClick={() =>
                                  handleRegenerateReview(
                                    c.id,
                                    name,
                                    inv.periodStart,
                                    inv.periodEnd,
                                  )
                                }
                                className="btn-outline h-8 px-3 text-[13px]"
                              >
                                Invoice Ulang ({inv.periodStart})
                              </button>
                            ))}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          page={page}
          totalItems={externalCustomers.length}
          pageSize={DEFAULT_PAGE_SIZE}
          onPageChange={setPage}
        />
      </div>

      {/* Modal Riwayat Perubahan Harga */}
      <Modal
        open={Boolean(historyCustomerId)}
        onClose={() => setHistoryCustomerId(null)}
        title={`Riwayat Perubahan Harga — ${historyCustomerName}`}
        subtitle="Semua perubahan tarif per 1.000 lembar dicatat. Invoice periode sebelumnya tidak berubah."
        wide
      >
        {modalHistory.length === 0 ? (
          <EmptyState
            title="Belum ada riwayat perubahan harga"
            desc="Riwayat otomatis tercatat setiap kali Owner menetapkan atau mengubah tarif customer ini."
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="ui-table text-sm">
              <thead>
                <tr>
                  <th>Waktu Ubah</th>
                  <th>Tarif Sebelumnya</th>
                  <th>Tarif Baru</th>
                  <th>Berlaku Mulai</th>
                  <th>Diubah Oleh</th>
                  <th>Catatan</th>
                </tr>
              </thead>
              <tbody>
                {paginateItems(modalHistory, historyPage, DEFAULT_PAGE_SIZE).pageItems.map((h) => (
                  <tr key={h.id}>
                    <td className="whitespace-nowrap text-xs">{fmtDateTime(h.changedAt)}</td>
                    <td className="whitespace-nowrap">
                      {h.previousPricePer1000 !== null
                        ? `${fmtRupiah(h.previousPricePer1000)} / 1.000`
                        : 'Belum ditetapkan'}
                    </td>
                    <td className="whitespace-nowrap font-medium text-emerald-700">
                      {h.newPricePer1000 !== null
                        ? `${fmtRupiah(h.newPricePer1000)} / 1.000`
                        : 'Dikosongkan'}
                    </td>
                    <td className="whitespace-nowrap text-xs">{h.effectiveDate || '—'}</td>
                    <td className="text-xs font-medium">{h.changedByName}</td>
                    <td className="text-xs text-ink-subtle">{h.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              page={historyPage}
              totalItems={modalHistory.length}
              pageSize={DEFAULT_PAGE_SIZE}
              onPageChange={setHistoryPage}
            />
          </div>
        )}
      </Modal>
    </div>
  )
}
