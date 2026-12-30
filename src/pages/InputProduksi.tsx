import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import { calcEstimated, fmtDateTime, fmtNum, operatorCanEdit } from '../engine/kpi'
import { fmtRupiah } from '../engine/billing'
import { areDimensionsEqual, calculatePondJobCost, calculateTotalLC } from '../engine/pondPricing'
import type { CustomerType, ProductionInput, ProductionStatus } from '../engine/types'
import { AlertBox, Badge, PageHeader, StatusBadge } from '../components/ui'
import { useFeedback } from '../components/FeedbackPopup'

const UP_PRESETS = [1, 2, 3, 4]

function SheetDiagram({
  topL, topW, bottomL, bottomW, up,
}: {
  topL: number; topW: number; bottomL: number; bottomW: number; up: number
}) {
  /** Skala visual proporsional terhadap ukuran terbesar (maks ~150px). */
  const max = Math.max(topL || 1, topW || 1, bottomL || 1, bottomW || 1, 1)
  const scale = (v: number) => Math.max(26, Math.min(150, (v / max) * 150))
  const cells = Math.min(4, Math.max(1, up || 1))

  return (
    <div className="rounded-xl border border-line bg-surface-muted p-4">
      <p className="mb-3 text-xs font-medium text-ink-muted">Pratinjau 1 lembar pond</p>
      <div className="flex flex-col items-center gap-3">
        <div className="text-center">
          <div
            className="mx-auto flex items-center justify-center rounded-lg border border-brand-300 bg-brand-50 text-xs font-medium text-brand-700 transition-all"
            style={{ width: scale(topL), height: Math.max(34, scale(topW) * 0.62) }}
          >
            ATAS {topL || 0}×{topW || 0}
          </div>
          <p className="mt-1 text-xs text-ink-subtle">Ukuran Atas (cm)</p>
        </div>

        <div className="flex items-center gap-2 text-ink-subtle">
          <span className="h-px w-10 bg-line" />
          <span className="text-xs font-medium">{up || 1} Up per lembar</span>
          <span className="h-px w-10 bg-line" />
        </div>

        <div className="text-center">
          <div className="mx-auto flex flex-wrap justify-center gap-1.5">
            {Array.from({ length: cells }).map((_, i) => (
              <div
                key={i}
                className="flex items-center justify-center rounded-lg bg-brand-600 text-xs font-medium text-white transition-all"
                style={{
                  width: scale(bottomL) / (cells > 2 ? 1.6 : 1),
                  minWidth: 44,
                  height: Math.max(34, scale(bottomW) * 0.62),
                }}
              >
                {bottomL || 0}×{bottomW || 0}
              </div>
            ))}
            {up > 4 && (
              <div className="flex items-center justify-center rounded-lg bg-slate-200 px-2 text-xs font-medium text-slate-700">
                +{up - 4} lagi
              </div>
            )}
          </div>
          <p className="mt-1 text-xs text-ink-subtle">Ukuran Bawah (cm) × {up || 1} desain</p>
        </div>
      </div>
    </div>
  )
}

