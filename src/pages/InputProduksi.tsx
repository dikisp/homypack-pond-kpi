import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import { calcEstimated, fmtDateTime, fmtNum, operatorCanEdit } from '../engine/kpi'
import { fmtRupiah } from '../engine/billing'
import { areDimensionsEqual, calculatePondJobCost, calculateTotalLC } from '../engine/pondPricing'
import type { CustomerType, PondProduction, ProductionInput, ProductionStatus } from '../engine/types'
import {
  HomypackApiError,
  checkLayoutingHealth,
  findDuplicateHomypackJob,
  getLayoutingGroupProducts,
  getLayoutingGroups,
  mapLayoutingProductToFormPatch,
  type LayoutingGroup,
  type LayoutingProduct,
} from '../engine/homypackLayouting'
import { AlertBox, Badge, Modal, PageHeader, StatusBadge } from '../components/ui'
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
  const {
    user,
    customers,
    productions,
    createProduction,
    updateProduction,
    addCustomer,
    syncHomypackMarkUsed,
    reportHomypackError,
  } = useApp()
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

  /* ---------- state integrasi HOMYPACK Layouting ---------- */
  const [selectedHomypack, setSelectedHomypack] = useState<{
    groupId: string
    productId: string
    version: number
  } | null>(null)
  const [pendingSyncProd, setPendingSyncProd] = useState<PondProduction | null>(null)
  const [syncRetryBusy, setSyncRetryBusy] = useState(false)

  const [hpModalOpen, setHpModalOpen] = useState(false)
  const [hpBusy, setHpBusy] = useState(false)
  const [hpError, setHpError] = useState('')
  const [hpBatchNotice, setHpBatchNotice] = useState('')
  const [hpHealth, setHpHealth] = useState<{ ok: boolean; label: string } | null>(null)
  const [hpStatusFilter, setHpStatusFilter] = useState<'ready' | 'all'>('ready')
  const [hpGroups, setHpGroups] = useState<LayoutingGroup[]>([])
  const [hpActiveGroupId, setHpActiveGroupId] = useState('')
  const [hpCheckedIds, setHpCheckedIds] = useState<string[]>([])
  const [hpBatchType, setHpBatchType] = useState<CustomerType>('internal')
  const [hpBatchCustomerId, setHpBatchCustomerId] = useState('')
  const [hpBatchCustomerName, setHpBatchCustomerName] = useState('Internal HOMYPACK')
  const [hpBatchStatus, setHpBatchStatus] = useState<'pending' | 'in_progress'>('in_progress')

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
      ...(selectedHomypack
        ? {
            homypackGroupId: selectedHomypack.groupId,
            homypackProductId: selectedHomypack.productId,
            homypackVersion: selectedHomypack.version,
          }
        : {}),
    }
  }

  const loadLayoutingData = async (statusMode: 'ready' | 'all' = hpStatusFilter) => {
    setHpBusy(true)
    setHpError('')
    try {
      const [healthRes, groupsRes] = await Promise.all([
        checkLayoutingHealth().catch((e) => ({
          ok: false,
          error: e instanceof Error ? e.message : 'Offline',
        })),
        getLayoutingGroups({
          status: statusMode,
          include_used: statusMode === 'all',
          limit: 50,
        }),
      ])
      setHpHealth({
        ok: Boolean(healthRes.ok),
        label: healthRes.ok ? 'Server HOMYPACK Aktif' : healthRes.error || 'Server Offline',
      })
      const list = groupsRes.groups ?? []
      setHpGroups(list)
      const nextGroupId =
        list.find((g) => g.group_id === hpActiveGroupId)?.group_id ?? list[0]?.group_id ?? ''
      setHpActiveGroupId(nextGroupId)
      setHpCheckedIds([])
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat daftar layouting HOMYPACK.'
      setHpError(msg)
      setHpHealth({ ok: false, label: 'Koneksi Bermasalah' })
    } finally {
      setHpBusy(false)
    }
  }

  const openLayoutingModal = async () => {
    setHpModalOpen(true)
    setHpBatchNotice('')
    setHpError('')
    setHpBatchType(customerType)
    setHpBatchCustomerId(customerMode === 'master' ? customerId : '')
    setHpBatchCustomerName(
      customerMode === 'master'
        ? customers.find((c) => c.id === customerId)?.name || 'Internal HOMYPACK'
        : customerName || (customerType === 'internal' ? 'Internal HOMYPACK' : ''),
    )
    await loadLayoutingData(hpStatusFilter)
  }

  const selectLayoutingGroup = async (groupId: string) => {
    setHpActiveGroupId(groupId)
    setHpCheckedIds([])
    setHpError('')
    try {
      const res = await getLayoutingGroupProducts(groupId)
      setHpGroups((prev) =>
        prev.map((g) =>
          g.group_id === groupId
            ? { ...g, version: res.version, status: res.status, pond_used: res.pond_used, products: res.products }
            : g,
        ),
      )
    } catch (err) {
      setHpError(err instanceof Error ? err.message : 'Gagal mengambil detail produk kelompok.')
    }
  }

  const applyLayoutingProductToForm = (group: LayoutingGroup, product: LayoutingProduct) => {
    const dup = findDuplicateHomypackJob(
      productions,
      group.group_id,
      product.product_id,
      group.version,
    )
    if (dup) {
      setHpError(
        `Duplikasi dicegah: produk "${product.product_name}" (${group.group_id} v${group.version}) sudah ada di ERP Pond.`,
      )
      return
    }
    if (product.pond_used) {
      setHpError(`Produk "${product.product_name}" sudah berstatus dipakai Pond di HOMYPACK.`)
      return
    }
    const patch = mapLayoutingProductToFormPatch(group, product)
    setProductName(patch.productName)
    setSheetQuantity(String(patch.sheetQuantity))
    if (UP_PRESETS.includes(patch.upCount)) {
      setUpPreset(patch.upCount)
      setUpCustom('')
    } else {
      setUpPreset('custom')
      setUpCustom(String(patch.upCount))
    }
    setTopLength(String(patch.topLength))
    setTopWidth(String(patch.topWidth))
    setBottomLength(String(patch.bottomLength))
    setBottomWidth(String(patch.bottomWidth))
    setBottomManualOverride(
      !areDimensionsEqual(patch.topLength, patch.topWidth, patch.bottomLength, patch.bottomWidth),
    )
    setSelectedHomypack({
      groupId: patch.homypackGroupId,
      productId: patch.homypackProductId,
      version: patch.homypackVersion,
    })
    setError('')
    setPendingSyncProd(null)
    setHpModalOpen(false)
    showPopup({
      title: 'Data Diisi dari Layouting HOMYPACK',
      message: `Produk "${patch.productName}" (${group.group_id} · ${fmtNum(patch.sheetQuantity)} lbr · ${patch.upCount} Up) otomatis mengisi form.`,
      tone: 'success',
    })
  }

  const handleBatchImportHomypack = async () => {
    const group = hpGroups.find((g) => g.group_id === hpActiveGroupId)
    if (!group) return
    const selectedProducts = group.products.filter((p) => hpCheckedIds.includes(p.product_id))
    if (selectedProducts.length === 0) {
      setHpError('Pilih minimal 1 produk untuk diimpor.')
      return
    }
    const resolvedCustName = hpBatchCustomerId
      ? customers.find((c) => c.id === hpBatchCustomerId)?.name ?? hpBatchCustomerName
      : hpBatchCustomerName.trim() || (hpBatchType === 'internal' ? 'Internal HOMYPACK' : '')
    if (!resolvedCustName) {
      setHpError('Pilih atau isi nama pemilik barang / customer sebelum impor batch.')
      return
    }

    setHpBusy(true)
    setHpError('')
    setHpBatchNotice('')
    let syncedCount = 0
    let pendingCount = 0
    const conflicts: string[] = []
    let lastPending: PondProduction | null = null

    for (const p of selectedProducts) {
      const patch = mapLayoutingProductToFormPatch(group, p)
      try {
        const created = await createProduction({
          productName: patch.productName,
          customerId: hpBatchCustomerId || undefined,
          customerName: resolvedCustName,
          customerType: hpBatchType,
          topLength: patch.topLength,
          topWidth: patch.topWidth,
          bottomLength: patch.bottomLength,
          bottomWidth: patch.bottomWidth,
          upCount: patch.upCount,
          sheetQuantity: patch.sheetQuantity,
          actualOutput: 0,
          rejectQuantity: 0,
          notes: `Diimpor dari Layouting HOMYPACK ${group.group_id} (v${group.version})`,
          status: hpBatchStatus,
          homypackGroupId: patch.homypackGroupId,
          homypackProductId: patch.homypackProductId,
          homypackVersion: patch.homypackVersion,
        })
        if (created.homypackSyncStatus === 'pending_mark_used') {
          pendingCount += 1
          lastPending = created
        } else {
          syncedCount += 1
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal impor'
        conflicts.push(`${p.product_name}: ${msg}`)
      }
    }

    setHpBusy(false)
    setHpCheckedIds([])
    if (lastPending) setPendingSyncProd(lastPending)

    await loadLayoutingData(hpStatusFilter).catch(() => undefined)

    const summary = [
      syncedCount > 0 ? `${syncedCount} pekerjaan tersimpan & tersinkron ke HOMYPACK` : '',
      pendingCount > 0 ? `${pendingCount} tersimpan menunggu retry mark-used` : '',
      conflicts.length > 0 ? `${conflicts.length} ditolak/konflik` : '',
    ]
      .filter(Boolean)
      .join(' · ')

    if (conflicts.length > 0) {
      setHpError(`${summary}\n• ${conflicts.join('\n• ')}`)
    } else {
      setHpModalOpen(false)
      setSuccess(`Impor Batch Layouting ${group.group_id}: ${summary}.`)
      showPopup({
        title: 'Impor Batch HOMYPACK Selesai',
        message: `${summary}.`,
        tone: pendingCount > 0 ? 'warning' : 'success',
        linkLabel: 'Lihat Riwayat',
        linkTo: '/riwayat',
      })
    }
  }

  const handleRetryPendingSync = async () => {
    if (!pendingSyncProd) return
    setSyncRetryBusy(true)
    setError('')
    try {
      const updated = await syncHomypackMarkUsed(pendingSyncProd.id)
      setPendingSyncProd(null)
      setSuccess(
        `Sinkronisasi HOMYPACK berhasil untuk "${updated.productName}" (Ref: ${updated.pondJobRef}).`,
      )
      showPopup({
        title: 'Sinkronisasi HOMYPACK Berhasil',
        message: `Ref ${updated.pondJobRef} sudah ditandai terpakai di HOMYPACK.`,
        tone: 'success',
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Retry sinkronisasi gagal.'
      setError(msg)
      if (err instanceof HomypackApiError && err.status === 409) {
        setPendingSyncProd(null)
      }
    } finally {
      setSyncRetryBusy(false)
    }
  }

  const handleReportSyncErrorToHomypack = async () => {
    if (!pendingSyncProd?.homypackGroupId) return
    setSyncRetryBusy(true)
    try {
      await reportHomypackError(
        pendingSyncProd.homypackGroupId,
        pendingSyncProd.homypackSyncError || 'Gagal sinkronisasi mark-used dari ERP Pond',
        pendingSyncProd.id,
      )
      showPopup({
        title: 'Error Dilaporkan ke HOMYPACK',
        message: `Kelompok ${pendingSyncProd.homypackGroupId} ditandai api_error di dashboard HOMYPACK untuk ditinjau petugas Layouting.`,
        tone: 'warning',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim laporan error ke HOMYPACK.')
    } finally {
      setSyncRetryBusy(false)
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
        const syncPending = prod.homypackSyncStatus === 'pending_mark_used'
        const msg =
          syncPending
            ? `Pekerjaan "${prod.productName}" tersimpan (Ref: ${prod.pondJobRef}), tetapi sinkronisasi mark-used ke HOMYPACK gagal/timeout. Gunakan tombol Retry Sync di bawah (aman/idempoten).`
            : asStatus === 'completed'
              ? `Pekerjaan "${prod.productName}" tersimpan sebagai SELESAI — ${fmtNum(prod.sheetQuantity)} lembar · Total LC: ${fmtNum(savedLc)} LC (${prod.lcMultiplier ?? lcInfo.multiplier}×) · estimasi ${fmtNum(prod.estimatedOutput)} pcs, aktual ${fmtNum(actual || prod.estimatedOutput)} pcs.`
              : asStatus === 'pending'
                ? `Pekerjaan "${prod.productName}" dicatat sebagai BELUM DIKERJAKAN (${fmtNum(prod.sheetQuantity)} lembar · Total LC: ${fmtNum(savedLc)} LC · estimasi ${fmtNum(prod.estimatedOutput)} pcs).`
                : `Pekerjaan "${prod.productName}" dimulai — jam mulai tercatat otomatis (${fmtDateTime(prod.startTime)}). Total LC: ${fmtNum(savedLc)} LC · Estimasi ${fmtNum(prod.estimatedOutput)} pcs. Selesaikan nanti dari Riwayat Produksi.`
        setSuccess(msg)
        setPendingSyncProd(syncPending ? prod : null)
        setSelectedHomypack(null)
        showPopup({
          title: syncPending ? 'Tersimpan — Perlu Retry Sync HOMYPACK' : 'Pekerjaan Berhasil Disimpan',
          message: msg,
          tone: syncPending ? 'warning' : 'success',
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

      {!isEditing && !lockedForOperator && (
        <section className="ui-surface flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-ink">Integrasi Layouting HOMYPACK</h2>
              {hpHealth && (
                <Badge tone={hpHealth.ok ? 'success' : 'warning'}>{hpHealth.label}</Badge>
              )}
              {selectedHomypack && (
                <Badge tone="brand">
                  Terhubung: {selectedHomypack.groupId} · v{selectedHomypack.version}
                </Badge>
              )}
            </div>
            <p className="mt-1 text-xs text-ink-subtle">
              Ambil data kelompok layout siap pond (nama produk, jumlah lembar cetak, Up, dan ukuran atas/bawah) langsung dari REST API HOMYPACK.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedHomypack && (
              <button
                type="button"
                onClick={() => setSelectedHomypack(null)}
                className="btn-ghost h-9 px-3 text-xs"
              >
                Lepas Tautan
              </button>
            )}
            <button
              type="button"
              onClick={openLayoutingModal}
              className="btn-outline h-9 px-4 text-[13px] font-medium"
            >
              Ambil dari Layouting HOMYPACK
            </button>
          </div>
        </section>
      )}

      {pendingSyncProd && (
        <AlertBox tone="amber">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                Sinkronisasi HOMYPACK tertunda untuk "{pendingSyncProd.productName}" (Ref:{' '}
                <code className="font-mono text-xs">{pendingSyncProd.pondJobRef}</code>)
              </p>
              <p className="mt-0.5 text-xs">
                {pendingSyncProd.homypackSyncError || 'Gagal menghubungi server HOMYPACK saat menandai terpakai.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={syncRetryBusy}
                onClick={handleRetryPendingSync}
                className="btn-primary h-8 px-3 text-xs"
              >
                {syncRetryBusy ? 'Menyinkronkan…' : 'Retry Sync HOMYPACK'}
              </button>
              <button
                type="button"
                disabled={syncRetryBusy}
                onClick={handleReportSyncErrorToHomypack}
                className="btn-secondary h-8 px-3 text-xs"
              >
                Lapor Error ke HOMYPACK
              </button>
            </div>
          </div>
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

      {/* Modal Ambil dari Layouting HOMYPACK */}
      <Modal
        open={hpModalOpen}
        onClose={() => !hpBusy && setHpModalOpen(false)}
        title="Ambil dari Layouting HOMYPACK"
        subtitle="Pilih kelompok layout & produk untuk mengisi form otomatis (1 produk) atau impor beberapa produk sekaligus."
        wide
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="input-sm"
                value={hpStatusFilter}
                onChange={(e) => {
                  const next = e.target.value as 'ready' | 'all'
                  setHpStatusFilter(next)
                  loadLayoutingData(next)
                }}
              >
                <option value="ready">Siap Pond (ready)</option>
                <option value="all">Semua Kelompok (termasuk sudah dipakai)</option>
              </select>
              {hpHealth && (
                <Badge tone={hpHealth.ok ? 'success' : 'danger'}>{hpHealth.label}</Badge>
              )}
            </div>
            <button
              type="button"
              disabled={hpBusy}
              onClick={() => loadLayoutingData(hpStatusFilter)}
              className="btn-secondary h-8 px-3 text-xs"
            >
              {hpBusy ? 'Memuat…' : 'Muat Ulang'}
            </button>
          </div>

          {hpError && (
            <AlertBox tone="rose">
              <span className="whitespace-pre-line">{hpError}</span>
            </AlertBox>
          )}
          {hpBatchNotice && <AlertBox tone="emerald">{hpBatchNotice}</AlertBox>}

          {hpGroups.length === 0 ? (
            <div className="rounded-lg border border-line bg-surface-muted p-6 text-center text-sm text-ink-subtle">
              {hpBusy
                ? 'Mengambil kelompok layout dari server HOMYPACK…'
                : 'Belum ada kelompok layouting dengan status ini di server HOMYPACK.'}
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-5">
              {/* Daftar Kelompok */}
              <div className="space-y-2 lg:col-span-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Kelompok Layout ({hpGroups.length})
                </p>
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {hpGroups.map((g) => {
                    const unusedCount = g.products.filter((p) => !p.pond_used).length
                    const active = g.group_id === hpActiveGroupId
                    return (
                      <button
                        key={g.group_id}
                        type="button"
                        onClick={() => selectLayoutingGroup(g.group_id)}
                        className={`w-full rounded-lg border px-3 py-2.5 text-left transition ${
                          active
                            ? 'border-brand-500 bg-brand-50'
                            : 'border-line bg-surface hover:bg-surface-muted'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-ink">
                            {g.group_id}
                          </span>
                          <Badge tone={g.pond_used ? 'neutral' : 'success'}>
                            v{g.version} · {g.status}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-ink-subtle">
                          {unusedCount} siap / {g.products.length} produk total
                        </p>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Daftar Produk dalam Kelompok Terpilih */}
              <div className="space-y-3 lg:col-span-3">
                {(() => {
                  const activeGroup = hpGroups.find((g) => g.group_id === hpActiveGroupId)
                  if (!activeGroup) return null
                  const selectableIds = activeGroup.products
                    .filter(
                      (p) =>
                        !p.pond_used &&
                        !findDuplicateHomypackJob(
                          productions,
                          activeGroup.group_id,
                          p.product_id,
                          activeGroup.version,
                        ),
                    )
                    .map((p) => p.product_id)

                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                          Produk di {activeGroup.group_id} ({activeGroup.products.length})
                        </p>
                        {selectableIds.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setHpCheckedIds((prev) =>
                                prev.length === selectableIds.length ? [] : selectableIds,
                              )
                            }
                            className="text-xs font-medium text-brand-700 hover:underline"
                          >
                            {hpCheckedIds.length === selectableIds.length
                              ? 'Batal Pilih Semua'
                              : `Pilih Semua (${selectableIds.length})`}
                          </button>
                        )}
                      </div>

                      <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                        {activeGroup.products.map((p) => {
                          const localDup = findDuplicateHomypackJob(
                            productions,
                            activeGroup.group_id,
                            p.product_id,
                            activeGroup.version,
                          )
                          const disabled = Boolean(p.pond_used || localDup)
                          const checked = hpCheckedIds.includes(p.product_id)
                          return (
                            <div
                              key={p.product_id}
                              className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 ${
                                disabled
                                  ? 'border-line bg-surface-muted opacity-65'
                                  : 'border-line bg-surface'
                              }`}
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                                <input
                                  type="checkbox"
                                  disabled={disabled}
                                  checked={checked}
                                  onChange={(e) => {
                                    setHpCheckedIds((prev) =>
                                      e.target.checked
                                        ? [...prev, p.product_id]
                                        : prev.filter((id) => id !== p.product_id),
                                    )
                                  }}
                                  className="mt-1 h-4 w-4 rounded border-slate-300"
                                />
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-medium text-ink">
                                    {p.product_name}
                                  </p>
                                  <p className="text-xs text-ink-subtle tabular-nums">
                                    {fmtNum(p.print_sheets)} lbr · {p.up} Up · Atas {p.top_length}×
                                    {p.top_width} · Bawah {p.bottom_length}×{p.bottom_width} cm
                                  </p>
                                  {localDup && (
                                    <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                                      Sudah ada di ERP Pond ({localDup.pondJobRef || localDup.id})
                                    </p>
                                  )}
                                  {p.pond_used && !localDup && (
                                    <p className="mt-0.5 text-[11px] font-medium text-slate-600">
                                      Sudah ditandai terpakai di HOMYPACK
                                    </p>
                                  )}
                                </div>
                              </label>
                              <button
                                type="button"
                                disabled={disabled || hpBusy}
                                onClick={() => applyLayoutingProductToForm(activeGroup, p)}
                                className="btn-outline h-8 shrink-0 px-3 text-xs"
                              >
                                Isi ke Form
                              </button>
                            </div>
                          )
                        })}
                      </div>

                      {hpCheckedIds.length > 0 && (
                        <div className="space-y-2.5 rounded-lg border border-brand-200 bg-brand-50/60 p-3">
                          <p className="text-xs font-semibold text-brand-700">
                            Impor Batch ({hpCheckedIds.length} produk terpilih)
                          </p>
                          <div className="grid gap-2 sm:grid-cols-3">
                            <select
                              className="input-sm"
                              value={hpBatchType}
                              onChange={(e) => {
                                const nextType = e.target.value as CustomerType
                                setHpBatchType(nextType)
                                setHpBatchCustomerId('')
                                setHpBatchCustomerName(
                                  nextType === 'internal' ? 'Internal HOMYPACK' : '',
                                )
                              }}
                            >
                              <option value="internal">Internal HOMYPACK</option>
                              <option value="external">Customer Luar</option>
                            </select>
                            <select
                              className="input-sm"
                              value={hpBatchCustomerId}
                              onChange={(e) => {
                                const id = e.target.value
                                setHpBatchCustomerId(id)
                                const found = customers.find((c) => c.id === id)
                                if (found) setHpBatchCustomerName(found.name)
                              }}
                            >
                              <option value="">
                                {hpBatchType === 'internal'
                                  ? 'Internal HOMYPACK (Default)'
                                  : '— Pilih Customer —'}
                              </option>
                              {customers
                                .filter((c) => c.type === hpBatchType)
                                .map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                            </select>
                            <select
                              className="input-sm"
                              value={hpBatchStatus}
                              onChange={(e) =>
                                setHpBatchStatus(e.target.value as 'pending' | 'in_progress')
                              }
                            >
                              <option value="in_progress">Status: Sedang Dikerjakan</option>
                              <option value="pending">Status: Belum Dikerjakan</option>
                            </select>
                          </div>
                          {!hpBatchCustomerId && hpBatchType === 'external' && (
                            <input
                              className="input-sm w-full"
                              placeholder="Ketik nama customer luar…"
                              value={hpBatchCustomerName}
                              onChange={(e) => setHpBatchCustomerName(e.target.value)}
                            />
                          )}
                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={hpBusy}
                              onClick={handleBatchImportHomypack}
                              className="btn-primary h-8 px-4 text-xs"
                            >
                              {hpBusy
                                ? 'Mengimpor…'
                                : `Impor ${hpCheckedIds.length} Produk Sekaligus`}
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )
                })()}
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
