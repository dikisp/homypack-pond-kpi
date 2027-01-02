import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import {
  PERIOD_LABEL,
  effectiveActual,
  effectiveLcDetails,
  filterByPeriod,
  fmtDate,
  fmtDateTime,
  fmtDuration,
  fmtNum,
  fmtTime,
  operatorCanEdit,
  type PeriodPreset,
} from '../engine/kpi'
import {
  STATUS_LABEL,
  type HomypackCancelRequest,
  type PondProduction,
  type ProductionStatus,
} from '../engine/types'
import {
  AlertBox,
  Avatar,
  Badge,
  EmptyState,
  Modal,
  PageHeader,
  Pagination,
  StatusBadge,
  TypeBadge,
  paginateItems,
} from '../components/ui'
import { IconPlus, IconSearch } from '../components/icons'
import { useFeedback } from '../components/FeedbackPopup'

const PAGE_SIZE = 10
const PRESETS: PeriodPreset[] = ['all', 'today', 'yesterday', 'last7', 'thisMonth', 'lastMonth', 'custom']

export default function Riwayat() {
  const {
    user, productions, employees, auditLogs, homypackCancelRequests,
    completeProduction, cancelProduction, deleteProduction,
    syncHomypackMarkUsed, reportHomypackError,
    syncHomypackCancelRequestsFromGroups, approveHomypackCancelRequest, rejectHomypackCancelRequest,
  } = useApp()
  const { showPopup } = useFeedback()
  const [searchParams] = useSearchParams()

  const [preset, setPreset] = useState<PeriodPreset>('all')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [query, setQuery] = useState('')
  const [employeeFilter, setEmployeeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | ProductionStatus>(
    (searchParams.get('status') as ProductionStatus) || 'all',
  )
  const [typeFilter, setTypeFilter] = useState<'all' | 'internal' | 'external'>(
    (searchParams.get('type') as 'internal' | 'external') || 'all',
  )
  const [page, setPage] = useState(1)

  const spStatus = searchParams.get('status')
  const spType = searchParams.get('type')
  const spKey = `${spStatus ?? ''}|${spType ?? ''}`
  const [prevSpKey, setPrevSpKey] = useState(spKey)
  if (spKey !== prevSpKey) {
    setPrevSpKey(spKey)
    setStatusFilter((spStatus as ProductionStatus) || 'all')
    setTypeFilter((spType as 'internal' | 'external') || 'all')
  }

  const [detail, setDetail] = useState<PondProduction | null>(null)
  const [completing, setCompleting] = useState<PondProduction | null>(null)
  const [completeActual, setCompleteActual] = useState('')
  const [completeReject, setCompleteReject] = useState('')
  const [completeNotes, setCompleteNotes] = useState('')
  const [cancelling, setCancelling] = useState<PondProduction | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [deleting, setDeleting] = useState<PondProduction | null>(null)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [hpCancelModal, setHpCancelModal] = useState<{
    req: HomypackCancelRequest
    mode: 'approve' | 'reject'
  } | null>(null)
  const [hpCancelDecisionNote, setHpCancelDecisionNote] = useState('')
  const [notice, setNotice] = useState('')
  const [modalError, setModalError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => setPage(1), [preset, customFrom, customTo, query, employeeFilter, statusFilter, typeFilter])

  const filtered = useMemo(() => {
    if (!user) return []
    let list = productions
    if (user.role === 'operator') list = list.filter((p) => p.employeeId === user.id)
    list = filterByPeriod(list, preset, customFrom, customTo)
    if (employeeFilter !== 'all' && user.role !== 'operator')
      list = list.filter((p) => p.employeeId === employeeFilter)
    if (statusFilter !== 'all') list = list.filter((p) => p.status === statusFilter)
    if (typeFilter !== 'all') list = list.filter((p) => p.customerType === typeFilter)
    const q = query.trim().toLowerCase()
    if (q)
      list = list.filter(
        (p) =>
          p.productName.toLowerCase().includes(q) ||
          p.customerName.toLowerCase().includes(q) ||
          p.employeeName.toLowerCase().includes(q),
      )
    return [...list].sort((a, b) => b.startTime.localeCompare(a.startTime))
  }, [user, productions, preset, customFrom, customTo, employeeFilter, statusFilter, typeFilter, query])

  const { pageItems: pageRows, safePage } = paginateItems(filtered, page, PAGE_SIZE)

  if (!user) return null
  const isOwner = user.role === 'owner'
  const operators = employees.filter((e) => e.role === 'operator')

  const openComplete = (p: PondProduction) => {
    setModalError('')
    setCompleting(p)
    setCompleteActual(String(p.actualOutput || p.estimatedOutput))
    setCompleteReject(String(p.rejectQuantity || 0))
    setCompleteNotes(p.notes)
  }

  const handleComplete = async () => {
    if (!completing) return
    setModalError('')
    const actual = Number(completeActual || 0)
    if (actual < 0 || Number(completeReject || 0) < 0) {
      setModalError('Hasil aktual & reject tidak boleh negatif.')
      return
    }
    setBusy(true)
    try {
      await completeProduction(completing.id, {
        actualOutput: actual,
        rejectQuantity: Number(completeReject || 0),
        notes: completeNotes,
      })
      const msg = `Pekerjaan "${completing.productName}" ditandai SELESAI. Jam selesai tercatat otomatis & data terkunci untuk operator.`
      setNotice(msg)
      setCompleting(null)
      showPopup({ title: 'Pekerjaan Diselesaikan', message: msg, tone: 'success' })
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Gagal menyelesaikan pekerjaan.')
    } finally {
      setBusy(false)
    }
  }

  const handleCancel = async () => {
    if (!cancelling) return
    if (!cancelReason.trim()) {
      setModalError('Alasan pembatalan wajib diisi.')
      return
    }
    setBusy(true)
    try {
      await cancelProduction(cancelling.id, cancelReason.trim())
      const msg = `Pekerjaan "${cancelling.productName}" dibatalkan dengan alasan tercatat di audit log.`
      setNotice(msg)
      setCancelling(null)
      setCancelReason('')
      showPopup({ title: 'Pekerjaan Dibatalkan', message: msg, tone: 'warning' })
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Gagal membatalkan.')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!deleting) return
    if (deleteConfirmText.trim().toUpperCase() !== 'HAPUS') {
      setModalError('Ketik HAPUS untuk mengonfirmasi penghapusan khusus Admin.')
      return
    }
    setBusy(true)
    try {
      await deleteProduction(deleting.id)
      const msg = `Data "${deleting.productName}" dihapus oleh Owner/Admin. Jejaknya tetap ada di audit log.`
      setNotice(msg)
      setDeleting(null)
      setDeleteConfirmText('')
      setDetail(null)
      showPopup({ title: 'Data Produksi Dihapus', message: msg, tone: 'delete' })
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Gagal menghapus.')
    } finally {
      setBusy(false)
    }
  }

  const detailAudits = detail ? auditLogs.filter((a) => a.productionId === detail.id) : []
  const pendingCancelRequests = homypackCancelRequests.filter((r) => r.status === 'pending')

  const handleCheckHomypackCancels = async () => {
    setBusy(true)
    try {
      const res = await syncHomypackCancelRequestsFromGroups()
      const msg =
        res.added > 0
          ? `Ditemukan ${res.added} permintaan pembatalan baru dari HOMYPACK (dicek ${res.checked} grup).`
          : `Sudah dicek ${res.checked} grup HOMYPACK — belum ada permintaan pembatalan baru (${res.summary || 'tidak ada grup'}).`
      setNotice(msg)
      showPopup({
        title: 'Cek Pembatalan HOMYPACK',
        message: msg,
        tone: res.added > 0 ? 'warning' : 'success',
      })
    } catch (e) {
      showPopup({
        title: 'Gagal Cek HOMYPACK',
        message: e instanceof Error ? e.message : 'Gagal menghubungi API HOMYPACK.',
        tone: 'warning',
      })
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmHomypackDecision = async () => {
    if (!hpCancelModal) return
    setModalError('')
    if (hpCancelModal.mode === 'reject' && !hpCancelDecisionNote.trim()) {
      setModalError('Alasan penolakan pembatalan wajib diisi.')
      return
    }
    setBusy(true)
    try {
      if (hpCancelModal.mode === 'approve') {
        const res = await approveHomypackCancelRequest(
          hpCancelModal.req.id,
          hpCancelDecisionNote,
        )
        const syncText = res.homypackNotified
          ? 'Konfirmasi terkirim ke HOMYPACK.'
          : `Status tersimpan di ERP Pond (${res.homypackNotifyError || 'endpoint balik HOMYPACK belum aktif'}).`
        const msg = `Pembatalan ${hpCancelModal.req.groupId} disetujui (${res.cancelledJobs} pekerjaan dibatalkan). ${syncText}`
        setNotice(msg)
        setHpCancelModal(null)
        setHpCancelDecisionNote('')
        showPopup({ title: 'Pembatalan HOMYPACK Disetujui', message: msg, tone: 'success' })
      } else {
        const res = await rejectHomypackCancelRequest(
          hpCancelModal.req.id,
          hpCancelDecisionNote,
        )
        const syncText = res.homypackNotified
          ? 'Penolakan terkirim ke HOMYPACK.'
          : `Status penolakan tersimpan di ERP Pond (${res.homypackNotifyError || 'endpoint balik HOMYPACK belum aktif'}).`
        const msg = `Permintaan pembatalan ${hpCancelModal.req.groupId} ditolak — pekerjaan pond tetap berjalan. ${syncText}`
        setNotice(msg)
        setHpCancelModal(null)
        setHpCancelDecisionNote('')
        showPopup({ title: 'Pembatalan HOMYPACK Ditolak', message: msg, tone: 'warning' })
      }
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Gagal memproses keputusan pembatalan.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Semua Catatan Mesin Pond"
        title="Riwayat Produksi"
        description={
          <>
            {user.role === 'operator'
              ? 'Menampilkan pekerjaan milik Anda saja.'
              : 'Menampilkan pekerjaan seluruh operator.'}{' '}
            Total <b className="font-medium text-ink">{filtered.length}</b> data sesuai filter.
          </>
        }
        actions={
          (user.role === 'owner' || user.role === 'operator') && (
            <div className="no-print flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleCheckHomypackCancels}
                className="btn-secondary"
              >
                Cek Pembatalan HOMYPACK
              </button>
              <Link to="/input" className="btn-primary">
                <IconPlus className="h-4 w-4" />
                Input Produksi Baru
              </Link>
            </div>
          )
        }
      />

      {pendingCancelRequests.length > 0 && (
        <AlertBox tone="amber">
          <div className="space-y-2.5">
            <p className="font-semibold">
              Permintaan Pembatalan dari HOMYPACK ({pendingCancelRequests.length} menunggu konfirmasi ERP Pond)
            </p>
            <div className="space-y-2">
              {pendingCancelRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-white/80 px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink">
                      {req.groupId} <span className="text-xs font-normal text-ink-subtle">(v{req.version})</span>
                    </p>
                    <p className="text-xs text-ink-muted">
                      Diminta oleh <b>{req.requestedBy}</b> · {fmtDateTime(req.requestedAt)} · Alasan: {req.reason}
                    </p>
                    {req.productionIds.length > 0 && (
                      <p className="font-mono text-[11px] text-ink-subtle">
                        Job ERP Pond terkait: {req.productionIds.join(', ')}
                      </p>
                    )}
                  </div>
                  {(user.role === 'owner' || user.role === 'operator') && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setModalError('')
                          setHpCancelDecisionNote('')
                          setHpCancelModal({ req, mode: 'approve' })
                        }}
                        className="btn-danger h-8 px-3 text-xs"
                      >
                        Setujui Batal
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setModalError('')
                          setHpCancelDecisionNote('')
                          setHpCancelModal({ req, mode: 'reject' })
                        }}
                        className="btn-secondary h-8 px-3 text-xs"
                      >
                        Tolak (Tetap Jalan)
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </AlertBox>
      )}

      {notice && (
        <AlertBox tone="emerald">
          <div className="flex items-center justify-between gap-3">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice('')}
              className="shrink-0 text-[13px] font-medium text-emerald-700 hover:underline"
            >
              Tutup
            </button>
          </div>
        </AlertBox>
      )}

      {/* Filter */}
      <div className="ui-surface space-y-4 p-4 no-print">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset(p)}
                className={`h-8 rounded-md px-3 text-[13px] font-medium transition duration-150 ${
                  preset === p
                    ? 'bg-surface text-ink shadow-surface'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {PERIOD_LABEL[p]}
              </button>
            ))}
          </div>
          {preset === 'custom' && (
            <span className="flex flex-wrap items-center gap-2">
              <input type="date" className="input-sm" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
              <span className="text-[13px] text-ink-subtle">s/d</span>
              <input type="date" className="input-sm" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </span>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <label className="label" htmlFor="q">Pencarian Produk / Pelanggan</label>
            <div className="relative">
              <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="q"
                className="input pl-9"
                placeholder="Nama produk, pelanggan, atau operator…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="empF">Nama Karyawan</label>
            <select
              id="empF"
              className="input"
              value={employeeFilter}
              onChange={(e) => setEmployeeFilter(e.target.value)}
              disabled={user.role === 'operator'}
            >
              <option value="all">Semua Karyawan</option>
              {operators.map((e) => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="statusF">Status Pekerjaan</label>
            <select
              id="statusF"
              className="input"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as never)}
            >
              <option value="all">Semua Status</option>
              <option value="pending">Belum Dikerjakan</option>
              <option value="in_progress">Sedang Dikerjakan</option>
              <option value="completed">Selesai</option>
              <option value="cancelled">Dibatalkan</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="typeF">Jenis Pekerjaan</label>
            <select
              id="typeF"
              className="input"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as never)}
            >
              <option value="all">Semua Jenis</option>
              <option value="internal">Internal HOMYPACK</option>
              <option value="external">Eksternal / Luar</option>
            </select>
          </div>
        </div>
      </div>

      {/* Tabel (.ui-table) */}
      <div className="ui-surface overflow-hidden">
        {pageRows.length === 0 ? (
          <EmptyState
            title="Tidak ada data pada filter ini"
            desc="Coba ubah periode atau filter, atau mulai pekerjaan baru dari menu Input Produksi Pond."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="ui-table min-w-[980px]">
              <thead>
                <tr>
                  <th>Tanggal &amp; Jam</th>
                  <th>Operator</th>
                  <th>Produk / Pelanggan</th>
                  <th>Spesifikasi Pond</th>
                  <th>Lembar / LC</th>
                  <th className="text-right">Estimasi → Aktual</th>
                  <th className="text-right">Reject</th>
                  <th>Status</th>
                  <th className="no-print">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((p) => {
                  const canEdit = operatorCanEdit(user.role, p, user.id)
                  const canComplete =
                    (p.status === 'in_progress' || p.status === 'pending') &&
                    (isOwner || (user.role === 'operator' && p.employeeId === user.id))
                  const canCancel =
                    p.status !== 'cancelled' &&
                    (isOwner || (user.role === 'operator' && p.employeeId === user.id && (p.status === 'in_progress' || p.status === 'pending')))
                  const lc = effectiveLcDetails(p)
                  return (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap">
                        <p className="font-medium text-ink">{fmtDate(p.startTime)}</p>
                        <p className="text-xs text-ink-subtle">
                          {fmtTime(p.startTime)}{p.endTime ? ` → ${fmtTime(p.endTime)}` : ' → …'}
                        </p>
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <Avatar name={p.employeeName} size="sm" />
                          <span className="font-medium text-ink">{p.employeeName}</span>
                        </div>
                      </td>
                      <td>
                        <p className="font-medium text-ink">{p.productName}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-subtle">
                          {p.customerName} <TypeBadge type={p.customerType} />
                          {p.homypackGroupId && (
                            <Badge
                              tone={
                                p.homypackSyncStatus === 'pending_mark_used' ||
                                p.homypackSyncStatus === 'error'
                                  ? 'warning'
                                  : p.homypackSyncStatus === 'conflict'
                                    ? 'danger'
                                    : 'brand'
                              }
                            >
                              {p.homypackGroupId} (v{p.homypackVersion ?? 1})
                            </Badge>
                          )}
                          {p.homypackCancelStatus === 'pending' && (
                            <Badge tone="warning">Minta Batal HOMYPACK</Badge>
                          )}
                          {p.homypackCancelStatus === 'rejected' && (
                            <Badge tone="danger">Batal Ditolak</Badge>
                          )}
                        </p>
                      </td>
                      <td className="whitespace-nowrap text-[13px]">
                        <p>
                          Atas <b>{p.topLength}×{p.topWidth}</b> · Bawah <b>{p.bottomLength}×{p.bottomWidth}</b> cm
                        </p>
                        <p className="text-xs text-ink-subtle">{p.upCount} Up per lembar</p>
                      </td>
                      <td className="whitespace-nowrap">
                        <p>
                          <b className="font-medium text-ink">{fmtNum(p.sheetQuantity)}</b>{' '}
                          <span className="text-ink-subtle">× {p.upCount}</span>
                        </p>
                        <p className="mt-0.5 text-xs font-medium text-brand-700">
                          {fmtNum(lc.totalLC)} LC <span className="text-ink-subtle">({lc.multiplier}×)</span>
                        </p>
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <p className="text-xs text-ink-subtle">{fmtNum(p.estimatedOutput)} pcs</p>
                        <p className="font-semibold text-emerald-700">{fmtNum(effectiveActual(p))} pcs</p>
                      </td>
                      <td className="text-right">
                        <span className={p.rejectQuantity > 0 ? 'font-medium text-rose-700' : 'text-ink-subtle'}>
                          {fmtNum(p.rejectQuantity)}
                        </span>
                      </td>
                      <td><StatusBadge status={p.status} /></td>
                      <td className="no-print">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => { setDetail(p); setModalError('') }}
                            className="btn-secondary h-8 px-3 text-[13px]"
                          >
                            Detail
                          </button>
                          {canComplete && (
                            <button
                              type="button"
                              onClick={() => openComplete(p)}
                              className="btn-success h-8 px-3 text-[13px]"
                            >
                              Selesaikan
                            </button>
                          )}
                          {canEdit && (
                            <Link to={`/input?id=${p.id}`} className="btn-outline h-8 px-3 text-[13px]">
                              Edit
                            </Link>
                          )}
                          {canCancel && (
                            <button
                              type="button"
                              onClick={() => { setCancelling(p); setCancelReason(''); setModalError('') }}
                              className="btn-ghost h-8 px-3 text-[13px] text-amber-800 hover:bg-amber-50 hover:text-amber-900"
                            >
                              Batalkan
                            </button>
                          )}
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => { setDeleting(p); setDeleteConfirmText(''); setModalError('') }}
                              className="btn-danger h-8 px-3 text-[13px]"
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <Pagination
          page={safePage}
          totalItems={filtered.length}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
        />
      </div>

      {/* Modal Detail */}
      <Modal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail?.productName ?? ''}
        subtitle={detail ? `${detail.employeeName} · ${detail.customerName}` : undefined}
        wide
      >
        {detail && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={detail.status} />
              <TypeBadge type={detail.customerType} />
              <span className="font-mono text-xs text-ink-subtle">
                ID: {detail.id} · dibuat {fmtDateTime(detail.createdAt)}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { l: 'Operator (Otomatis dari Akun)', v: detail.employeeName },
                { l: 'Nama Produk', v: detail.productName },
                { l: 'Pemilik Barang / Pelanggan', v: detail.customerName },
                { l: 'Jenis Pekerjaan', v: detail.customerType === 'internal' ? 'Internal HOMYPACK' : 'Eksternal / Pelanggan Luar' },
                { l: 'Ukuran Atas (P×L cm)', v: `${detail.topLength} × ${detail.topWidth}` },
                { l: 'Ukuran Bawah (P×L cm)', v: `${detail.bottomLength} × ${detail.bottomWidth}` },
                { l: 'Jumlah Up', v: `${detail.upCount} Up / lembar` },
                { l: 'Jumlah Lembar Pond', v: `${fmtNum(detail.sheetQuantity)} lembar` },
                (() => {
                  const lc = effectiveLcDetails(detail)
                  return {
                    l: 'Total LC (Atas vs Bawah)',
                    v: `${fmtNum(lc.totalLC)} LC (${lc.multiplier}× — ${lc.dimensionsMatch ? 'ukuran sama' : 'ukuran berbeda'})`,
                  }
                })(),
                { l: 'Estimasi Hasil', v: `${fmtNum(detail.estimatedOutput)} pcs (${fmtNum(detail.sheetQuantity)} × ${detail.upCount})` },
                { l: 'Hasil Aktual', v: detail.actualOutput ? `${fmtNum(detail.actualOutput)} pcs` : '(belum dicatat)' },
                { l: 'Reject / Rusak', v: `${fmtNum(detail.rejectQuantity)} pcs` },
                { l: 'Jam Mulai', v: fmtDateTime(detail.startTime) },
                { l: 'Jam Selesai', v: detail.endTime ? fmtDateTime(detail.endTime) : '— (masih berjalan)' },
                { l: 'Durasi Pengerjaan', v: fmtDuration(detail.startTime, detail.endTime) },
              ].map((f) => (
                <div key={f.l} className="rounded-lg border border-line bg-surface-muted px-3.5 py-2.5">
                  <p className="text-xs font-medium text-ink-muted">{f.l}</p>
                  <p className="mt-0.5 text-sm font-medium text-ink">{f.v}</p>
                </div>
              ))}
            </div>

            {detail.notes && (
              <AlertBox tone="amber">
                <p className="text-xs font-medium">Catatan Pekerjaan</p>
                <p className="mt-1 whitespace-pre-line text-sm">{detail.notes}</p>
              </AlertBox>
            )}
            {detail.status === 'cancelled' && detail.cancelReason && (
              <AlertBox tone="rose">
                Alasan dibatalkan: <b>{detail.cancelReason}</b>
              </AlertBox>
            )}
            {detail.homypackGroupId && (
              <AlertBox
                tone={
                  detail.homypackSyncStatus === 'pending_mark_used' ||
                  detail.homypackSyncStatus === 'error'
                    ? 'amber'
                    : detail.homypackSyncStatus === 'conflict'
                      ? 'rose'
                      : 'sky'
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold">
                      Integrasi Layouting HOMYPACK: {detail.homypackGroupId} (v
                      {detail.homypackVersion ?? 1})
                    </p>
                    <p className="mt-0.5 font-mono text-xs">
                      Produk: {detail.homypackProductId} · Ref: {detail.pondJobRef || '—'} · Status:{' '}
                      {detail.homypackSyncStatus || 'synced'}
                    </p>
                    {detail.homypackSyncError && (
                      <p className="mt-0.5 text-xs">{detail.homypackSyncError}</p>
                    )}
                  </div>
                  {(detail.homypackSyncStatus === 'pending_mark_used' ||
                    detail.homypackSyncStatus === 'error') && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true)
                          setModalError('')
                          try {
                            const updated = await syncHomypackMarkUsed(detail.id)
                            setDetail(updated)
                            showPopup({
                              title: 'Sync HOMYPACK Berhasil',
                              message: `Ref ${updated.pondJobRef} tersinkron ke HOMYPACK.`,
                              tone: 'success',
                            })
                          } catch (e) {
                            setModalError(e instanceof Error ? e.message : 'Gagal retry sync.')
                          } finally {
                            setBusy(false)
                          }
                        }}
                        className="btn-primary h-8 px-3 text-xs"
                      >
                        Retry Sync
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (!detail.homypackGroupId) return
                          setBusy(true)
                          try {
                            await reportHomypackError(
                              detail.homypackGroupId,
                              detail.homypackSyncError || 'Gagal sinkronisasi dari ERP Pond',
                              detail.id,
                            )
                            showPopup({
                              title: 'Error Dilaporkan ke HOMYPACK',
                              message: `Kelompok ${detail.homypackGroupId} dilaporkan ke dashboard HOMYPACK.`,
                              tone: 'warning',
                            })
                          } catch (e) {
                            setModalError(e instanceof Error ? e.message : 'Gagal lapor error.')
                          } finally {
                            setBusy(false)
                          }
                        }}
                        className="btn-secondary h-8 px-3 text-xs"
                      >
                        Lapor Error
                      </button>
                    </div>
                  )}
                </div>
              </AlertBox>
            )}

            <div>
              <h4 className="mb-2 text-sm font-semibold text-ink">Riwayat Perubahan (Audit Log)</h4>
              {detailAudits.length === 0 ? (
                <p className="text-[13px] text-ink-subtle">Belum ada riwayat perubahan tercatat.</p>
              ) : (
                <div className="space-y-2">
                  {detailAudits.map((a) => (
                    <div key={a.id} className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm">
                      <p>
                        <b className="font-medium text-ink">{a.changedByName}</b>{' '}
                        <span className="text-ink-subtle">({STATUS_LABEL[a.updatedData?.status ?? 'in_progress'] ? '' : ''}{a.action})</span>{' '}
                        · {fmtDateTime(a.changedAt)}
                      </p>
                      {a.note && <p className="mt-0.5 text-xs text-ink-subtle">{a.note}</p>}
                      {a.previousData && a.updatedData && (
                        <p className="mt-1 text-xs leading-relaxed text-ink-subtle">
                          Sebelum: {summaryOf(a.previousData)} → Sesudah: {summaryOf(a.updatedData)}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="no-print flex flex-wrap gap-2 border-t border-line pt-4">
              {operatorCanEdit(user.role, detail, user.id) && (
                <Link to={`/input?id=${detail.id}`} onClick={() => setDetail(null)} className="btn-secondary">
                  Edit Pekerjaan
                </Link>
              )}
              {detail.status === 'in_progress' &&
                (isOwner || (user.role === 'operator' && detail.employeeId === user.id)) && (
                  <button
                    type="button"
                    onClick={() => { setDetail(null); openComplete(detail) }}
                    className="btn-primary"
                  >
                    Selesaikan Pekerjaan
                  </button>
                )}
              <button type="button" onClick={() => setDetail(null)} className="btn-ghost ml-auto">
                Tutup
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Selesaikan */}
      <Modal
        open={Boolean(completing)}
        onClose={() => !busy && setCompleting(null)}
        title="Selesaikan Pekerjaan"
        subtitle={completing ? `${completing.productName} — estimasi ${fmtNum(completing.estimatedOutput)} pcs` : undefined}
      >
        {completing && (
          <div className="space-y-4">
            {modalError && <AlertBox tone="rose">{modalError}</AlertBox>}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="cActual">Hasil Aktual (pcs) *</label>
                <input id="cActual" type="number" min="0" className="input" value={completeActual} onChange={(e) => setCompleteActual(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="cReject">Reject (pcs)</label>
                <input id="cReject" type="number" min="0" className="input" value={completeReject} onChange={(e) => setCompleteReject(e.target.value)} />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="cNotes">Catatan</label>
              <textarea id="cNotes" rows={3} className="input" value={completeNotes} onChange={(e) => setCompleteNotes(e.target.value)} />
            </div>
            <AlertBox tone="sky">
              Jam selesai akan tercatat otomatis ({fmtTime(new Date().toISOString())} WIB server) dan terkunci permanen bagi operator.
            </AlertBox>
            <div className="flex gap-2">
              <button type="button" onClick={() => setCompleting(null)} disabled={busy} className="btn-secondary flex-1">
                Batal
              </button>
              <button type="button" onClick={handleComplete} disabled={busy} className="btn-primary flex-1">
                {busy ? 'Menyimpan…' : 'Tandai Selesai'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Batalkan */}
      <Modal
        open={Boolean(cancelling)}
        onClose={() => !busy && setCancelling(null)}
        title="Batalkan Pekerjaan"
        subtitle={cancelling ? cancelling.productName : undefined}
      >
        <div className="space-y-4">
          {modalError && <AlertBox tone="rose">{modalError}</AlertBox>}
          <div>
            <label className="label" htmlFor="cancelReason">Alasan Pembatalan *</label>
            <textarea
              id="cancelReason"
              rows={3}
              className="input"
              placeholder="mis. Mesin pond rusak, pelanggan membatalkan order, salah bahan…"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              autoFocus
            />
            <p className="label-hint">Alasan wajib tercatat agar dapat ditelusuri di audit log.</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setCancelling(null)} disabled={busy} className="btn-secondary flex-1">
              Kembali
            </button>
            <button type="button" onClick={handleCancel} disabled={busy} className="btn-danger flex-1">
              {busy ? 'Memproses…' : 'Ya, Batalkan Pekerjaan'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Hapus (khusus Owner) */}
      <Modal
        open={Boolean(deleting)}
        onClose={() => !busy && setDeleting(null)}
        title="Hapus Data Produksi?"
        subtitle="Konfirmasi khusus Admin / Owner"
      >
        <div className="space-y-4">
          {modalError && <AlertBox tone="rose">{modalError}</AlertBox>}
          <AlertBox tone="rose">
            Data <b>{deleting?.productName}</b> ({deleting?.employeeName},{' '}
            {deleting ? fmtDate(deleting.startTime) : ''}) akan dihapus permanen dari perhitungan KPI.
            Jejak penghapusan tetap tersimpan di audit log.
          </AlertBox>
          <div>
            <label className="label" htmlFor="delConfirm">
              Ketik <b>HAPUS</b> untuk mengonfirmasi:
            </label>
            <input
              id="delConfirm"
              className="input"
              placeholder="HAPUS"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setDeleting(null)} disabled={busy} className="btn-secondary flex-1">
              Batal
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={busy || deleteConfirmText.trim().toUpperCase() !== 'HAPUS'}
              className="btn-danger flex-1"
            >
              {busy ? 'Menghapus…' : 'Ya, Hapus Permanen'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Konfirmasi Keputusan Pembatalan HOMYPACK */}
      <Modal
        open={Boolean(hpCancelModal)}
        onClose={() => !busy && setHpCancelModal(null)}
        title={
          hpCancelModal?.mode === 'approve'
            ? `Setujui Pembatalan ${hpCancelModal.req.groupId}?`
            : `Tolak Pembatalan ${hpCancelModal?.req.groupId}?`
        }
        subtitle={hpCancelModal?.req.reason}
      >
        {hpCancelModal && (
          <div className="space-y-4">
            {modalError && <AlertBox tone="rose">{modalError}</AlertBox>}
            <AlertBox tone={hpCancelModal.mode === 'approve' ? 'rose' : 'amber'}>
              {hpCancelModal.mode === 'approve'
                ? `Pekerjaan ERP Pond terkait grup ${hpCancelModal.req.groupId} akan diubah menjadi Dibatalkan dan konfirmasi dikirim kembali ke HOMYPACK.`
                : `Pekerjaan ERP Pond untuk grup ${hpCancelModal.req.groupId} tetap berjalan/aktif dan penolakan dikirim ke HOMYPACK.`}
            </AlertBox>
            <div>
              <label className="label" htmlFor="hpCancelNote">
                {hpCancelModal.mode === 'approve'
                  ? 'Catatan Persetujuan (opsional)'
                  : 'Alasan Penolakan (wajib diisi) *'}
              </label>
              <textarea
                id="hpCancelNote"
                rows={3}
                className="input resize-y"
                placeholder={
                  hpCancelModal.mode === 'approve'
                    ? 'mis. Mesin belum jalan, pembatalan disetujui'
                    : 'mis. Bahan sudah terlanjur dipotong / dipond di mesin'
                }
                value={hpCancelDecisionNote}
                onChange={(e) => setHpCancelDecisionNote(e.target.value)}
                autoFocus
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setHpCancelModal(null)}
                className="btn-secondary flex-1"
              >
                Kembali
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmHomypackDecision}
                className={hpCancelModal.mode === 'approve' ? 'btn-danger flex-1' : 'btn-primary flex-1'}
              >
                {busy
                  ? 'Memproses…'
                  : hpCancelModal.mode === 'approve'
                    ? 'Ya, Setujui Pembatalan'
                    : 'Ya, Tolak & Lanjutkan Kerja'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

function summaryOf(d: Partial<PondProduction>): string {
  const parts: string[] = []
  if (d.status) parts.push(`status=${d.status}`)
  if (d.sheetQuantity !== undefined) parts.push(`lembar=${d.sheetQuantity}`)
  if (d.totalLC !== undefined) parts.push(`LC=${d.totalLC}`)
  if (d.upCount !== undefined) parts.push(`up=${d.upCount}`)
  if (d.estimatedOutput !== undefined) parts.push(`estimasi=${d.estimatedOutput}`)
  if (d.actualOutput !== undefined) parts.push(`aktual=${d.actualOutput}`)
  if (d.rejectQuantity !== undefined) parts.push(`reject=${d.rejectQuantity}`)
  if (d.productName) parts.push(`produk=${d.productName}`)
  if (d.endTime) parts.push(`selesai=${fmtDateTime(d.endTime)}`)
  return parts.join(' · ') || '—'
}