export default function InputProduksi() {
  const { user, customers, productions, createProduction, updateProduction, addCustomer } = useApp()
  const { showPopup } = useFeedback()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const editId = searchParams.get('id')

  const existing = useMemo(
    () => (editId ? productions.find((p) => p.id === editId) : undefined),
    [editId, productions],
  )
  const isEditing = Boolean(editId && existing)
  const lockedForOperator =
    isEditing && user && existing ? !operatorCanEdit(user.role, existing, user.id) : false

  /* ---------- state form ---------- */
  const [productName, setProductName] = useState('')
  const [customerType, setCustomerType] = useState<CustomerType>('external')
  const [customerMode, setCustomerMode] = useState<'master' | 'manual'>('master')
  const [customerId, setCustomerId] = useState('')
  const [customerName, setCustomerName] = useState('')

  const [topLength, setTopLength] = useState('')
  const [topWidth, setTopWidth] = useState('')
  const [bottomLength, setBottomLength] = useState('')
  const [bottomWidth, setBottomWidth] = useState('')
  const [bottomManualOverride, setBottomManualOverride] = useState(false)
  const [upPreset, setUpPreset] = useState<number | 'custom'>(2)
  const [upCustom, setUpCustom] = useState('')

  const [sheetQuantity, setSheetQuantity] = useState('')
  const [actualOutput, setActualOutput] = useState('')
  const [rejectQuantity, setRejectQuantity] = useState('')
  const [notes, setNotes] = useState('')

  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState<string | null>(null)
  const [nowTick, setNowTick] = useState(new Date())

  /* jam realtime hanya untuk tampilan label "jam mulai otomatis" */
  useEffect(() => {
    const t = setInterval(() => setNowTick(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  /* isi form saat mode edit */
  useEffect(() => {
    if (!existing) return
    setProductName(existing.productName)
    setCustomerType(existing.customerType)
    if (existing.customerId && customers.some((c) => c.id === existing.customerId)) {
      setCustomerMode('master')
      setCustomerId(existing.customerId)
    } else {
      setCustomerMode('manual')
      setCustomerName(existing.customerName)
    }
    setTopLength(String(existing.topLength))
    setTopWidth(String(existing.topWidth))
    setBottomLength(String(existing.bottomLength))
    setBottomWidth(String(existing.bottomWidth))
    setBottomManualOverride(
      !areDimensionsEqual(
        existing.topLength,
        existing.topWidth,
        existing.bottomLength,
        existing.bottomWidth,
      ),
    )
    if ((UP_PRESETS as number[]).includes(existing.upCount)) setUpPreset(existing.upCount)
    else {
      setUpPreset('custom')
      setUpCustom(String(existing.upCount))
    }
    setSheetQuantity(String(existing.sheetQuantity))
    setActualOutput(existing.actualOutput ? String(existing.actualOutput) : '')
    setRejectQuantity(existing.rejectQuantity ? String(existing.rejectQuantity) : '')
    setNotes(existing.notes)
  }, [existing?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const upCount = upPreset === 'custom' ? Number(upCustom || 0) : upPreset
  const sheets = Number(sheetQuantity || 0)
  const estimated = calcEstimated(sheets, upCount)
  const lcInfo = calculateTotalLC(
    sheets,
    Number(topLength || 0),
    Number(topWidth || 0),
    Number(bottomLength || 0),
    Number(bottomWidth || 0),
  )
  const actual = Number(actualOutput || 0)
  const reject = Number(rejectQuantity || 0)

  const masterCustomers = useMemo(
    () => customers.filter((c) => c.type === customerType),
    [customers, customerType],
  )

  const selectedMasterCustomer = useMemo(() => {
    if (customerMode === 'master') {
      return customers.find((c) => c.id === customerId)
    }
    const clean = customerName.trim().toLowerCase()
    if (!clean) return undefined
    return customers.find(
      (c) => c.type === customerType && (c.customerName || c.name).trim().toLowerCase() === clean,
    )
  }, [customers, customerMode, customerId, customerName, customerType])

  const liveBillingPreview = useMemo(() => {
    if (customerType !== 'external') return null
    return calculatePondJobCost({
      topLength: Number(topLength || 0),
      topWidth: Number(topWidth || 0),
      bottomLength: Number(bottomLength || 0),
      bottomWidth: Number(bottomWidth || 0),
      quantity: sheets,
      pricePer1000: selectedMasterCustomer?.pricePer1000 ?? null,
    })
  }, [
    customerType,
    topLength,
    topWidth,
    bottomLength,
    bottomWidth,
    sheets,
    selectedMasterCustomer?.pricePer1000,
  ])

  if (!user) return null
  if (user.role === 'viewer') {
    return (
      <AlertBox tone="rose">
        Akun Viewer hanya dapat melihat laporan. Input produksi khusus Owner/Admin dan Operator.
      </AlertBox>
    )
  }

  const buildInput = (): ProductionInput => {
    const resolvedCustomerName =
      customerMode === 'master'
        ? customers.find((c) => c.id === customerId)?.name ?? ''
        : customerName.trim()
    return {
      productName,
      customerId: customerMode === 'master' ? customerId : undefined,
      customerName: resolvedCustomerName,
      customerType,
      topLength: Number(topLength),
      topWidth: Number(topWidth),
      bottomLength: Number(bottomLength),
      bottomWidth: Number(bottomWidth),
      upCount,
      sheetQuantity: sheets,
      actualOutput: actual,
      rejectQuantity: reject,
      notes,
      status: 'in_progress',
    }
  }

  const validate = (): string | null => {
    if (!productName.trim()) return 'Nama produk wajib diisi.'
    const resolvedCustomerName =
      customerMode === 'master'
        ? customers.find((c) => c.id === customerId)?.name ?? ''
        : customerName.trim()
    if (!resolvedCustomerName) return 'Pemilik barang / pelanggan wajib dipilih atau diisi manual.'
    const dims = [topLength, topWidth, bottomLength, bottomWidth].map(Number)
    if (dims.some((d) => !d || d <= 0)) return 'Seluruh ukuran atas & bawah (cm) wajib lebih dari 0.'
    if (!upCount || upCount < 1) return 'Jumlah Up minimal 1. Pilih preset atau isi custom.'
    if (!sheets || sheets <= 0) return 'Jumlah lembar pond wajib lebih dari 0.'
    if (actual < 0 || reject < 0) return 'Hasil aktual dan reject tidak boleh negatif.'
    return null
  }

  const handleSave = async (asStatus: ProductionStatus) => {
    setError('')
    setSuccess(null)
    if (lockedForOperator) {
      setError('Data yang sudah Selesai/Dibatalkan terkunci untuk operator. Hanya Owner/Admin yang dapat mengubahnya.')
      return
    }
    const v = validate()
    if (v) {
      setError(v)
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    setBusy(true)
    try {
      // Pelanggan manual yang "baru" -> tawarkan tersimpan ke master di latar (tidak memblokir)
      let input = buildInput()
      if (customerMode === 'manual' && input.customerName && !customers.some((c) => c.name.toLowerCase() === input.customerName.toLowerCase())) {
        try {
          const created = await addCustomer(input.customerName, input.customerType)
          input = { ...input, customerId: created.id }
        } catch {
          /* abaikan — nama tetap tersimpan di produksi */
        }
      }

      if (isEditing && existing) {
        await updateProduction(existing.id, { ...input, status: asStatus })
        const msg =
          asStatus === 'completed'
            ? `Perubahan tersimpan & pekerjaan ditandai SELESAI. Total LC: ${fmtNum(lcInfo.totalLC)} LC (${lcInfo.multiplier}×) · Estimasi ${fmtNum(estimated)} pcs · Aktual ${fmtNum(actual || estimated)} pcs.`
            : 'Perubahan pekerjaan berhasil disimpan.'
        setSuccess(msg)
        showPopup({
          title: 'Perubahan Pekerjaan Disimpan',
          message: msg,
          tone: 'success',
          linkLabel: 'Lihat Riwayat',
          linkTo: '/riwayat',
        })
      } else {
        const prod = await createProduction({ ...input, status: asStatus })
        const savedLc = prod.totalLC ?? lcInfo.totalLC
        const msg =
          asStatus === 'completed'
            ? `Pekerjaan "${prod.productName}" tersimpan sebagai SELESAI — ${fmtNum(prod.sheetQuantity)} lembar · Total LC: ${fmtNum(savedLc)} LC (${prod.lcMultiplier ?? lcInfo.multiplier}×) · estimasi ${fmtNum(prod.estimatedOutput)} pcs, aktual ${fmtNum(actual || prod.estimatedOutput)} pcs.`
            : asStatus === 'pending'
              ? `Pekerjaan "${prod.productName}" dicatat sebagai BELUM DIKERJAKAN (${fmtNum(prod.sheetQuantity)} lembar · Total LC: ${fmtNum(savedLc)} LC · estimasi ${fmtNum(prod.estimatedOutput)} pcs).`
              : `Pekerjaan "${prod.productName}" dimulai — jam mulai tercatat otomatis (${fmtDateTime(prod.startTime)}). Total LC: ${fmtNum(savedLc)} LC · Estimasi ${fmtNum(prod.estimatedOutput)} pcs. Selesaikan nanti dari Riwayat Produksi.`
        setSuccess(msg)
        showPopup({
          title: 'Pekerjaan Berhasil Disimpan',
          message: msg,
          tone: 'success',
          linkLabel: 'Lihat Riwayat',
          linkTo: '/riwayat',
        })
        // reset form input cepat untuk pekerjaan berikutnya (kecuali identitas operator)
        setProductName('')
        setBottomManualOverride(false)
        setSheetQuantity('')
        setActualOutput('')
        setRejectQuantity('')
        setNotes('')
        setCustomerId('')
        setCustomerName('')
      }
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        eyebrow={isEditing ? 'Edit Pekerjaan Pond' : 'Catat Pekerjaan Mesin Pond'}
        title={isEditing ? `Edit: ${existing?.productName}` : 'Input Produksi Pond'}
        description="Satu lembar pond dapat memuat beberapa ukuran desain sekaligus. Jumlah Up selalu dapat ditentukan atau dikoreksi secara manual."
      />

      {error && <AlertBox tone="rose">{error}</AlertBox>}

      {success && (
        <AlertBox tone="emerald">
          <p className="font-medium">{success}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/riwayat" className="btn-primary h-8 px-3 text-[13px]">
              Lihat Riwayat
            </Link>
            <Link to="/dashboard" className="btn-secondary h-8 px-3 text-[13px]">
              Ke Dashboard Saya
            </Link>
            {!isEditing && (
              <button
                type="button"
                onClick={() => setSuccess(null)}
                className="btn-ghost h-8 px-3 text-[13px]"
              >
                Input Pekerjaan Lain
              </button>
            )}
          </div>
        </AlertBox>
      )}

      {lockedForOperator && (
        <AlertBox tone="amber">
          Pekerjaan ini sudah <b>{existing && 'Selesai/Dibatalkan'}</b> sehingga terkunci untuk
          operator. Form di bawah hanya dapat diubah oleh Owner/Admin.
        </AlertBox>
      )}

      <form onSubmit={(e) => e.preventDefault()} className="space-y-4">
        {/* ===== 1. Identitas pekerjaan ===== */}
        <section className="ui-surface p-5">
          <h2 className="section-title flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-brand-50 text-xs font-semibold text-brand-700">
              1
            </span>
            Identitas Pekerjaan
          </h2>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">Nama Karyawan (Operator)</label>
              <div className="flex h-10 items-center justify-between gap-2 rounded-lg border border-line bg-surface-muted px-3 text-sm font-medium text-ink">
                <span className="truncate">{isEditing ? existing?.employeeName : user.name}</span>
                <Badge tone="brand">Otomatis</Badge>
              </div>
              <p className="label-hint">Mengikuti akun yang sedang login.</p>
            </div>

            <div>
              <label className="label" htmlFor="product">Nama Produk *</label>
              <input
                id="product"
                className="input"
                placeholder="mis. Box Nasi 20×20 (Pond)"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                disabled={lockedForOperator}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="label">Jenis Pemilik Barang</label>
              <div className="grid grid-cols-2 gap-3">
                {(
                  [
                    { v: 'internal' as CustomerType, t: 'Internal HOMYPACK', d: 'Produksi sendiri / stok internal' },
                    { v: 'external' as CustomerType, t: 'Eksternal / Pelanggan Luar', d: 'Order dari pelanggan luar' },
                  ]
                ).map((o) => (
                  <button
                    key={o.v}
                    type="button"
                    disabled={lockedForOperator}
                    onClick={() => {
                      setCustomerType(o.v)
                      setCustomerId('')
                    }}
                    className={`rounded-lg border px-4 py-2.5 text-left transition duration-150 ${
                      customerType === o.v
                        ? 'border-brand-500 bg-brand-50 text-ink'
                        : 'border-line bg-surface text-ink-muted hover:bg-surface-muted'
                    }`}
                  >
                    <span className="block text-sm font-medium text-ink">{o.t}</span>
                    <span className="mt-0.5 block text-xs text-ink-subtle">{o.d}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="label">Nama Pemilik Barang / Pelanggan *</label>
              <div className="mb-2 inline-flex rounded-lg bg-slate-100 p-1">
                {(['master', 'manual'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={lockedForOperator}
                    onClick={() => setCustomerMode(m)}
                    className={`h-8 rounded-md px-3 text-[13px] font-medium transition ${
                      customerMode === m ? 'bg-surface text-ink shadow-surface' : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {m === 'master' ? 'Dari Master Customer' : 'Input Manual'}
                  </button>
                ))}
              </div>
              {customerMode === 'master' ? (
                masterCustomers.length > 0 ? (
                  <select
                    className="input"
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    disabled={lockedForOperator}
                  >
                    <option value="">— Pilih {customerType === 'internal' ? 'Internal' : 'Pelanggan'} —</option>
                    {masterCustomers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                ) : (
                  <AlertBox tone="amber">
                    Belum ada master customer {customerType}. Gunakan tab <b>Input Manual</b>.
                  </AlertBox>
                )
              ) : (
                <input
                  className="input"
                  placeholder={
                    customerType === 'internal'
                      ? 'mis. HOMYPACK — Produksi Sendiri'
                      : 'mis. Toko Berkah Jaya / Ibu Ratna'
                  }
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  disabled={lockedForOperator}
                />
              )}
              <p className="label-hint">
                Nama manual yang baru otomatis tersimpan ke Master Data Customer HOMYPACK.
              </p>
            </div>
          </div>
        </section>

        {/* ===== 2. Ukuran Pond & Jumlah Up ===== */}
        <section className="ui-surface p-5">
          <h2 className="section-title flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-brand-50 text-xs font-semibold text-brand-700">
              2
            </span>
            Ukuran Pond &amp; Jumlah Up
          </h2>
          <p className="section-desc ml-8">
            Masukkan ukuran desain bagian atas dan bawah (cm), lalu tentukan jumlah Up per lembar.
          </p>

          <div className="mt-4 grid gap-4 lg:grid-cols-5">
            <div className="space-y-4 lg:col-span-3">
              <div className="rounded-xl border border-line bg-surface-muted p-4">
                <p className="mb-3 text-[13px] font-semibold text-ink">Ukuran Atas (cm)</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label" htmlFor="topL">Panjang Atas *</label>
                    <input
                      id="topL"
                      type="number"
                      min="0"
                      step="0.1"
                      className="input"
                      placeholder="12"
                      value={topLength}
                      onChange={(e) => {
                        const val = e.target.value
                        setTopLength(val)
                        if (upCount === 2 && !bottomManualOverride) {
                          setBottomLength(val)
                        }
                      }}
                      disabled={lockedForOperator}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="topW">Lebar Atas *</label>
                    <input
                      id="topW"
                      type="number"
                      min="0"
                      step="0.1"
                      className="input"
                      placeholder="20"
                      value={topWidth}
                      onChange={(e) => {
                        const val = e.target.value
                        setTopWidth(val)
                        if (upCount === 2 && !bottomManualOverride) {
                          setBottomWidth(val)
                        }
                      }}
                      disabled={lockedForOperator}
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface-muted p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] font-semibold text-ink">Ukuran Bawah (cm)</p>
                  {upCount === 2 && !bottomManualOverride && (
                    <Badge tone="brand">Ikut Atas (bisa edit manual)</Badge>
                  )}
                  {upCount === 2 && bottomManualOverride && !lockedForOperator && (
                    <button
                      type="button"
                      onClick={() => {
                        setBottomManualOverride(false)
                        setBottomLength(topLength)
                        setBottomWidth(topWidth)
                      }}
                      className="btn-secondary h-7 px-2.5 text-xs"
                    >
                      Samakan dgn Atas
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label" htmlFor="botL">Panjang Bawah *</label>
                    <input
                      id="botL"
                      type="number"
                      min="0"
                      step="0.1"
                      className="input"
                      placeholder="14"
                      value={bottomLength}
                      onChange={(e) => {
                        setBottomLength(e.target.value)
                        setBottomManualOverride(true)
                      }}
                      disabled={lockedForOperator}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="botW">Lebar Bawah *</label>
                    <input
                      id="botW"
                      type="number"
                      min="0"
                      step="0.1"
                      className="input"
                      placeholder="20"
                      value={bottomWidth}
                      onChange={(e) => {
                        setBottomWidth(e.target.value)
                        setBottomManualOverride(true)
                      }}
                      disabled={lockedForOperator}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="label">
                  Jumlah Up (Naik per Lembar) *
                  <span className="font-normal text-ink-subtle">
                    {' '}— saat 2 Up dipilih, ukuran bawah otomatis mengikuti atas (tetap bisa edit manual).
                  </span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {UP_PRESETS.map((u) => (
                    <button
                      key={u}
                      type="button"
                      disabled={lockedForOperator}
                      onClick={() => {
                        setUpPreset(u)
                        if (u === 2 && !bottomManualOverride) {
                          setBottomLength(topLength)
                          setBottomWidth(topWidth)
                        }
                      }}
                      className={`h-10 rounded-lg px-4 text-sm font-medium transition duration-150 ${
                        upPreset === u
                          ? 'bg-brand-600 text-white'
                          : 'border border-line bg-surface text-ink hover:bg-surface-muted'
                      }`}
                    >
                      {u} Up
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={lockedForOperator}
                    onClick={() => setUpPreset('custom')}
                    className={`h-10 rounded-lg px-4 text-sm font-medium transition duration-150 ${
                      upPreset === 'custom'
                        ? 'bg-brand-600 text-white'
                        : 'border border-line bg-surface text-ink hover:bg-surface-muted'
                    }`}
                  >
                    Custom Up
                  </button>
                  {upPreset === 'custom' && (
                    <input
                      type="number"
                      min="1"
                      step="1"
                      className="input !w-24 text-center font-medium"
                      placeholder="6"
                      value={upCustom}
                      onChange={(e) => setUpCustom(e.target.value)}
                      disabled={lockedForOperator}
                      autoFocus
                    />
                  )}
                </div>
              </div>
            </div>

            <div className="lg:col-span-2">
              <SheetDiagram
                topL={Number(topLength || 0)}
                topW={Number(topWidth || 0)}
                bottomL={Number(bottomLength || 0)}
                bottomW={Number(bottomWidth || 0)}
                up={upCount}
              />
              <div className="mt-3 rounded-lg bg-brand-50 px-3 py-2.5 text-center text-[13px] font-medium text-brand-700">
                Atas {topLength || '?'}×{topWidth || '?'} · Bawah {bottomLength || '?'}×{bottomWidth || '?'} →{' '}
                <b>{upCount || '?'} Up / lembar</b>
              </div>
            </div>
          </div>
        </section>

        {/* ===== 3. Jumlah produksi & waktu ===== */}
        <section className="ui-surface p-5">
          <h2 className="section-title flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-brand-50 text-xs font-semibold text-brand-700">
              3
            </span>
            Jumlah Produksi &amp; Waktu
          </h2>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="sheets">Jumlah Lembar Pond *</label>
              <input
                id="sheets"
                type="number"
                min="1"
                step="1"
                className="input font-medium tabular-nums"
                placeholder="cth. 1000"
                value={sheetQuantity}
                onChange={(e) => setSheetQuantity(e.target.value)}
                disabled={lockedForOperator}
              />
            </div>

            <div>
              <label className="label">Estimasi Hasil &amp; Total LC (otomatis)</label>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="flex h-10 items-center justify-center gap-1.5 rounded-lg bg-emerald-50 px-3 text-sm tabular-nums text-emerald-700">
                  <span className="text-xs">{fmtNum(sheets)} × {upCount || 0} Up =</span>
                  <span className="font-semibold">{fmtNum(estimated)} pcs</span>
                </div>
                <div className="flex h-10 items-center justify-center gap-1.5 rounded-lg bg-brand-50 px-3 text-sm tabular-nums text-brand-700">
                  <span className="font-semibold">{fmtNum(lcInfo.totalLC)} LC</span>
                  <span className="text-xs">
                    ({lcInfo.multiplier}× {lcInfo.dimensionsMatch ? 'sama' : 'beda'})
                  </span>
                </div>
              </div>
            </div>

            <div>
              <label className="label" htmlFor="actual">
                Hasil Aktual (pcs){' '}
                <span className="font-normal text-ink-subtle">— opsional saat mulai</span>
              </label>
              <input
                id="actual"
                type="number"
                min="0"
                step="1"
                className="input tabular-nums"
                placeholder={`kosongkan = estimasi (${fmtNum(estimated)})`}
                value={actualOutput}
                onChange={(e) => setActualOutput(e.target.value)}
                disabled={lockedForOperator}
              />
              <p className="label-hint">Dicatat terpisah dari estimasi; isi saat pekerjaan selesai.</p>
            </div>

            <div>
              <label className="label" htmlFor="reject">
                Jumlah Reject / Rusak (pcs){' '}
                <span className="font-normal text-ink-subtle">— opsional</span>
              </label>
              <input
                id="reject"
                type="number"
                min="0"
                step="1"
                className="input tabular-nums"
                placeholder="0"
                value={rejectQuantity}
                onChange={(e) => setRejectQuantity(e.target.value)}
                disabled={lockedForOperator}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="label" htmlFor="notes">Catatan Pekerjaan</label>
              <textarea
                id="notes"
                rows={3}
                className="input resize-y"
                placeholder="mis. Pisahkan reject di box terpisah, kertas sisa 12 lembar dikembalikan ke gudang…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={lockedForOperator}
              />
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-line bg-surface-muted px-3.5 py-2.5">
              <p className="text-xs font-medium text-ink-muted">Tanggal</p>
              <p className="mt-1 text-sm font-medium text-ink">
                {isEditing && existing
                  ? fmtDateTime(existing.startTime).split('·')[0]
                  : nowTick.toLocaleDateString('id-ID', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-surface-muted px-3.5 py-2.5">
              <p className="text-xs font-medium text-ink-muted">Jam Mulai (otomatis)</p>
              <p className="mt-1 text-sm font-medium text-ink">
                {isEditing && existing
                  ? fmtDateTime(existing.startTime)
                  : `${nowTick.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} — saat disimpan`}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-surface-muted px-3.5 py-2.5">
              <p className="text-xs font-medium text-ink-muted">Jam Selesai</p>
              <p className="mt-1 text-sm font-medium text-ink">
                {isEditing && existing?.endTime
                  ? fmtDateTime(existing.endTime)
                  : 'Otomatis saat ditandai Selesai'}
              </p>
            </div>
          </div>
          <p className="mt-2 text-xs text-ink-subtle">
            Waktu input mengikuti server timestamp Firestore pada mode live.
          </p>

          {isEditing && existing && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <span className="text-sm font-medium text-ink-muted">Status saat ini:</span>
              <StatusBadge status={existing.status} />
              <span className="text-xs text-ink-subtle">
                oleh {existing.employeeName} · dibuat {fmtDateTime(existing.createdAt)}
              </span>
            </div>
          )}
        </section>

        {/* ===== 4. Pratinjau Perhitungan Biaya Jasa Pond (Khusus Owner & Customer Luar) ===== */}
        {user.role === 'owner' && customerType === 'external' && liveBillingPreview && (
          <section className="ui-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="section-title">Informasi Perhitungan Biaya Jasa Pond (Live)</h2>
              <Badge tone="brand">
                {liveBillingPreview.dimensionsMatch
                  ? 'Ukuran Atas = Bawah → 1× Pond'
                  : 'Ukuran Atas ≠ Bawah → 2× Pond'}
              </Badge>
            </div>

            {!liveBillingPreview.hasValidPrice && (
              <div className="mt-3">
                <AlertBox tone="amber">
                  Tarif per 1.000 lembar untuk{' '}
                  <b>{selectedMasterCustomer?.customerName || customerName || 'customer ini'}</b> belum
                  ditetapkan. Lengkapi di menu{' '}
                  <Link to="/harga-jasa" className="font-medium underline">
                    Harga Jasa Per Customer
                  </Link>
                  .
                </AlertBox>
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div className="rounded-lg border border-line bg-surface-muted p-3">
                <p className="text-xs font-medium text-ink-muted">Pengali Pond</p>
                <p className="mt-1 text-base font-semibold text-ink tabular-nums">
                  {liveBillingPreview.multiplier}×
                </p>
                <p className="text-xs text-ink-subtle">
                  Atas {liveBillingPreview.normalizedTop[0]}×{liveBillingPreview.normalizedTop[1]} · Bawah{' '}
                  {liveBillingPreview.normalizedBottom[0]}×{liveBillingPreview.normalizedBottom[1]}
                </p>
              </div>
              <div className="rounded-lg border border-line bg-surface-muted p-3">
                <p className="text-xs font-medium text-ink-muted">Total Hitungan Pond</p>
                <p className="mt-1 text-base font-semibold text-ink tabular-nums">
                  {fmtNum(liveBillingPreview.totalPondCount)} lbr
                </p>
                <p className="text-xs text-ink-subtle">
                  {fmtNum(sheets)} × {liveBillingPreview.multiplier}
                </p>
              </div>
              <div className="rounded-lg border border-line bg-surface-muted p-3">
                <p className="text-xs font-medium text-ink-muted">Dasar Tagihan</p>
                <p className="mt-1 text-base font-semibold text-ink tabular-nums">
                  {fmtNum(liveBillingPreview.billingQuantity)} lbr
                </p>
                <p className="text-xs text-ink-subtle">Pembulatan / 1.000</p>
              </div>
              <div className="rounded-lg border border-line bg-surface-muted p-3">
                <p className="text-xs font-medium text-ink-muted">Harga / 1.000</p>
                <p className="mt-1 text-base font-semibold text-ink tabular-nums">
                  {liveBillingPreview.pricePer1000 !== null
                    ? fmtRupiah(liveBillingPreview.pricePer1000)
                    : '—'}
                </p>
                <p className="text-xs text-ink-subtle">Tarif customer</p>
              </div>
              <div className="col-span-2 rounded-lg bg-brand-50 p-3 sm:col-span-1">
                <p className="text-xs font-medium text-brand-700">Total Biaya</p>
                <p className="mt-1 text-base font-semibold text-brand-700 tabular-nums">
                  {liveBillingPreview.totalPrice !== null
                    ? fmtRupiah(liveBillingPreview.totalPrice)
                    : 'Belum Valid'}
                </p>
                <p className="text-xs text-brand-700/80">Otomatis</p>
              </div>
            </div>
          </section>
        )}

        {/* ===== Aksi ===== */}
        <div className="ui-surface flex flex-col gap-3 p-5 sm:flex-row sm:items-center">
          <p className="flex-1 text-[13px] leading-[19.5px] text-ink-subtle">
            {isEditing
              ? 'Perubahan oleh Owner/Admin & operator pemilik (saat masih berjalan) akan tercatat di audit log.'
              : 'Mulai = catat jam mulai sekarang & selesaikan nanti. Simpan & Selesai = jam mulai & selesai langsung tercatat.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || lockedForOperator}
              onClick={() => handleSave('pending')}
              className="btn-ghost h-10 px-4"
            >
              {busy ? 'Menyimpan…' : 'Belum Dikerjakan'}
            </button>
            <button
              type="button"
              disabled={busy || lockedForOperator}
              onClick={() => handleSave('in_progress')}
              className="btn-secondary h-10 px-4"
            >
              {busy ? 'Menyimpan…' : isEditing ? 'Simpan Perubahan' : 'Mulai Pekerjaan'}
            </button>
            <button
              type="button"
              disabled={busy || lockedForOperator}
              onClick={() => handleSave('completed')}
              className="btn-primary h-10 px-5"
            >
              {busy ? 'Menyimpan…' : 'Simpan & Selesai'}
            </button>
          </div>
        </div>

        {isEditing && (
          <div className="text-center">
            <button
              type="button"
              onClick={() => navigate('/riwayat')}
              className="btn-ghost h-8 text-[13px]"
            >
              Kembali ke Riwayat Produksi
            </button>
          </div>
        )}
      </form>
    </div>
  )
}
