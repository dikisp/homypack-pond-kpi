import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import { fmtCount, fmtRupiah, isValidCustomerPrice, todayWibYmd } from '../engine/billing'
import { fmtDateTime, fmtNum } from '../engine/kpi'
import type { Customer } from '../engine/types'
import {
  AlertBox,
  Badge,
  DEFAULT_PAGE_SIZE,
  EmptyState,
  Modal,
  PageHeader,
  Pagination,
  StatusBadge,
  paginateItems,
} from '../components/ui'
import { IconPlus, IconSearch } from '../components/icons'
import { useFeedback } from '../components/FeedbackPopup'

interface CustomerForm {
  customerName: string
  companyName: string
  phone: string
  address: string
  notes: string
  status: 'active' | 'inactive'
  pricePer1000: string
  effectiveDate: string
}

const emptyForm = (): CustomerForm => ({
  customerName: '',
  companyName: '',
  phone: '',
  address: '',
  notes: '',
  status: 'active',
  pricePer1000: '',
  effectiveDate: todayWibYmd(),
})

export default function CustomerLuar() {
  const {
    user,
    customers,
    customerPriceHistory,
    productions,
    createCustomer,
    updateCustomer,
    deleteCustomer,
  } = useApp()
  const { showPopup } = useFeedback()

  const [searchParams] = useSearchParams()
  const customerKind: 'internal' | 'external' =
    searchParams.get('type') === 'internal' ? 'internal' : 'external'

  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')
  const [page, setPage] = useState(1)
  const [detailJobPage, setDetailJobPage] = useState(1)
  const [prevKind, setPrevKind] = useState(customerKind)
  if (prevKind !== customerKind) {
    setPrevKind(customerKind)
    setPage(1)
  }
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState<CustomerForm>(emptyForm)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [editForm, setEditForm] = useState<CustomerForm>(emptyForm)
  const [detail, setDetail] = useState<Customer | null>(null)
  const [deleting, setDeleting] = useState<Customer | null>(null)

  const externalCustomers = useMemo(
    () => customers.filter((c) => c.type === customerKind),
    [customers, customerKind],
  )

  const jobCountByCustomer = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of productions) {
      if (p.customerType !== 'external') continue
      const key = p.customerId || p.customerName.trim().toLowerCase()
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return map
  }, [productions])

  const missingPriceCustomers = useMemo(
    () =>
      externalCustomers.filter(
        (c) => c.status !== 'inactive' && !isValidCustomerPrice(c.pricePer1000),
      ),
    [externalCustomers],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return externalCustomers.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false
      if (!q) return true
      return (
        (c.customerName || c.name).toLowerCase().includes(q) ||
        (c.companyName || c.company || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
      )
    })
  }, [externalCustomers, query, statusFilter])

  const detailJobs = useMemo(() => {
    if (!detail) return []
    return productions
      .filter(
        (p) =>
          p.customerType === 'external' &&
          (p.customerId === detail.id ||
            p.customerName.trim().toLowerCase() ===
              (detail.customerName || detail.name).trim().toLowerCase()),
      )
      .sort((a, b) => b.startTime.localeCompare(a.startTime))
  }, [detail, productions])

  const detailPriceHistory = useMemo(() => {
    if (!detail) return []
    return customerPriceHistory.filter((h) => h.customerId === detail.id)
  }, [detail, customerPriceHistory])

  if (!user || (user.role !== 'owner' && user.role !== 'viewer')) {
    return <AlertBox tone="rose">Halaman ini khusus Owner/Admin dan Viewer.</AlertBox>
  }

  const isOwner = user.role === 'owner'

  const getJobsFor = (c: Customer) =>
    jobCountByCustomer.get(c.id) ??
    jobCountByCustomer.get((c.customerName || c.name).trim().toLowerCase()) ??
    0

  const handleCreate = async () => {
    setError('')
    if (!form.customerName.trim()) {
      setError('Nama customer wajib diisi.')
      return
    }
    const parsedPrice = form.pricePer1000.trim() ? Number(form.pricePer1000) : null
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) {
      setError('Harga per 1.000 lembar harus lebih dari 0, atau kosongkan bila belum ditetapkan.')
      return
    }
    setBusy(true)
    try {
      const created = await createCustomer({
        customerName: form.customerName,
        type: 'external',
        companyName: form.companyName,
        phone: form.phone,
        address: form.address,
        notes: form.notes,
        status: form.status,
        pricePer1000: parsedPrice,
        effectiveDate: parsedPrice !== null ? (form.effectiveDate || todayWibYmd()) : null,
      })
      const msg =
        parsedPrice === null
          ? `Customer "${created.customerName}" ditambahkan tanpa harga default. Tetapkan harga per 1.000 lembar sebelum invoice otomatis dikirim.`
          : `Customer "${created.customerName}" ditambahkan dengan tarif ${fmtRupiah(parsedPrice)} / 1.000 lembar.`
      setNotice(msg)
      setShowCreate(false)
      setForm(emptyForm())
      showPopup({ title: 'Customer Berhasil Ditambahkan', message: msg, tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menambah customer.')
    } finally {
      setBusy(false)
    }
  }

  const openEdit = (c: Customer) => {
    setError('')
    setEditing(c)
    setEditForm({
      customerName: c.customerName || c.name,
      companyName: c.companyName || c.company || '',
      phone: c.phone || '',
      address: c.address || '',
      notes: c.notes || '',
      status: c.status === 'inactive' ? 'inactive' : 'active',
      pricePer1000: isValidCustomerPrice(c.pricePer1000) ? String(c.pricePer1000) : '',
      effectiveDate: c.effectiveDate || todayWibYmd(),
    })
  }

  const handleSaveEdit = async () => {
    if (!editing) return
    setError('')
    if (!editForm.customerName.trim()) {
      setError('Nama customer wajib diisi.')
      return
    }
    const parsedPrice = editForm.pricePer1000.trim() ? Number(editForm.pricePer1000) : null
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) {
      setError('Harga per 1.000 lembar harus lebih dari 0, atau kosongkan.')
      return
    }
    setBusy(true)
    try {
      await updateCustomer(editing.id, {
        customerName: editForm.customerName,
        name: editForm.customerName,
        companyName: editForm.companyName,
        company: editForm.companyName,
        phone: editForm.phone,
        address: editForm.address,
        notes: editForm.notes,
        status: editForm.status,
        pricePer1000: parsedPrice,
        effectiveDate: parsedPrice !== null ? (editForm.effectiveDate || todayWibYmd()) : null,
      })
      const msg = `Data customer "${editForm.customerName}" diperbarui.`
      setNotice(msg)
      setEditing(null)
      showPopup({ title: 'Perubahan Customer Disimpan', message: msg, tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal mengubah customer.')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!deleting) return
    setBusy(true)
    try {
      await deleteCustomer(deleting.id)
      const msg = `Customer "${deleting.customerName || deleting.name}" dihapus.`
      setNotice(msg)
      setDeleting(null)
      if (detail?.id === deleting.id) setDetail(null)
      showPopup({ title: 'Customer Dihapus', message: msg, tone: 'delete' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menghapus customer.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Customer Luar & Billing Mingguan"
        title={
          customerKind === 'internal'
            ? 'Master Data Customer Internal'
            : 'Master Data Customer Luar'
        }
        description={
          customerKind === 'internal'
            ? 'Daftar entitas internal HOMYPACK untuk pencatatan produksi stok sendiri.'
            : 'Kelola profil customer luar, nomor WhatsApp, dan tarif jasa pond per 1.000 lembar.'
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/harga-jasa" className="btn-secondary">
              Pengaturan Harga &amp; Simulasi
            </Link>
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setError('')
                  setForm(emptyForm())
                  setShowCreate(true)
                }}
                className="btn-primary"
              >
                <IconPlus className="h-4 w-4" />
                Tambah Customer Luar
              </button>
            )}
          </div>
        }
      />

      {missingPriceCustomers.length > 0 && (
        <AlertBox tone="amber">
          <b>Peringatan Harga Belum Ditetapkan:</b> Ada{' '}
          <b>{missingPriceCustomers.length} customer aktif</b> tanpa tarif per 1.000 lembar (
          {missingPriceCustomers.map((c) => c.customerName || c.name).join(', ')}). Sistem{' '}
          <b>tidak membuat harga default otomatis</b> dan <b>tidak mengirim invoice otomatis</b>{' '}
          sebelum harga ditentukan di{' '}
          <Link to="/harga-jasa" className="font-medium underline">
            Harga Jasa Per Customer
          </Link>
          .
        </AlertBox>
      )}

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

      {/* Filter */}
      <div className="ui-surface grid gap-3 p-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="cust-q">Cari Customer</label>
          <div className="relative">
            <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
            <input
              id="cust-q"
              className="input pl-9"
              placeholder="Nama customer, perusahaan, nomor WA, atau customerId…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(1)
              }}
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="cust-status">Status</label>
          <select
            id="cust-status"
            className="input"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')
              setPage(1)
            }}
          >
            <option value="all">Semua Status</option>
            <option value="active">Aktif</option>
            <option value="inactive">Nonaktif</option>
          </select>
        </div>
      </div>

      {/* Tabel */}
      <div className="ui-surface overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            title="Belum ada customer luar sesuai filter"
            desc="Tambahkan customer luar baru untuk mulai mengatur tarif per 1.000 lembar dan tagihan mingguan."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="ui-table min-w-[940px]">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Perusahaan</th>
                  <th>No. WhatsApp</th>
                  <th>Tarif / 1.000 Lembar</th>
                  <th>Berlaku Mulai</th>
                  <th className="text-right">Pekerjaan</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {paginateItems(filtered, page, DEFAULT_PAGE_SIZE).pageItems.map((c) => {
                  const hasPrice = isValidCustomerPrice(c.pricePer1000)
                  return (
                    <tr key={c.id}>
                      <td>
                        <p className="font-medium text-ink">{c.customerName || c.name}</p>
                        <p className="font-mono text-xs text-ink-subtle">ID: {c.customerId || c.id}</p>
                      </td>
                      <td>{c.companyName || c.company || '—'}</td>
                      <td className="whitespace-nowrap font-mono text-xs">
                        {c.phone || <span className="text-amber-700">Belum diisi</span>}
                      </td>
                      <td className="whitespace-nowrap">
                        {hasPrice ? (
                          <span className="font-semibold text-emerald-700">
                            {fmtRupiah(c.pricePer1000)} / 1.000
                          </span>
                        ) : (
                          <Badge tone="warning">Harga Belum Ditetapkan</Badge>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-xs text-ink-subtle">
                        {c.effectiveDate || '—'}
                      </td>
                      <td className="text-right">{fmtCount(getJobsFor(c))} job</td>
                      <td>
                        <Badge tone={c.status === 'inactive' ? 'neutral' : 'success'}>
                          {c.status === 'inactive' ? 'Nonaktif' : 'Aktif'}
                        </Badge>
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setDetailJobPage(1)
                              setDetail(c)
                            }}
                            className="btn-secondary h-8 px-3 text-[13px]"
                          >
                            Detail
                          </button>
                          {isOwner && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(c)}
                                className="btn-outline h-8 px-3 text-[13px]"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setError('')
                                  setDeleting(c)
                                }}
                                className="btn-danger h-8 px-3 text-[13px]"
                              >
                                Hapus
                              </button>
                            </>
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
        <Pagination
          page={page}
          totalItems={filtered.length}
          pageSize={DEFAULT_PAGE_SIZE}
          onPageChange={setPage}
        />
      </div>

      {/* Modal Create */}
      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Tambah Customer Luar"
        subtitle="Harga jasa pond per 1.000 lembar tidak diisi otomatis — isi manual bila sudah disepakati."
      >
        <div className="space-y-3">
          {error && <AlertBox tone="rose">{error}</AlertBox>}
          <div>
            <label className="label">Nama Customer *</label>
            <input
              className="input"
              placeholder="mis. Toko Berkah Jaya"
              value={form.customerName}
              onChange={(e) => setForm({ ...form, customerName: e.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Nama Perusahaan</label>
              <input
                className="input"
                placeholder="mis. CV Berkah Jaya"
                value={form.companyName}
                onChange={(e) => setForm({ ...form, companyName: e.target.value })}
              />
            </div>
            <div>
              <label className="label">No. WhatsApp</label>
              <input
                className="input"
                placeholder="0812xxxxxxxx"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="label">Alamat</label>
            <input
              className="input"
              placeholder="Alamat customer"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label">Harga / 1.000 Lembar (Rp)</label>
              <input
                type="number"
                min="1"
                className="input"
                placeholder="Kosongkan jika belum ada"
                value={form.pricePer1000}
                onChange={(e) => setForm({ ...form, pricePer1000: e.target.value })}
              />
              <p className="label-hint">Tanpa harga default otomatis.</p>
            </div>
            <div>
              <label className="label">Tanggal Mulai Berlaku</label>
              <input
                type="date"
                className="input"
                value={form.effectiveDate}
                onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Status</label>
              <select
                className="input"
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as 'active' | 'inactive' })
                }
              >
                <option value="active">Aktif</option>
                <option value="inactive">Nonaktif</option>
              </select>
            </div>
          </div>
          <div>
            <label className="label">Catatan</label>
            <textarea
              rows={2}
              className="input"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowCreate(false)} className="btn-secondary">
              Batal
            </button>
            <button type="button" disabled={busy} onClick={handleCreate} className="btn-primary">
              {busy ? 'Menyimpan…' : 'Simpan Customer'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Edit */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`Edit Customer: ${editing?.customerName ?? editing?.name ?? ''}`}
        subtitle="Perubahan harga tidak mengubah invoice periode sebelumnya (snapshot tetap terjaga)."
      >
        <div className="space-y-3">
          {error && <AlertBox tone="rose">{error}</AlertBox>}
          <div>
            <label className="label">Nama Customer *</label>
            <input
              className="input"
              value={editForm.customerName}
              onChange={(e) => setEditForm({ ...editForm, customerName: e.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Nama Perusahaan</label>
              <input
                className="input"
                value={editForm.companyName}
                onChange={(e) => setEditForm({ ...editForm, companyName: e.target.value })}
              />
            </div>
            <div>
              <label className="label">No. WhatsApp</label>
              <input
                className="input"
                value={editForm.phone}
                onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="label">Alamat</label>
            <input
              className="input"
              value={editForm.address}
              onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label">Harga / 1.000 Lembar (Rp)</label>
              <input
                type="number"
                min="1"
                className="input"
                placeholder="Kosongkan jika belum ada"
                value={editForm.pricePer1000}
                onChange={(e) => setEditForm({ ...editForm, pricePer1000: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Tanggal Mulai Berlaku</label>
              <input
                type="date"
                className="input"
                value={editForm.effectiveDate}
                onChange={(e) => setEditForm({ ...editForm, effectiveDate: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Status</label>
              <select
                className="input"
                value={editForm.status}
                onChange={(e) =>
                  setEditForm({ ...editForm, status: e.target.value as 'active' | 'inactive' })
                }
              >
                <option value="active">Aktif</option>
                <option value="inactive">Nonaktif</option>
              </select>
            </div>
          </div>
          <div>
            <label className="label">Catatan</label>
            <textarea
              rows={2}
              className="input"
              value={editForm.notes}
              onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditing(null)} className="btn-secondary">
              Batal
            </button>
            <button type="button" disabled={busy} onClick={handleSaveEdit} className="btn-primary">
              {busy ? 'Menyimpan…' : 'Simpan Perubahan'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Detail */}
      <Modal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail?.customerName || detail?.name || ''}
        subtitle={`Customer ID: ${detail?.customerId || detail?.id || ''}`}
        wide
      >
        {detail && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { l: 'customerId', v: detail.customerId || detail.id },
                { l: 'customerName', v: detail.customerName || detail.name },
                { l: 'companyName', v: detail.companyName || detail.company || '—' },
                { l: 'phone (WhatsApp)', v: detail.phone || 'Belum diisi' },
                { l: 'address', v: detail.address || '—' },
                { l: 'status', v: detail.status === 'inactive' ? 'Nonaktif' : 'Aktif' },
                {
                  l: 'pricePer1000',
                  v: isValidCustomerPrice(detail.pricePer1000)
                    ? `${fmtRupiah(detail.pricePer1000)} / 1.000 lembar`
                    : 'Belum ditetapkan',
                },
                { l: 'effectiveDate', v: detail.effectiveDate || '—' },
                { l: 'notes', v: detail.notes || '—' },
                { l: 'updatedAt', v: fmtDateTime(detail.updatedAt) },
              ].map((row) => (
                <div key={row.l} className="rounded-lg border border-line bg-surface-muted px-3.5 py-2.5">
                  <p className="text-xs font-medium text-ink-muted">{row.l}</p>
                  <p className="mt-0.5 text-sm font-medium text-ink">{row.v}</p>
                </div>
              ))}
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-ink-muted">
                Riwayat Perubahan Harga ({detailPriceHistory.length})
              </p>
              {detailPriceHistory.length === 0 ? (
                <p className="rounded-lg border border-line bg-surface-muted px-4 py-3 text-[13px] text-ink-subtle">
                  Belum ada riwayat perubahan tarif untuk customer ini.
                </p>
              ) : (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-line">
                  <table className="ui-table text-xs">
                    <thead>
                      <tr>
                        <th>Waktu Ubah</th>
                        <th>Tarif Lama → Baru</th>
                        <th>Berlaku Mulai</th>
                        <th>Oleh</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailPriceHistory.map((h) => (
                        <tr key={h.id}>
                          <td className="whitespace-nowrap">{fmtDateTime(h.changedAt)}</td>
                          <td className="font-medium">
                            {h.previousPricePer1000 !== null
                              ? fmtRupiah(h.previousPricePer1000)
                              : 'Belum ada'}{' '}
                            →{' '}
                            <span className="text-emerald-700">
                              {h.newPricePer1000 !== null ? fmtRupiah(h.newPricePer1000) : 'Dikosongkan'}
                            </span>
                          </td>
                          <td className="whitespace-nowrap">{h.effectiveDate || '—'}</td>
                          <td>{h.changedByName}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-ink-muted">
                Riwayat Pekerjaan Customer Ini ({detailJobs.length})
              </p>
              {detailJobs.length === 0 ? (
                <p className="rounded-lg border border-line bg-surface-muted px-4 py-3 text-[13px] text-ink-subtle">
                  Belum ada pekerjaan pond untuk customer ini.
                </p>
              ) : (
                <div className="rounded-lg border border-line overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="ui-table text-sm">
                      <thead>
                        <tr>
                          <th>Tanggal</th>
                          <th>Produk</th>
                          <th>Atas / Bawah</th>
                          <th className="text-right">Lembar</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginateItems(detailJobs, detailJobPage, DEFAULT_PAGE_SIZE).pageItems.map((j) => (
                          <tr key={j.id}>
                            <td className="whitespace-nowrap text-xs">{fmtDateTime(j.startTime)}</td>
                            <td className="font-medium">{j.productName}</td>
                            <td className="whitespace-nowrap text-xs">
                              {j.topLength}×{j.topWidth} / {j.bottomLength}×{j.bottomWidth} cm
                            </td>
                            <td className="whitespace-nowrap text-right font-medium">
                              {fmtNum(j.sheetQuantity)} lbr
                            </td>
                            <td>
                              <StatusBadge status={j.status} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={detailJobPage}
                    totalItems={detailJobs.length}
                    pageSize={DEFAULT_PAGE_SIZE}
                    onPageChange={setDetailJobPage}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Delete */}
      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Hapus Customer Luar"
        subtitle={deleting?.customerName || deleting?.name}
      >
        <div className="space-y-4">
          <AlertBox tone="rose">
            Customer <b>{deleting?.customerName || deleting?.name}</b> akan dihapus dari master data.
            Invoice dan riwayat produksi sebelumnya tetap tersimpan.
          </AlertBox>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDeleting(null)} className="btn-secondary">
              Batal
            </button>
            <button type="button" disabled={busy} onClick={handleDelete} className="btn-danger">
              {busy ? 'Menghapus…' : 'Hapus Permanen'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
