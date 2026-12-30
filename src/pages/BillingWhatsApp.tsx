import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import {
  BILLING_RULES,
  BILLING_SCHEDULE_DAY_LABEL,
  BILLING_SCHEDULE_DAY_OPTIONS,
  BILLING_SCHEDULE_MINUTE_OPTIONS,
  buildPublicInvoiceUrl,
  buildWhatsappShareUrl,
  fmtCount,
  fmtPeriodDateId,
  fmtRupiah,
  formatBillingScheduleLabel,
  getJakartaWeekPeriod,
  isValidCustomerPrice,
  runMandatoryBillingSimulation,
  todayWibYmd,
  type EditableInvoicePatch,
  type SimulationTestResult,
} from '../engine/billing'
import { downloadInvoicePdf } from '../engine/invoicePdf'
import { calculateBillingQuantity, calculateTotalLC } from '../engine/pondPricing'
import { fmtDateTime } from '../engine/kpi'
import {
  PAYMENT_STATUS_LABEL,
  STATUS_LABEL,
  type BillingScheduleDay,
  type InvoiceDeliveryComponent,
  type PaymentStatus,
  type ProductionStatus,
  type ScheduleSimulationResult,
  type WeeklyInvoice,
  type WeeklyInvoiceItem,
  type WhatsappStatus,
} from '../engine/types'
import {
  AlertBox,
  Badge,
  DEFAULT_PAGE_SIZE,
  EmptyState,
  Modal,
  PageHeader,
  Pagination,
  PaymentBadge,
  SectionHeader,
  StatCard,
  StatusBadge,
  WhatsappBadge,
  paginateItems,
} from '../components/ui'
import {
  IconAlertTriangle,
  IconCheckCircle,
  IconDownload,
  IconEdit,
  IconEye,
  IconMessage,
  IconPlus,
  IconRotateCcw,
  IconSearch,
  IconShare,
  IconTrash,
  IconWallet,
} from '../components/icons'
import { useFeedback } from '../components/FeedbackPopup'

type TabId = 'invoices' | 'wa_logs' | 'audit' | 'simulation'
type PreviewTabId = 'document' | 'whatsapp'

interface EditableInvoiceItem extends WeeklyInvoiceItem {
  _rowId: string
}

export default function BillingWhatsApp() {
  const {
    user,
    mode,
    customers,
    weeklyInvoices,
    whatsappLogs,
    billingSettings,
    billingAuditLogs,
    adminNotifications,
    updateBillingSettings,
    updateCustomerPrice,
    generateWeeklyBilling,
    updateInvoicePaymentStatus,
    updateWeeklyInvoice,
    softDeleteWeeklyInvoice,
    restoreWeeklyInvoice,
    sendInvoiceWhatsapp,
    simulateBillingReminder,
    sendTestReminderWhatsapp,
    runScheduledBillingNow,
    resolveAdminNotification,
  } = useApp()
  const { showPopup } = useFeedback()

  const [searchParams, setSearchParams] = useSearchParams()
  const defaultWeek = useMemo(() => getJakartaWeekPeriod(), [])
  const [periodStart, setPeriodStart] = useState(defaultWeek.periodStart)
  const [periodEnd, setPeriodEnd] = useState(defaultWeek.periodEnd)

  const spTab = (searchParams.get('tab') as TabId) || 'invoices'
  const spPay = (searchParams.get('pay') as 'all' | PaymentStatus) || 'all'
  const spKey = `${spTab}|${spPay}`
  const [prevSpKey, setPrevSpKey] = useState(spKey)
  const [tab, setTab] = useState<TabId>(spTab)
  const [payFilter, setPayFilter] = useState<'all' | PaymentStatus>(spPay)
  if (spKey !== prevSpKey) {
    setPrevSpKey(spKey)
    setTab(spTab)
    setPayFilter(spPay)
  }
  /** Tab disimpan di URL agar menu aktif di sidebar selalu sesuai dengan tab yang tampil. */
  const selectTab = (next: TabId) => {
    const params = new URLSearchParams(searchParams)
    params.set('tab', next)
    if (payFilter === 'all') params.delete('pay')
    else params.set('pay', payFilter)
    setSearchParams(params, { replace: true })
    setTab(next)
  }
  const [waFilter, setWaFilter] = useState<'all' | WhatsappStatus>('all')
  const [invoiceScope, setInvoiceScope] = useState<'active' | 'deleted'>('active')
  const [search, setSearch] = useState('')
  const [invoicePage, setInvoicePage] = useState(1)
  const [waLogPage, setWaLogPage] = useState(1)
  const [auditPage, setAuditPage] = useState(1)

  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  // Preview Modal
  const [detailInvoice, setDetailInvoice] = useState<WeeklyInvoice | null>(null)
  const [previewTab, setPreviewTab] = useState<PreviewTabId>('document')

  // Payment Modal
  const [paymentModal, setPaymentModal] = useState<WeeklyInvoice | null>(null)
  const [payStatus, setPayStatus] = useState<PaymentStatus>('unpaid')
  const [payAmount, setPayAmount] = useState('')
  const [payNote, setPayNote] = useState('')

  // Fix Price Modal
  const [fixPriceInvoice, setFixPriceInvoice] = useState<WeeklyInvoice | null>(null)
  const [fixPriceVal, setFixPriceVal] = useState('')

  // Edit Invoice Modal
  const [editingInvoice, setEditingInvoice] = useState<WeeklyInvoice | null>(null)
  const [editInvoiceNumber, setEditInvoiceNumber] = useState('')
  const [editCustomerName, setEditCustomerName] = useState('')
  const [editCompanyName, setEditCompanyName] = useState('')
  const [editCustomerPhone, setEditCustomerPhone] = useState('')
  const [editPeriodStart, setEditPeriodStart] = useState('')
  const [editPeriodEnd, setEditPeriodEnd] = useState('')
  const [editDefaultPrice, setEditDefaultPrice] = useState('')
  const [editManualTotal, setEditManualTotal] = useState('')
  const [editNote, setEditNote] = useState('')
  const [editItems, setEditItems] = useState<EditableInvoiceItem[]>([])

  // Soft Delete Confirmation Modal
  const [deletingInvoice, setDeletingInvoice] = useState<WeeklyInvoice | null>(null)
  const [deleteReason, setDeleteReason] = useState('')

  // Activation Confirmation Modal
  const [confirmActivation, setConfirmActivation] = useState<{
    field: 'enabled' | 'autoSendEnabled'
    nextValue: boolean
  } | null>(null)

  const [simResult, setSimResult] = useState<SimulationTestResult | null>(null)

  // Setting Jadwal Manual + Simulasi Pengingat Realtime
  const settingsSchedKey = `${billingSettings.scheduleDay}|${billingSettings.scheduleHourWib}`
  const [prevSettingsSchedKey, setPrevSettingsSchedKey] = useState(settingsSchedKey)
  const [schedDay, setSchedDay] = useState<BillingScheduleDay>(billingSettings.scheduleDay)
  const [schedHour, setSchedHour] = useState(billingSettings.scheduleHourWib.split(':')[0] || '21')
  const [schedMinute, setSchedMinute] = useState(
    BILLING_SCHEDULE_MINUTE_OPTIONS.includes(
      (billingSettings.scheduleHourWib.split(':')[1] || '00') as (typeof BILLING_SCHEDULE_MINUTE_OPTIONS)[number],
    )
      ? billingSettings.scheduleHourWib.split(':')[1]
      : '00',
  )
  if (settingsSchedKey !== prevSettingsSchedKey) {
    setPrevSettingsSchedKey(settingsSchedKey)
    setSchedDay(billingSettings.scheduleDay)
    const [h, m] = billingSettings.scheduleHourWib.split(':')
    setSchedHour(h || '21')
    setSchedMinute(
      BILLING_SCHEDULE_MINUTE_OPTIONS.includes(
        (m || '00') as (typeof BILLING_SCHEDULE_MINUTE_OPTIONS)[number],
      )
        ? m
        : '00',
    )
  }

  const [simModalOpen, setSimModalOpen] = useState(false)
  const [simBusy, setSimBusy] = useState(false)
  const [simError, setSimError] = useState('')
  const [simRealtime, setSimRealtime] = useState<ScheduleSimulationResult | null>(null)
  const [simPreviewCust, setSimPreviewCust] = useState<{ name: string; msg: string } | null>(null)
  const [testPhone, setTestPhone] = useState('')
  const [testSendOut, setTestSendOut] = useState<{
    ok: boolean
    phone: string
    response: string
  } | null>(null)

  const activeInvoices = useMemo(
    () => weeklyInvoices.filter((inv) => !inv.deletedAt),
    [weeklyInvoices],
  )
  const deletedInvoices = useMemo(
    () => weeklyInvoices.filter((inv) => Boolean(inv.deletedAt)),
    [weeklyInvoices],
  )

  const filteredInvoices = useMemo(() => {
    const base = invoiceScope === 'deleted' ? deletedInvoices : activeInvoices
    const q = search.trim().toLowerCase()
    return base.filter((inv) => {
      if (payFilter !== 'all' && inv.paymentStatus !== payFilter) return false
      if (waFilter !== 'all' && inv.whatsappStatus !== waFilter) return false
      if (!q) return true
      return (
        inv.customerName.toLowerCase().includes(q) ||
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.periodKey.toLowerCase().includes(q)
      )
    })
  }, [invoiceScope, activeInvoices, deletedInvoices, payFilter, waFilter, search])

  const openNotifications = useMemo(
    () => adminNotifications.filter((n) => !n.resolved),
    [adminNotifications],
  )

  const stats = useMemo(() => {
    const validTotal = activeInvoices
      .filter((i) => i.hasValidPrice && i.totalInvoice !== null)
      .reduce((s, i) => s + (i.totalInvoice ?? 0), 0)
    const sentCount = activeInvoices.filter((i) => i.whatsappStatus === 'sent').length
    const reviewCount = activeInvoices.filter((i) => i.needsReview).length
    const paidCount = activeInvoices.filter((i) => i.paymentStatus === 'paid').length
    return { validTotal, sentCount, reviewCount, paidCount }
  }, [activeInvoices])

  const editPreviewComputedTotal = useMemo(() => {
    const sum = editItems.reduce((acc, it) => acc + (it.subtotal ?? 0), 0)
    const override = editManualTotal.trim()
    if (override !== '' && Number.isFinite(Number(override)) && Number(override) >= 0) {
      return Math.round(Number(override))
    }
    return sum
  }, [editItems, editManualTotal])

  const editPreviewTotalLC = useMemo(
    () => editItems.reduce((acc, it) => acc + Math.max(0, Number(it.totalPondCount || 0)), 0),
    [editItems],
  )

  if (!user || (user.role !== 'owner' && user.role !== 'viewer')) {
    return <AlertBox tone="rose">Halaman ini khusus Owner/Admin dan Viewer.</AlertBox>
  }

  const isOwner = user.role === 'owner'

  const handleGenerate = async () => {
    setError('')
    setNotice('')
    if (!periodStart || !periodEnd || periodStart > periodEnd) {
      setError('Periode Senin–Sabtu tidak valid.')
      return
    }
    setBusy(true)
    try {
      const res = await generateWeeklyBilling(periodStart, periodEnd)
      setNotice(
        `Proses invoice periode ${fmtPeriodDateId(periodStart)} - ${fmtPeriodDateId(periodEnd)}: ` +
          `${res.createdOrUpdated} invoice dibuat, ${res.skippedDuplicates} dilewati (anti-duplikasi), ` +
          `${res.needsReviewCount} butuh pemeriksaan harga.`,
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal membuat invoice mingguan.')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmActivation = async () => {
    if (!confirmActivation) return
    setError('')
    setBusy(true)
    try {
      const patch =
        confirmActivation.field === 'enabled'
          ? {
              enabled: confirmActivation.nextValue,
              ...(confirmActivation.nextValue ? {} : { autoSendEnabled: false }),
            }
          : { autoSendEnabled: confirmActivation.nextValue }
      await updateBillingSettings(patch)
      setNotice(
        `Pengaturan aktivasi diperbarui: enabled=${
          confirmActivation.field === 'enabled'
            ? confirmActivation.nextValue
            : billingSettings.enabled
        }, autoSendEnabled=${
          confirmActivation.field === 'autoSendEnabled'
            ? confirmActivation.nextValue
            : confirmActivation.nextValue === false && confirmActivation.field === 'enabled'
              ? false
              : billingSettings.autoSendEnabled
        }.`,
      )
      setConfirmActivation(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal mengubah aktivasi.')
    } finally {
      setBusy(false)
    }
  }

  const handleSaveSchedule = async () => {
    setError('')
    setBusy(true)
    const nextHourWib = `${schedHour}:${schedMinute}`
    try {
      await updateBillingSettings({
        scheduleDay: schedDay,
        scheduleHourWib: nextHourWib,
      })
      const label = formatBillingScheduleLabel(schedDay, nextHourWib)
      const msg = `Jadwal pengingat WhatsApp otomatis disimpan: ${label}.`
      setNotice(msg)
      showPopup({ title: 'Jadwal Pengingat Disimpan', message: msg, tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan jadwal pengingat.')
    } finally {
      setBusy(false)
    }
  }

  const handleRunRealtimeSimulation = async () => {
    setSimModalOpen(true)
    setSimError('')
    setSimBusy(true)
    try {
      const res = await simulateBillingReminder(periodStart, periodEnd)
      setSimRealtime(res)
    } catch (e) {
      setSimError(e instanceof Error ? e.message : 'Gagal menjalankan simulasi realtime.')
    } finally {
      setSimBusy(false)
    }
  }

  const handleSendTestReminder = async () => {
    setSimError('')
    setTestSendOut(null)
    if (!testPhone.trim()) {
      setSimError('Masukkan nomor WhatsApp tujuan test terlebih dahulu (mis. 0812xxxx).')
      return
    }
    setSimBusy(true)
    try {
      const res = await sendTestReminderWhatsapp(testPhone.trim(), periodStart, periodEnd)
      setTestSendOut({ ok: res.ok, phone: res.phone, response: res.response })
      showPopup({
        title: res.ok ? 'Uji Pengingat WA Terkirim' : 'Uji Pengingat WA Gagal',
        message: `Target: ${res.phone} · Status: ${res.status}`,
        tone: res.ok ? 'success' : 'warning',
      })
    } catch (e) {
      setSimError(e instanceof Error ? e.message : 'Gagal mengirim uji pengingat WhatsApp.')
    } finally {
      setSimBusy(false)
    }
  }

  const handleRunScheduledBatchNow = async () => {
    setSimError('')
    setSimBusy(true)
    try {
      const res = await runScheduledBillingNow(periodStart, periodEnd)
      const sentOk = (res.sentResults ?? []).filter((r) => r.ok).length
      const msg = res.skipped
        ? res.reason || 'Scheduler dilewati.'
        : `Batch selesai: ${res.createdOrUpdated ?? 0} invoice diproses, ${sentOk}/${res.sentResults?.length ?? 0} WhatsApp terkirim.`
      setNotice(msg)
      showPopup({
        title: res.skipped ? 'Scheduler Dilewati' : 'Batch Pengingat Dijalankan',
        message: msg,
        tone: res.skipped ? 'info' : 'success',
      })
      const refreshed = await simulateBillingReminder(periodStart, periodEnd)
      setSimRealtime(refreshed)
    } catch (e) {
      setSimError(e instanceof Error ? e.message : 'Gagal menjalankan batch scheduler.')
    } finally {
      setSimBusy(false)
    }
  }

  const handleSavePayment = async () => {
    if (!paymentModal) return
    setError('')
    setBusy(true)
    try {
      await updateInvoicePaymentStatus(paymentModal.id, {
        paymentStatus: payStatus,
        paidAmount: payAmount.trim() ? Number(payAmount) : undefined,
        paymentNote: payNote,
      })
      const msg =
        `Status pembayaran ${paymentModal.invoiceNumber} diperbarui menjadi "${PAYMENT_STATUS_LABEL[payStatus]}". Status pengiriman WhatsApp tidak diubah.`
      setNotice(msg)
      setPaymentModal(null)
      showPopup({ title: 'Status Pembayaran Disimpan', message: msg, tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memperbarui pembayaran.')
    } finally {
      setBusy(false)
    }
  }

  const handleFixPriceAndRegenerate = async () => {
    if (!fixPriceInvoice) return
    setError('')
    const price = Number(fixPriceVal)
    if (!Number.isFinite(price) || price <= 0) {
      setError('Harga per 1.000 lembar wajib lebih dari 0.')
      return
    }
    setBusy(true)
    try {
      await updateCustomerPrice(fixPriceInvoice.customerId, price, todayWibYmd(), 'Dilengkapi dari daftar pemeriksaan invoice')
      await generateWeeklyBilling(fixPriceInvoice.periodStart, fixPriceInvoice.periodEnd, {
        regenerateNeedsReview: true,
        onlyCustomerId: fixPriceInvoice.customerId,
      })
      const msg =
        `Tarif ${fixPriceInvoice.customerName} ditetapkan (${fmtRupiah(price)} / 1.000 lembar) dan invoice ${fixPriceInvoice.invoiceNumber} berhasil dibuat ulang.`
      setNotice(msg)
      setFixPriceInvoice(null)
      setFixPriceVal('')
      showPopup({ title: 'Harga & Invoice Diperbarui', message: msg, tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal melengkapi harga & membuat invoice ulang.')
    } finally {
      setBusy(false)
    }
  }

  const handleSendWa = async (
    inv: WeeklyInvoice,
    dryRun: boolean,
    component: InvoiceDeliveryComponent | 'all' = 'all',
    forceResendAll = false,
  ) => {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const isRetry =
        inv.whatsappStatus === 'failed' || inv.whatsappStatus === 'sent' || component !== 'all'
      const res = await sendInvoiceWhatsapp(inv.id, {
        dryRun,
        isRetry,
        component,
        forceResendAll,
      })
      const msg = dryRun
        ? `Simulasi kirim 3 komponen (Teks, PDF, Link) untuk ${inv.invoiceNumber} tercatat (${res.status}).`
        : `Pengiriman Fonnte ${inv.invoiceNumber} (${component === 'all' ? 'Teks + PDF + Link' : component.toUpperCase()}): ${res.status}.`
      setNotice(msg)
      showPopup({
        title: res.ok ? 'Pengiriman WhatsApp Selesai' : 'Sebagian/Semua Pengiriman Gagal',
        message: msg,
        tone: res.ok ? 'success' : 'warning',
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal mengirim WhatsApp.')
    } finally {
      setBusy(false)
    }
  }

  const handleDownloadPdf = (inv: WeeklyInvoice) => {
    setError('')
    try {
      downloadInvoicePdf(inv)
      setNotice(`Invoice ${inv.invoiceNumber} berhasil diunduh sebagai PDF.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal membuat file PDF invoice.')
    }
  }

  const handleShareWhatsapp = (inv: WeeklyInvoice) => {
    setError('')
    const url = buildWhatsappShareUrl(inv.customerPhone, inv.whatsappMessage)
    if (!url) {
      setError(
        `Nomor WhatsApp untuk "${inv.customerName}" belum diisi. Lengkapi di Master Customer Luar atau lewat tombol Edit Invoice.`,
      )
      return
    }
    window.open(url, '_blank', 'noopener,noreferrer')
    setNotice(`Membuka WhatsApp Web untuk mengirim ${inv.invoiceNumber} ke ${inv.customerPhone}.`)
  }

  const handleCopyWhatsappText = async (inv: WeeklyInvoice) => {
    try {
      await navigator.clipboard.writeText(inv.whatsappMessage)
      setNotice(`Teks invoice ${inv.invoiceNumber} disalin ke clipboard.`)
    } catch {
      setError('Gagal menyalin teks ke clipboard browser.')
    }
  }

  const openEditModal = (inv: WeeklyInvoice) => {
    setError('')
    setEditingInvoice(inv)
    setEditInvoiceNumber(inv.invoiceNumber)
    setEditCustomerName(inv.customerName)
    setEditCompanyName(inv.companyName ?? '')
    setEditCustomerPhone(inv.customerPhone ?? '')
    setEditPeriodStart(inv.periodStart)
    setEditPeriodEnd(inv.periodEnd)
    setEditDefaultPrice(
      inv.pricePer1000Snapshot !== null ? String(inv.pricePer1000Snapshot) : '',
    )
    const itemsSum = inv.items.reduce((s, it) => s + (it.subtotal ?? 0), 0)
    setEditManualTotal(
      inv.totalInvoice !== null && inv.totalInvoice !== itemsSum
        ? String(inv.totalInvoice)
        : '',
    )
    setEditNote('')
    setEditItems(
      inv.items.map((it, idx) => ({
        ...it,
        _rowId: `${it.productionId}_${idx}`,
      })),
    )
  }

  const updateEditItem = (
    rowId: string,
    patch: Partial<EditableInvoiceItem>,
    recalcMode: 'dims' | 'lc' | 'billing' | 'direct' = 'direct',
  ) => {
    setEditItems((prev) =>
      prev.map((it) => {
        if (it._rowId !== rowId) return it
        const next: EditableInvoiceItem = { ...it, ...patch }
        if (recalcMode === 'dims') {
          const lc = calculateTotalLC(
            Number(next.sheetQuantity || 0),
            Number(next.topLength || 0),
            Number(next.topWidth || 0),
            Number(next.bottomLength || 0),
            Number(next.bottomWidth || 0),
          )
          next.pondMultiplier = lc.multiplier
          next.totalPondCount = lc.totalLC
          next.billingQuantity = calculateBillingQuantity(lc.totalLC)
        } else if (recalcMode === 'lc') {
          next.billingQuantity = calculateBillingQuantity(Number(next.totalPondCount || 0))
        }
        if (recalcMode === 'dims' || recalcMode === 'lc' || recalcMode === 'billing') {
          const price = next.pricePer1000Snapshot
          next.subtotal =
            price !== null && Number.isFinite(price) && price > 0
              ? Math.round((Number(next.billingQuantity || 0) / 1000) * price)
              : null
        }
        if (next.status) {
          next.statusLabel = STATUS_LABEL[next.status] ?? next.status
        }
        return next
      }),
    )
  }

  const applyDefaultPriceToItems = () => {
    const p = Number(editDefaultPrice)
    if (!Number.isFinite(p) || p <= 0) {
      setError('Masukkan tarif per 1.000 lembar yang valid (> 0) sebelum menerapkan.')
      return
    }
    setError('')
    setEditItems((prev) =>
      prev.map((it) => ({
        ...it,
        pricePer1000Snapshot: p,
        subtotal: Math.round((Number(it.billingQuantity || 0) / 1000) * p),
      })),
    )
  }

  const addManualItem = () => {
    const fallbackPrice =
      Number(editDefaultPrice) > 0
        ? Number(editDefaultPrice)
        : editingInvoice?.pricePer1000Snapshot ?? null
    const lc = 1000
    const billing = calculateBillingQuantity(lc)
    setEditItems((prev) => [
      ...prev,
      {
        _rowId: `manual_${Date.now()}_${prev.length}`,
        productionId: `manual_${Date.now()}`,
        productName: 'Pekerjaan Pond Tambahan',
        startTime: new Date().toISOString(),
        status: 'completed',
        statusLabel: STATUS_LABEL.completed,
        topLength: 12,
        topWidth: 20,
        bottomLength: 12,
        bottomWidth: 20,
        sheetQuantity: 1000,
        upCount: 2,
        totalOutput: 2000,
        pondMultiplier: 1,
        totalPondCount: lc,
        billingQuantity: billing,
        pricePer1000Snapshot: fallbackPrice,
        subtotal:
          fallbackPrice !== null ? Math.round((billing / 1000) * fallbackPrice) : null,
      },
    ])
  }

  const removeEditItem = (rowId: string) => {
    setEditItems((prev) => prev.filter((it) => it._rowId !== rowId))
  }

  const handleSaveEditedInvoice = async () => {
    if (!editingInvoice) return
    setError('')
    if (!editInvoiceNumber.trim() || !editCustomerName.trim()) {
      setError('Nomor invoice dan nama customer wajib diisi.')
      return
    }
    if (!editPeriodStart || !editPeriodEnd || editPeriodStart > editPeriodEnd) {
      setError('Periode invoice tidak valid.')
      return
    }
    if (editItems.length === 0) {
      setError('Minimal harus ada 1 rincian pekerjaan pada invoice.')
      return
    }
    for (const it of editItems) {
      if (!it.productName.trim()) {
        setError('Nama produk / pekerjaan pada setiap baris wajib diisi.')
        return
      }
      if (!Number.isFinite(Number(it.sheetQuantity)) || Number(it.sheetQuantity) <= 0) {
        setError(`Jumlah lembar pada "${it.productName}" harus lebih dari 0.`)
        return
      }
      if (Number(it.totalPondCount) < 0) {
        setError(`Jumlah LC pada "${it.productName}" tidak boleh negatif.`)
        return
      }
    }

    const patch: EditableInvoicePatch = {
      invoiceNumber: editInvoiceNumber.trim(),
      customerName: editCustomerName.trim(),
      companyName: editCompanyName.trim(),
      customerPhone: editCustomerPhone.trim(),
      periodStart: editPeriodStart,
      periodEnd: editPeriodEnd,
      pricePer1000Snapshot:
        editDefaultPrice.trim() && Number(editDefaultPrice) > 0
          ? Number(editDefaultPrice)
          : null,
      manualTotalOverride:
        editManualTotal.trim() !== '' ? Math.round(Number(editManualTotal)) : null,
      items: editItems.map(({ _rowId: _omit, ...rest }) => rest),
    }

    setBusy(true)
    try {
      const updated = await updateWeeklyInvoice(editingInvoice.id, patch, editNote)
      if (detailInvoice?.id === updated.id) {
        setDetailInvoice(updated)
      }
      setEditingInvoice(null)
      const msg = `Invoice ${updated.invoiceNumber} diperbarui (${fmtRupiah(updated.totalInvoice)}) dan dicatat di audit log.`
      setNotice(msg)
      showPopup({ title: 'Perubahan Invoice Disimpan', message: msg, tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan perubahan invoice.')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmSoftDelete = async () => {
    if (!deletingInvoice) return
    setError('')
    setBusy(true)
    try {
      await softDeleteWeeklyInvoice(deletingInvoice.id, deleteReason)
      if (detailInvoice?.id === deletingInvoice.id) {
        setDetailInvoice(null)
      }
      const msg = `Invoice ${deletingInvoice.invoiceNumber} dipindahkan ke Arsip Terhapus (soft delete) dan masih bisa dipulihkan kapan saja.`
      setNotice(msg)
      setDeletingInvoice(null)
      setDeleteReason('')
      showPopup({ title: 'Invoice Dihapus (Arsip)', message: msg, tone: 'delete' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menghapus invoice.')
    } finally {
      setBusy(false)
    }
  }

  const handleRestoreInvoice = async (inv: WeeklyInvoice) => {
    setError('')
    setBusy(true)
    try {
      await restoreWeeklyInvoice(inv.id)
      const msg = `Invoice ${inv.invoiceNumber} berhasil dipulihkan kembali ke daftar aktif.`
      setNotice(msg)
      showPopup({ title: 'Invoice Dipulihkan', message: msg, tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memulihkan invoice.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="WhatsApp Automatic Weekly Billing · Fonnte + Cloud Scheduler"
        title="Tagihan & WA Mingguan Customer Luar"
        description={
          <>
            Kelola invoice mingguan (preview, unduh PDF, share WhatsApp, edit, soft delete), periode{' '}
            <b>Senin–Sabtu</b> setiap <b>Sabtu pukul 21:00 WIB</b> ({BILLING_RULES.timezone}).
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/customers" className="btn-secondary">
              Customer Luar
            </Link>
            <Link to="/harga-jasa" className="btn-secondary">
              Harga Jasa
            </Link>
          </div>
        }
      />

      {/* Ringkasan Statistik */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Total Nilai Invoice Valid"
          value={fmtRupiah(stats.validTotal)}
          sub={`${activeInvoices.length} invoice aktif`}
          icon={<IconWallet className="h-4 w-4" />}
          accent="emerald"
        />
        <StatCard
          label="WA Terkirim"
          value={fmtCount(stats.sentCount)}
          sub="Provider Fonnte"
          icon={<IconMessage className="h-4 w-4" />}
          accent="sky"
        />
        <StatCard
          label="Perlu Pemeriksaan"
          value={fmtCount(stats.reviewCount)}
          sub="Harga belum valid"
          icon={<IconAlertTriangle className="h-4 w-4" />}
          accent="amber"
        />
        <StatCard
          label="Invoice Lunas"
          value={fmtCount(stats.paidCount)}
          sub="Status bayar terpisah"
          icon={<IconCheckCircle className="h-4 w-4" />}
          accent="brand"
        />
      </div>

      {/* Panel Aktivasi & Jadwal */}
      <div className="ui-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="section-title">Aktivasi Sistem &amp; Jadwal Scheduler</h2>
              <Badge tone={billingSettings.enabled ? 'success' : 'neutral'}>
                enabled = {String(billingSettings.enabled)}
              </Badge>
              <Badge tone={billingSettings.autoSendEnabled ? 'success' : 'neutral'}>
                autoSendEnabled = {String(billingSettings.autoSendEnabled)}
              </Badge>
            </div>
            <p className="text-[13px] leading-[19.5px] text-ink-subtle">
              Jadwal aktif:{' '}
              <b className="font-medium text-ink">
                {formatBillingScheduleLabel(
                  billingSettings.scheduleDay,
                  billingSettings.scheduleHourWib,
                )}
              </b>{' '}
              (<code className="font-mono text-xs">*/15 * * * *</code> ·{' '}
              <code className="font-mono text-xs">{BILLING_RULES.timezone}</code>) · Provider:{' '}
              <b className="font-medium text-ink">{BILLING_RULES.whatsappProvider}</b> · Worker:{' '}
              <b className="font-medium text-ink">Cloudflare Workers</b>.
            </p>
          </div>

          {isOwner && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleRunRealtimeSimulation}
                className="btn-secondary"
              >
                Simulasi Pengingat (Realtime)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setConfirmActivation({
                    field: 'enabled',
                    nextValue: !billingSettings.enabled,
                  })
                }
                className="btn-secondary"
              >
                {billingSettings.enabled ? 'Nonaktifkan Sistem' : 'Aktifkan Sistem (Owner)'}
              </button>
              <button
                type="button"
                disabled={busy || !billingSettings.enabled}
                onClick={() =>
                  setConfirmActivation({
                    field: 'autoSendEnabled',
                    nextValue: !billingSettings.autoSendEnabled,
                  })
                }
                className={billingSettings.autoSendEnabled ? 'btn-danger' : 'btn-primary'}
              >
                {billingSettings.autoSendEnabled
                  ? 'Matikan Kirim Otomatis'
                  : 'Aktifkan Kirim WA Otomatis'}
              </button>
            </div>
          )}
        </div>

        {isOwner && (
          <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
            <div>
              <label className="label">Hari Pengingat</label>
              <select
                className="input-sm"
                value={schedDay}
                onChange={(e) => setSchedDay(e.target.value as BillingScheduleDay)}
              >
                {BILLING_SCHEDULE_DAY_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {BILLING_SCHEDULE_DAY_LABEL[d]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Jam (WIB)</label>
              <select
                className="input-sm"
                value={schedHour}
                onChange={(e) => setSchedHour(e.target.value)}
              >
                {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')).map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Menit</label>
              <select
                className="input-sm"
                value={schedMinute}
                onChange={(e) => setSchedMinute(e.target.value)}
              >
                {BILLING_SCHEDULE_MINUTE_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={
                busy ||
                (schedDay === billingSettings.scheduleDay &&
                  `${schedHour}:${schedMinute}` === billingSettings.scheduleHourWib)
              }
              onClick={handleSaveSchedule}
              className="btn-primary"
            >
              {busy ? 'Menyimpan…' : 'Simpan Jadwal'}
            </button>
            <p className="text-xs text-ink-subtle">
              Cloudflare Worker mengecek jadwal setiap 15 menit (WIB) dan tidak mengirim ganda.
            </p>
          </div>
        )}
        {!billingSettings.enabled && (
          <div className="mt-3">
            <AlertBox tone="amber">
              Sistem dalam kondisi aman (<code>enabled = false, autoSendEnabled = false</code>). Tidak ada
              WhatsApp sungguhan yang dikirim selama pengembangan &amp; pengujian.
            </AlertBox>
          </div>
        )}
      </div>

      {/* Notifikasi Admin */}
      {(openNotifications.length > 0 || stats.reviewCount > 0) && (
        <AlertBox tone="rose">
          <div className="space-y-2">
            <p className="font-semibold">
              Daftar Pemeriksaan Admin ({openNotifications.length || stats.reviewCount} item)
            </p>
            <p className="text-[13px]">
              Customer berikut memiliki pekerjaan pada periode yang dipilih tetapi harga jasa pond
              belum ditetapkan. Invoice tidak dikirim otomatis dan pekerjaan belum ditandai tertagih.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {activeInvoices
                .filter((i) => i.needsReview)
                .map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink"
                  >
                    <span>
                      <b>{inv.customerName}</b> ({inv.periodStart} - {inv.periodEnd} · {inv.totalJobs}{' '}
                      job / {fmtCount(inv.totalOutput)} hasil)
                    </span>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => {
                          setError('')
                          const cust = customers.find((c) => c.id === inv.customerId)
                          setFixPriceVal(
                            cust && isValidCustomerPrice(cust.pricePer1000)
                              ? String(cust.pricePer1000)
                              : '',
                          )
                          setFixPriceInvoice(inv)
                        }}
                        className="btn-primary h-7 px-2.5 text-xs"
                      >
                        Lengkapi Harga &amp; Buat Invoice Ulang
                      </button>
                    )}
                  </div>
                ))}
              {openNotifications
                .filter((n) => !activeInvoices.some((i) => i.periodKey === n.periodKey && i.needsReview))
                .map((n) => (
                  <div
                    key={n.id}
                    className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink"
                  >
                    <span>{n.title}</span>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => resolveAdminNotification(n.id)}
                        className="font-medium text-brand-700 hover:underline"
                      >
                        Tandai Selesai
                      </button>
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
              className="text-[13px] font-medium hover:underline"
            >
              Tutup
            </button>
          </div>
        </AlertBox>
      )}
      {error && <AlertBox tone="rose">{error}</AlertBox>}

      {/* Generator Periode Senin–Sabtu */}
      <div className="ui-surface flex flex-wrap items-end justify-between gap-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label">Periode Mulai (Senin)</label>
            <input
              type="date"
              className="input-sm"
              value={periodStart}
              onChange={(e) => setPeriodStart(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Periode Selesai (Sabtu)</label>
            <input
              type="date"
              className="input-sm"
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.target.value)}
            />
          </div>
          <button
            type="button"
            onClick={() => {
              const w = getJakartaWeekPeriod()
              setPeriodStart(w.periodStart)
              setPeriodEnd(w.periodEnd)
            }}
            className="btn-secondary"
          >
            Pekan Ini (WIB)
          </button>
        </div>
        {isOwner && (
          <button type="button" disabled={busy} onClick={handleGenerate} className="btn-primary">
            {busy ? 'Memproses…' : 'Buat Invoice Mingguan Periode Ini'}
          </button>
        )}
      </div>

      {/* Navigasi Tab */}
      <div className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
        {(
          [
            { id: 'invoices', label: `Daftar Invoice (${activeInvoices.length})` },
            { id: 'wa_logs', label: `Log WhatsApp (${whatsappLogs.length})` },
            { id: 'audit', label: `Audit Log Billing (${billingAuditLogs.length})` },
            { id: 'simulation', label: 'Simulasi Pengujian Wajib' },
          ] as Array<{ id: TabId; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => selectTab(t.id)}
            className={`h-8 rounded-md px-3 text-[13px] font-medium transition ${
              tab === t.id ? 'bg-surface text-ink shadow-surface' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: INVOICES */}
      {tab === 'invoices' && (
        <div className="space-y-4">
          <div className="ui-surface grid gap-3 p-4 sm:grid-cols-5">
            <div className="sm:col-span-2">
              <label className="label">Cari Invoice / Customer</label>
              <div className="relative">
                <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
                <input
                  className="input pl-9"
                  placeholder="Nomor invoice, customer, atau periodKey…"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setInvoicePage(1)
                  }}
                />
              </div>
            </div>
            <div>
              <label className="label">Status Pembayaran</label>
              <select
                className="input"
                value={payFilter}
                onChange={(e) => {
                  setPayFilter(e.target.value as 'all' | PaymentStatus)
                  setInvoicePage(1)
                }}
              >
                <option value="all">Semua</option>
                <option value="unpaid">Belum Dibayar</option>
                <option value="dp">DP</option>
                <option value="paid">Lunas</option>
              </select>
            </div>
            <div>
              <label className="label">Status WhatsApp</label>
              <select
                className="input"
                value={waFilter}
                onChange={(e) => {
                  setWaFilter(e.target.value as 'all' | WhatsappStatus)
                  setInvoicePage(1)
                }}
              >
                <option value="all">Semua</option>
                <option value="waiting">Menunggu</option>
                <option value="sent">Terkirim</option>
                <option value="failed">Gagal</option>
              </select>
            </div>
            <div>
              <label className="label">Tampilan Histori</label>
              <div className="flex h-10 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setInvoiceScope('active')
                    setInvoicePage(1)
                  }}
                  className={`flex-1 rounded-md text-xs font-medium transition ${
                    invoiceScope === 'active'
                      ? 'bg-surface text-ink shadow-surface'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Aktif ({activeInvoices.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInvoiceScope('deleted')
                    setInvoicePage(1)
                  }}
                  className={`flex-1 rounded-md text-xs font-medium transition ${
                    invoiceScope === 'deleted'
                      ? 'bg-surface text-ink shadow-surface'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Arsip ({deletedInvoices.length})
                </button>
              </div>
            </div>
          </div>

          <div className="ui-surface overflow-hidden">
            {filteredInvoices.length === 0 ? (
              <EmptyState
                title={
                  invoiceScope === 'deleted'
                    ? 'Belum ada invoice di arsip terhapus'
                    : 'Belum ada invoice mingguan'
                }
                desc={
                  invoiceScope === 'deleted'
                    ? 'Invoice yang dihapus menggunakan soft delete akan muncul di sini agar histori tetap terjaga dan dapat dipulihkan.'
                    : "Klik 'Buat Invoice Mingguan Periode Ini' untuk mengelompokkan semua pekerjaan customer luar pada periode Senin–Sabtu."
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="ui-table min-w-[1120px]">
                  <thead>
                    <tr>
                      <th>Invoice &amp; Periode</th>
                      <th>Customer</th>
                      <th>Ringkasan Pekerjaan</th>
                      <th>Snapshot Harga &amp; Total</th>
                      <th>Status Pembayaran</th>
                      <th>Status WA</th>
                      <th>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginateItems(filteredInvoices, invoicePage, DEFAULT_PAGE_SIZE).pageItems.map((inv) => (
                      <tr key={inv.id} className={inv.deletedAt ? 'opacity-80' : ''}>
                        <td>
                          <p className="font-medium text-ink">{inv.invoiceNumber}</p>
                          <p className="text-xs text-ink-subtle">
                            {fmtPeriodDateId(inv.periodStart)} – {fmtPeriodDateId(inv.periodEnd)}
                          </p>
                          {inv.deletedAt ? (
                            <p className="mt-0.5 text-xs text-rose-700">
                              Dihapus {fmtDateTime(inv.deletedAt)} · {inv.deleteReason || 'Soft delete'}
                            </p>
                          ) : (
                            <p className="font-mono text-[11px] text-ink-subtle">{inv.periodKey}</p>
                          )}
                        </td>
                        <td>
                          <p className="font-medium text-ink">{inv.customerName}</p>
                          <p className="font-mono text-xs text-ink-subtle">
                            {inv.customerPhone || 'No. WA belum diisi'}
                          </p>
                        </td>
                        <td className="text-xs">
                          <p className="font-medium text-ink">
                            {inv.totalJobs} job · {fmtCount(inv.totalQuantity)} lbr ·{' '}
                            {fmtCount(inv.totalPondCount ?? inv.totalOutput)} LC
                          </p>
                          <p className="text-ink-subtle">
                            Dasar tagih: {fmtCount(inv.totalBillingQuantity ?? 0)} lbr · Selesai:{' '}
                            {inv.completedJobs} · Proses: {inv.processingJobs} · Belum:{' '}
                            {inv.pendingJobs}
                          </p>
                        </td>
                        <td className="whitespace-nowrap">
                          {inv.hasValidPrice ? (
                            <>
                              <p className="font-semibold text-emerald-700">
                                {fmtRupiah(inv.totalInvoice)}
                              </p>
                              <p className="text-xs text-ink-subtle">
                                Snapshot: {fmtRupiah(inv.pricePer1000Snapshot)} / 1.000
                              </p>
                            </>
                          ) : (
                            <Badge tone="danger">Butuh Pemeriksaan</Badge>
                          )}
                        </td>
                        <td>
                          <PaymentBadge status={inv.paymentStatus} />
                          {inv.paidAmount ? (
                            <p className="mt-1 text-xs text-ink-subtle">
                              Dibayar: {fmtRupiah(inv.paidAmount)}
                            </p>
                          ) : null}
                        </td>
                        <td>
                          <WhatsappBadge status={inv.whatsappStatus} />
                          {inv.deliveryComponents && (
                            <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                              {(['text', 'pdf', 'link'] as const).map((comp) => {
                                const c = inv.deliveryComponents?.[comp]
                                const st = c?.status ?? 'waiting'
                                return (
                                  <span
                                    key={comp}
                                    className={`rounded px-1.5 py-0.5 font-medium ${
                                      st === 'sent'
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : st === 'failed'
                                          ? 'bg-rose-50 text-rose-700'
                                          : 'bg-slate-100 text-ink-subtle'
                                    }`}
                                  >
                                    {comp === 'text' ? 'Teks' : comp === 'pdf' ? 'PDF' : 'Link'}
                                  </span>
                                )
                              })}
                            </div>
                          )}
                          {inv.whatsappSentAt && (
                            <p className="mt-1 text-xs text-ink-subtle">
                              {fmtDateTime(inv.whatsappSentAt)}
                            </p>
                          )}
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setPreviewTab('document')
                                setDetailInvoice(inv)
                              }}
                              className="btn-secondary h-8 px-2.5 text-[13px]"
                            >
                              <IconEye className="h-3.5 w-3.5" />
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadPdf(inv)}
                              className="btn-secondary h-8 px-2.5 text-[13px]"
                            >
                              <IconDownload className="h-3.5 w-3.5" />
                              PDF
                            </button>
                            {!inv.deletedAt && (
                              <button
                                type="button"
                                onClick={() => handleShareWhatsapp(inv)}
                                className="btn-success h-8 px-2.5 text-[13px]"
                              >
                                <IconShare className="h-3.5 w-3.5" />
                                Share WA
                              </button>
                            )}
                            {isOwner && !inv.deletedAt && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(inv)}
                                  className="btn-outline h-8 px-2.5 text-[13px]"
                                >
                                  <IconEdit className="h-3.5 w-3.5" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setError('')
                                    setPayStatus(inv.paymentStatus)
                                    setPayAmount(inv.paidAmount ? String(inv.paidAmount) : '')
                                    setPayNote(inv.paymentNote ?? '')
                                    setPaymentModal(inv)
                                  }}
                                  className="btn-secondary h-8 px-2.5 text-[13px]"
                                >
                                  Pembayaran
                                </button>
                                {inv.needsReview && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setError('')
                                      setFixPriceVal('')
                                      setFixPriceInvoice(inv)
                                    }}
                                    className="btn-primary h-8 px-2.5 text-[13px]"
                                  >
                                    Lengkapi Harga
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setError('')
                                    setDeleteReason('')
                                    setDeletingInvoice(inv)
                                  }}
                                  className="btn-danger h-8 px-2.5 text-[13px]"
                                  aria-label={`Hapus ${inv.invoiceNumber}`}
                                >
                                  <IconTrash className="h-3.5 w-3.5" />
                                  Hapus
                                </button>
                              </>
                            )}
                            {isOwner && inv.deletedAt && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleRestoreInvoice(inv)}
                                className="btn-primary h-8 px-3 text-[13px]"
                              >
                                <IconRotateCcw className="h-3.5 w-3.5" />
                                Pulihkan
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={invoicePage}
              totalItems={filteredInvoices.length}
              pageSize={DEFAULT_PAGE_SIZE}
              onPageChange={setInvoicePage}
            />
          </div>
        </div>
      )}

      {/* TAB 2: WHATSAPP LOGS */}
      {tab === 'wa_logs' && (
        <div className="ui-surface overflow-hidden">
          {whatsappLogs.length === 0 ? (
            <EmptyState
              title="Belum ada log pengiriman WhatsApp"
              desc="Log akan muncul setiap kali simulasi atau pengiriman Fonnte dijalankan."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="ui-table min-w-[850px]">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Invoice / Customer</th>
                    <th>Komponen</th>
                    <th>No. WA</th>
                    <th>Status</th>
                    <th>Mode</th>
                    <th>Respons API Fonnte</th>
                  </tr>
                </thead>
                <tbody>
                  {paginateItems(whatsappLogs, waLogPage, DEFAULT_PAGE_SIZE).pageItems.map((log) => (
                    <tr key={log.id}>
                      <td className="whitespace-nowrap text-xs">{fmtDateTime(log.createdAt)}</td>
                      <td>
                        <p className="font-medium text-ink">{log.invoiceNumber}</p>
                        <p className="text-xs text-ink-subtle">{log.customerName}</p>
                      </td>
                      <td>
                        <Badge tone="neutral">
                          {log.component === 'pdf'
                            ? 'PDF Invoice'
                            : log.component === 'link'
                              ? 'Link Online'
                              : log.component === 'text'
                                ? 'Teks Tagihan'
                                : 'Pesan WA'}
                        </Badge>
                      </td>
                      <td className="font-mono text-xs">{log.phone}</td>
                      <td>
                        <WhatsappBadge status={log.status} />
                      </td>
                      <td>
                        <Badge tone={log.isSimulation ? 'info' : 'success'}>
                          {log.isSimulation ? 'Simulasi' : 'Live Fonnte'}
                        </Badge>
                      </td>
                      <td className="max-w-md break-all font-mono text-xs text-ink-subtle">
                        {log.apiResponse}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={waLogPage}
            totalItems={whatsappLogs.length}
            pageSize={DEFAULT_PAGE_SIZE}
            onPageChange={setWaLogPage}
          />
        </div>
      )}

      {/* TAB 3: AUDIT LOG BILLING */}
      {tab === 'audit' && (
        <div className="ui-surface overflow-hidden">
          {billingAuditLogs.length === 0 ? (
            <EmptyState
              title="Belum ada audit log billing"
              desc="Setiap pembuatan, edit, hapus/pulihkan invoice, perubahan harga, pembayaran, dan pengiriman WA tercatat di sini."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="ui-table min-w-[850px]">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Aksi</th>
                    <th>Customer / Period Key</th>
                    <th>Oleh</th>
                    <th>Catatan</th>
                  </tr>
                </thead>
                <tbody>
                  {paginateItems(billingAuditLogs, auditPage, DEFAULT_PAGE_SIZE).pageItems.map((a) => (
                    <tr key={a.id}>
                      <td className="whitespace-nowrap text-xs">{fmtDateTime(a.changedAt)}</td>
                      <td>
                        <Badge
                          tone={
                            a.action === 'soft_delete'
                              ? 'danger'
                              : a.action === 'restore'
                                ? 'success'
                                : a.action === 'update'
                                  ? 'brand'
                                  : 'neutral'
                          }
                        >
                          {a.action}
                        </Badge>
                      </td>
                      <td>
                        <p className="font-medium text-ink">{a.customerName}</p>
                        <p className="font-mono text-xs text-ink-subtle">{a.periodKey}</p>
                      </td>
                      <td className="text-xs">
                        <b className="font-medium text-ink">{a.changedByName}</b> ({a.changedByRole})
                      </td>
                      <td className="text-xs text-ink-subtle">{a.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={auditPage}
            totalItems={billingAuditLogs.length}
            pageSize={DEFAULT_PAGE_SIZE}
            onPageChange={setAuditPage}
          />
        </div>
      )}

      {/* TAB 4: SIMULASI PENGUJIAN WAJIB */}
      {tab === 'simulation' && (
        <div className="space-y-4">
          <div className="ui-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionHeader
                title="Simulasi Pengujian Wajib (Bagian E, F, G)"
                description="Menguji 6 skenario tabel per 1.000 lembar (Rp100.000/1.000), normalisasi orientasi ukuran (12×20 = 20×12), pembulatan per item, semua status, dan anti-duplikasi."
              />
              <button
                type="button"
                onClick={() => setSimResult(runMandatoryBillingSimulation())}
                className="btn-primary"
              >
                Jalankan Simulasi Pengujian
              </button>
            </div>

            {simResult && (
              <div className="mt-5 space-y-4">
                <AlertBox tone={simResult.passed ? 'emerald' : 'rose'}>
                  <b>
                    {simResult.passed
                      ? `SELURUH PENGUJIAN WAJIB LULUS (${simResult.checks.length}/${simResult.checks.length} checks)`
                      : 'Ada pengujian yang gagal'}
                  </b>
                </AlertBox>

                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="ui-table text-sm">
                    <thead>
                      <tr>
                        <th>Pemeriksaan</th>
                        <th>Target</th>
                        <th>Hasil Aktual</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {simResult.checks.map((c) => (
                        <tr key={c.label}>
                          <td className="font-medium">{c.label}</td>
                          <td>{c.expected}</td>
                          <td className="font-mono text-xs">{c.actual}</td>
                          <td>
                            <Badge tone={c.ok ? 'success' : 'danger'}>
                              {c.ok ? 'LULUS' : 'GAGAL'}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="grid gap-4 lg:grid-cols-2">
                  {simResult.invoices.map((inv) => (
                    <div key={inv.id} className="rounded-xl border border-line bg-surface-muted p-4">
                      <p className="font-semibold text-ink">
                        {inv.customerName} — {inv.invoiceNumber}
                      </p>
                      <p className="mb-2 text-xs text-ink-subtle">
                        Total Output: {fmtCount(inv.totalOutput)} · Total Tagihan:{' '}
                        <b className="font-medium text-ink">{fmtRupiah(inv.totalInvoice)}</b>
                      </p>
                      <pre className="whitespace-pre-wrap rounded-lg border border-line bg-surface p-3 font-mono text-xs text-ink">
                        {inv.whatsappMessage}
                      </pre>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL PREVIEW & DETAIL INVOICE */}
      <Modal
        open={Boolean(detailInvoice)}
        onClose={() => setDetailInvoice(null)}
        title={`Preview Invoice · ${detailInvoice?.invoiceNumber ?? ''}`}
        subtitle={
          detailInvoice
            ? `${detailInvoice.customerName} · Periode ${fmtPeriodDateId(
                detailInvoice.periodStart,
              )} - ${fmtPeriodDateId(detailInvoice.periodEnd)}`
            : undefined
        }
        size="xl"
      >
        {detailInvoice && (
          <div className="space-y-4">
            {/* Bar aksi atas di Preview */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-muted p-3">
              <div className="inline-flex rounded-lg bg-slate-200/70 p-1">
                <button
                  type="button"
                  onClick={() => setPreviewTab('document')}
                  className={`h-7 rounded-md px-3 text-xs font-medium transition ${
                    previewTab === 'document'
                      ? 'bg-surface text-ink shadow-surface'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Dokumen Invoice
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('whatsapp')}
                  className={`h-7 rounded-md px-3 text-xs font-medium transition ${
                    previewTab === 'whatsapp'
                      ? 'bg-surface text-ink shadow-surface'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Pesan WA &amp; API Fonnte
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(detailInvoice)}
                  className="btn-primary h-8 px-3 text-[13px]"
                >
                  <IconDownload className="h-3.5 w-3.5" />
                  Download PDF
                </button>
                {!detailInvoice.deletedAt && (
                  <button
                    type="button"
                    onClick={() => handleShareWhatsapp(detailInvoice)}
                    className="btn-success h-8 px-3 text-[13px]"
                  >
                    <IconShare className="h-3.5 w-3.5" />
                    Share WhatsApp
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleCopyWhatsappText(detailInvoice)}
                  className="btn-secondary h-8 px-3 text-[13px]"
                >
                  Salin Teks WA
                </button>
                {isOwner && !detailInvoice.deletedAt && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEditModal(detailInvoice)}
                      className="btn-outline h-8 px-3 text-[13px]"
                    >
                      <IconEdit className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError('')
                        setDeleteReason('')
                        setDeletingInvoice(detailInvoice)
                      }}
                      className="btn-danger h-8 px-3 text-[13px]"
                    >
                      <IconTrash className="h-3.5 w-3.5" />
                      Hapus
                    </button>
                  </>
                )}
                {isOwner && detailInvoice.deletedAt && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRestoreInvoice(detailInvoice)}
                    className="btn-primary h-8 px-3 text-[13px]"
                  >
                    <IconRotateCcw className="h-3.5 w-3.5" />
                    Pulihkan Invoice
                  </button>
                )}
              </div>
            </div>

            {detailInvoice.deletedAt && (
              <AlertBox tone="rose">
                Invoice ini telah diarsipkan (soft delete) pada {fmtDateTime(detailInvoice.deletedAt)} oleh{' '}
                <b>{detailInvoice.deletedByName || 'Owner'}</b>. Alasan:{' '}
                {detailInvoice.deleteReason || '—'}
              </AlertBox>
            )}

            {previewTab === 'document' ? (
              <div className="overflow-hidden rounded-xl border border-line bg-surface">
                {/* Strip atas identitas HOMYPACK */}
                <div className="h-1.5 w-full bg-brand-600" />
                <div className="space-y-5 p-6">
                  {/* Kop HOMYPACK & Metadata Invoice */}
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-600 text-base font-semibold text-white">
                        H
                      </div>
                      <div>
                        <p className="text-base font-semibold text-ink">HOMYPACK</p>
                        <p className="text-xs text-ink-subtle">
                          Divisi Jasa Pond &amp; Produksi Packaging
                        </p>
                      </div>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-lg font-semibold tracking-tight text-brand-600">INVOICE</p>
                      <p className="font-mono text-sm font-medium text-ink">
                        {detailInvoice.invoiceNumber}
                      </p>
                      <p className="mt-1 text-xs text-ink-subtle">
                        Tanggal: {fmtDateTime(detailInvoice.createdAt)}
                      </p>
                    </div>
                  </div>

                  {/* Customer & Status */}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <p className="text-xs font-medium text-ink-muted">DITAGIHKAN KEPADA</p>
                      <p className="mt-1 text-sm font-semibold text-ink">
                        {detailInvoice.customerName}
                      </p>
                      {detailInvoice.companyName && (
                        <p className="text-[13px] text-ink-muted">{detailInvoice.companyName}</p>
                      )}
                      <p className="mt-0.5 font-mono text-xs text-ink-subtle">
                        WhatsApp: {detailInvoice.customerPhone || 'Belum diisi'}
                      </p>
                    </div>
                    <div className="space-y-1.5 text-left sm:text-right">
                      <p className="text-xs text-ink-muted">
                        Periode:{' '}
                        <b className="font-medium text-ink">
                          {fmtPeriodDateId(detailInvoice.periodStart)} –{' '}
                          {fmtPeriodDateId(detailInvoice.periodEnd)}
                        </b>
                      </p>
                      <div className="flex flex-wrap gap-2 sm:justify-end">
                        <PaymentBadge status={detailInvoice.paymentStatus} />
                        <WhatsappBadge status={detailInvoice.whatsappStatus} />
                      </div>
                    </div>
                  </div>

                  {/* Rincian Pekerjaan & Harga */}
                  <div className="overflow-x-auto rounded-lg border border-line">
                    <table className="ui-table text-sm">
                      <thead>
                        <tr>
                          <th>Produk</th>
                          <th>Status</th>
                          <th>Atas / Bawah</th>
                          <th className="text-right">Lembar</th>
                          <th className="text-right">Total LC</th>
                          <th className="text-right">Dasar Tagihan</th>
                          <th className="text-right">Harga / 1.000</th>
                          <th className="text-right">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailInvoice.items.map((item, idx) => (
                          <tr key={`${item.productionId}_${idx}`}>
                            <td className="font-medium text-ink">{item.productName}</td>
                            <td>
                              <StatusBadge status={item.status} />
                            </td>
                            <td className="whitespace-nowrap text-xs text-ink-muted">
                              {item.topLength}×{item.topWidth} / {item.bottomLength}×{item.bottomWidth} cm
                            </td>
                            <td className="whitespace-nowrap text-right">
                              {fmtCount(item.sheetQuantity)} lbr
                            </td>
                            <td className="whitespace-nowrap text-right font-medium text-brand-700">
                              {fmtCount(item.totalPondCount)} LC ({item.pondMultiplier}×)
                            </td>
                            <td className="whitespace-nowrap text-right">
                              {fmtCount(item.billingQuantity)} lbr
                            </td>
                            <td className="whitespace-nowrap text-right">
                              {item.pricePer1000Snapshot !== null
                                ? fmtRupiah(item.pricePer1000Snapshot)
                                : 'Belum ada'}
                            </td>
                            <td className="whitespace-nowrap text-right font-semibold text-ink">
                              {item.subtotal !== null
                                ? fmtRupiah(item.subtotal)
                                : 'Butuh Pemeriksaan'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Ringkasan & Total Tagihan */}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="rounded-lg bg-surface-muted p-4 text-[13px] text-ink-muted">
                      <p className="mb-1.5 text-xs font-semibold text-ink">RINGKASAN PRODUKSI</p>
                      <p>Total pekerjaan: <b className="font-medium text-ink">{fmtCount(detailInvoice.totalJobs)}</b></p>
                      <p>Total lembar: <b className="font-medium text-ink">{fmtCount(detailInvoice.totalQuantity)} lbr</b></p>
                      <p>Total LC / hitungan: <b className="font-medium text-ink">{fmtCount(detailInvoice.totalPondCount)}</b></p>
                      <p>Total dasar tagihan: <b className="font-medium text-ink">{fmtCount(detailInvoice.totalBillingQuantity)} lbr</b></p>
                    </div>
                    <div className="flex flex-col justify-center rounded-lg bg-brand-50 p-4 sm:text-right">
                      <p className="text-xs font-medium text-brand-700">TOTAL TAGIHAN</p>
                      <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tabular-nums">
                        {fmtRupiah(detailInvoice.totalInvoice)}
                      </p>
                      {detailInvoice.paidAmount ? (
                        <p className="mt-1 text-xs text-ink-muted">
                          Dibayar: {fmtRupiah(detailInvoice.paidAmount)}
                          {detailInvoice.paymentNote ? ` (${detailInvoice.paymentNote})` : ''}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <PaymentBadge status={detailInvoice.paymentStatus} />
                    <WhatsappBadge status={detailInvoice.whatsappStatus} />
                    <span className="font-mono text-xs text-ink-subtle">
                      periodKey: {detailInvoice.periodKey}
                    </span>
                  </div>
                  {isOwner && !detailInvoice.deletedAt && detailInvoice.hasValidPrice && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSendWa(detailInvoice, true, 'all')}
                        className="btn-secondary h-8 px-3 text-[13px]"
                      >
                        Simulasi 3 Komponen
                      </button>
                      {mode === 'firebase' && billingSettings.enabled && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleSendWa(
                                detailInvoice,
                                false,
                                'all',
                                detailInvoice.whatsappStatus === 'sent',
                              )
                            }
                            className="btn-success h-8 px-3 text-[13px]"
                          >
                            {detailInvoice.whatsappStatus === 'failed'
                              ? 'Kirim Ulang Yang Gagal'
                              : detailInvoice.whatsappStatus === 'sent'
                                ? 'Kirim Ulang 3 Komponen'
                                : 'Kirim Teks + PDF + Link (Fonnte)'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Status 3 Komponen + Tombol Kirim Ulang Per Komponen */}
                {(() => {
                  const liveInv =
                    weeklyInvoices.find((i) => i.id === detailInvoice.id) ?? detailInvoice
                  const comps = liveInv.deliveryComponents
                  const publicLink = liveInv.publicAccessToken
                    ? buildPublicInvoiceUrl(
                        typeof window !== 'undefined'
                          ? window.location.origin
                          : 'https://affiliate-kpi-7fc41.web.app',
                        liveInv.id,
                        liveInv.publicAccessToken,
                      )
                    : ''
                  const compRows: Array<{
                    key: InvoiceDeliveryComponent
                    label: string
                  }> = [
                    { key: 'text', label: '1. Teks Tagihan' },
                    { key: 'pdf', label: '2. File PDF Invoice' },
                    { key: 'link', label: '3. Link Invoice Online' },
                  ]
                  return (
                    <div className="space-y-3 rounded-lg border border-line bg-surface-muted p-3.5">
                      <p className="text-xs font-semibold text-ink">
                        Status Pengiriman 3 Komponen (Urutan: Teks → PDF → Link)
                      </p>
                      <div className="grid gap-2.5 sm:grid-cols-3">
                        {compRows.map(({ key, label }) => {
                          const st = comps?.[key]?.status ?? 'waiting'
                          const err = comps?.[key]?.error
                          return (
                            <div
                              key={key}
                              className="flex flex-col justify-between gap-2 rounded-lg border border-line bg-surface p-3 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-ink">{label}</span>
                                <WhatsappBadge status={st} />
                              </div>
                              {err && <p className="text-[11px] text-rose-600">{err}</p>}
                              {isOwner && !liveInv.deletedAt && liveInv.hasValidPrice && (
                                <button
                                  type="button"
                                  disabled={busy || (mode === 'firebase' && !billingSettings.enabled)}
                                  onClick={() => handleSendWa(liveInv, mode !== 'firebase', key, true)}
                                  className="btn-outline h-7 w-full text-[11px]"
                                >
                                  Kirim Ulang {key.toUpperCase()}
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </div>
                      {publicLink && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface p-2.5 text-xs">
                          <div className="min-w-0 flex-1">
                            <span className="font-medium text-ink">Link Invoice Customer: </span>
                            <a
                              href={publicLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="break-all font-mono text-brand-700 hover:underline"
                            >
                              {publicLink}
                            </a>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard?.writeText(publicLink)
                              setNotice('Link invoice online customer disalin ke clipboard.')
                            }}
                            className="btn-secondary h-7 px-2.5 text-[11px]"
                          >
                            Salin Link
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })()}

                <div>
                  <p className="mb-1.5 text-xs font-medium text-ink-muted">
                    Preview Pesan WhatsApp (otomatis terbarui saat edit invoice)
                  </p>
                  <pre className="whitespace-pre-wrap rounded-lg border border-line bg-surface-muted p-4 font-mono text-xs text-ink">
                    {detailInvoice.whatsappMessage}
                  </pre>
                </div>

                {detailInvoice.lastApiResponse && (
                  <div>
                    <p className="mb-1 text-xs font-medium text-ink-muted">Respons API Terakhir</p>
                    <pre className="whitespace-pre-wrap rounded-lg border border-line bg-surface-muted p-3 font-mono text-xs text-ink">
                      {detailInvoice.lastApiResponse}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* MODAL EDIT INVOICE (Owner / Admin) */}
      <Modal
        open={Boolean(editingInvoice)}
        onClose={() => !busy && setEditingInvoice(null)}
        title={`Edit Invoice · ${editingInvoice?.invoiceNumber ?? ''}`}
        subtitle="Ubah detail pekerjaan, jumlah LC, harga, atau total tagihan. Perubahan tercatat di Firestore & audit log."
        size="xl"
      >
        {editingInvoice && (
          <div className="space-y-4">
            {error && <AlertBox tone="rose">{error}</AlertBox>}

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="label">Nomor Invoice *</label>
                <input
                  className="input font-mono"
                  value={editInvoiceNumber}
                  onChange={(e) => setEditInvoiceNumber(e.target.value)}
                />
              </div>
              <div>
                <label className="label">Nama Customer *</label>
                <input
                  className="input"
                  value={editCustomerName}
                  onChange={(e) => setEditCustomerName(e.target.value)}
                />
              </div>
              <div>
                <label className="label">No. WhatsApp Customer</label>
                <input
                  className="input font-mono"
                  placeholder="0812xxxxxxxx"
                  value={editCustomerPhone}
                  onChange={(e) => setEditCustomerPhone(e.target.value)}
                />
              </div>
              <div>
                <label className="label">Nama Perusahaan</label>
                <input
                  className="input"
                  value={editCompanyName}
                  onChange={(e) => setEditCompanyName(e.target.value)}
                />
              </div>
              <div>
                <label className="label">Periode Mulai</label>
                <input
                  type="date"
                  className="input"
                  value={editPeriodStart}
                  onChange={(e) => setEditPeriodStart(e.target.value)}
                />
              </div>
              <div>
                <label className="label">Periode Selesai</label>
                <input
                  type="date"
                  className="input"
                  value={editPeriodEnd}
                  onChange={(e) => setEditPeriodEnd(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-line bg-surface-muted p-3">
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="label">Tarif Standar / 1.000 (Rp)</label>
                  <input
                    type="number"
                    min="0"
                    step="1000"
                    className="input-sm w-40 tabular-nums"
                    value={editDefaultPrice}
                    onChange={(e) => setEditDefaultPrice(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  onClick={applyDefaultPriceToItems}
                  className="btn-secondary h-9 px-3 text-xs"
                >
                  Terapkan Tarif ke Semua Item
                </button>
              </div>
              <button
                type="button"
                onClick={addManualItem}
                className="btn-outline h-9 px-3 text-xs"
              >
                <IconPlus className="h-3.5 w-3.5" />
                Tambah Pekerjaan
              </button>
            </div>

            <div className="space-y-3">
              {editItems.map((item, idx) => (
                <div
                  key={item._rowId}
                  className="rounded-xl border border-line bg-surface p-3.5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink-muted">
                      Item Pekerjaan #{idx + 1}
                    </span>
                    {editItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeEditItem(item._rowId)}
                        className="text-xs font-medium text-rose-700 hover:underline"
                      >
                        Hapus Baris
                      </button>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-4">
                    <div className="sm:col-span-2">
                      <label className="label">Nama Produk / Pekerjaan *</label>
                      <input
                        className="input-sm w-full"
                        value={item.productName}
                        onChange={(e) =>
                          updateEditItem(item._rowId, { productName: e.target.value })
                        }
                      />
                    </div>
                    <div>
                      <label className="label">Status</label>
                      <select
                        className="input-sm w-full"
                        value={item.status}
                        onChange={(e) =>
                          updateEditItem(item._rowId, {
                            status: e.target.value as ProductionStatus,
                          })
                        }
                      >
                        <option value="completed">Selesai</option>
                        <option value="in_progress">Sedang Dikerjakan</option>
                        <option value="pending">Belum Dikerjakan</option>
                        <option value="cancelled">Dibatalkan</option>
                      </select>
                    </div>
                    <div>
                      <label className="label">Lembar Produksi *</label>
                      <input
                        type="number"
                        min="1"
                        className="input-sm w-full tabular-nums"
                        value={item.sheetQuantity}
                        onChange={(e) =>
                          updateEditItem(
                            item._rowId,
                            { sheetQuantity: Number(e.target.value || 0) },
                            'dims',
                          )
                        }
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                    <div>
                      <label className="label">Atas (P × L)</label>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          step="0.1"
                          className="input-sm w-full px-1.5 text-center"
                          value={item.topLength}
                          onChange={(e) =>
                            updateEditItem(
                              item._rowId,
                              { topLength: Number(e.target.value || 0) },
                              'dims',
                            )
                          }
                        />
                        <input
                          type="number"
                          step="0.1"
                          className="input-sm w-full px-1.5 text-center"
                          value={item.topWidth}
                          onChange={(e) =>
                            updateEditItem(
                              item._rowId,
                              { topWidth: Number(e.target.value || 0) },
                              'dims',
                            )
                          }
                        />
                      </div>
                    </div>
                    <div>
                      <label className="label">Bawah (P × L)</label>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          step="0.1"
                          className="input-sm w-full px-1.5 text-center"
                          value={item.bottomLength}
                          onChange={(e) =>
                            updateEditItem(
                              item._rowId,
                              { bottomLength: Number(e.target.value || 0) },
                              'dims',
                            )
                          }
                        />
                        <input
                          type="number"
                          step="0.1"
                          className="input-sm w-full px-1.5 text-center"
                          value={item.bottomWidth}
                          onChange={(e) =>
                            updateEditItem(
                              item._rowId,
                              { bottomWidth: Number(e.target.value || 0) },
                              'dims',
                            )
                          }
                        />
                      </div>
                    </div>
                    <div>
                      <label className="label">Jumlah LC *</label>
                      <input
                        type="number"
                        min="0"
                        className="input-sm w-full font-medium tabular-nums"
                        value={item.totalPondCount}
                        onChange={(e) =>
                          updateEditItem(
                            item._rowId,
                            { totalPondCount: Number(e.target.value || 0) },
                            'lc',
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="label">Dasar Tagihan</label>
                      <input
                        type="number"
                        min="0"
                        step="1000"
                        className="input-sm w-full tabular-nums"
                        value={item.billingQuantity}
                        onChange={(e) =>
                          updateEditItem(
                            item._rowId,
                            { billingQuantity: Number(e.target.value || 0) },
                            'billing',
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="label">Harga / 1.000 (Rp)</label>
                      <input
                        type="number"
                        min="0"
                        step="1000"
                        className="input-sm w-full tabular-nums"
                        value={item.pricePer1000Snapshot ?? ''}
                        onChange={(e) =>
                          updateEditItem(
                            item._rowId,
                            {
                              pricePer1000Snapshot: e.target.value
                                ? Number(e.target.value)
                                : null,
                            },
                            'billing',
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="label">Subtotal (Rp)</label>
                      <input
                        type="number"
                        min="0"
                        className="input-sm w-full font-semibold tabular-nums"
                        value={item.subtotal ?? ''}
                        onChange={(e) =>
                          updateEditItem(
                            item._rowId,
                            {
                              subtotal: e.target.value !== '' ? Number(e.target.value) : null,
                            },
                            'direct',
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid gap-3 rounded-xl border border-line bg-surface-muted p-4 sm:grid-cols-3">
              <div>
                <label className="label">Override Total Tagihan (Rp, opsional)</label>
                <input
                  type="number"
                  min="0"
                  className="input bg-surface tabular-nums"
                  placeholder="Kosongkan = jumlah otomatis item"
                  value={editManualTotal}
                  onChange={(e) => setEditManualTotal(e.target.value)}
                />
              </div>
              <div>
                <label className="label">Catatan Perubahan (Audit Log)</label>
                <input
                  className="input bg-surface"
                  placeholder="mis. Koreksi jumlah LC / diskon khusus"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                />
              </div>
              <div className="rounded-lg bg-brand-50 px-4 py-2.5">
                <p className="text-xs font-medium text-brand-700">
                  Total LC: {fmtCount(editPreviewTotalLC)} · Total Tagihan Baru
                </p>
                <p className="mt-0.5 text-lg font-semibold text-ink tabular-nums">
                  {fmtRupiah(editPreviewComputedTotal)}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditingInvoice(null)}
                className="btn-secondary"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveEditedInvoice}
                className="btn-primary"
              >
                {busy ? 'Menyimpan…' : 'Simpan Perubahan Invoice'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL KONFIRMASI SOFT DELETE INVOICE */}
      <Modal
        open={Boolean(deletingInvoice)}
        onClose={() => !busy && setDeletingInvoice(null)}
        title="Hapus Invoice (Soft Delete)"
        subtitle={
          deletingInvoice
            ? `${deletingInvoice.invoiceNumber} · ${deletingInvoice.customerName}`
            : undefined
        }
        size="md"
      >
        {deletingInvoice && (
          <div className="space-y-4">
            {error && <AlertBox tone="rose">{error}</AlertBox>}
            <AlertBox tone="amber">
              Invoice <b>{deletingInvoice.invoiceNumber}</b> senilai{' '}
              <b>{fmtRupiah(deletingInvoice.totalInvoice)}</b> akan dipindahkan ke{' '}
              <b>Arsip Terhapus</b> (soft delete). Histori dan audit log tetap tersimpan serta dapat
              dipulihkan kapan saja.
            </AlertBox>
            <div>
              <label className="label" htmlFor="delInvReason">
                Alasan Penghapusan (opsional)
              </label>
              <input
                id="delInvReason"
                className="input"
                placeholder="mis. Duplikat, koreksi periode, atau dibatalkan customer"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeletingInvoice(null)}
                className="btn-secondary"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmSoftDelete}
                className="btn-danger"
              >
                {busy ? 'Menghapus…' : 'Ya, Hapus Invoice'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL PEMBAYARAN */}
      <Modal
        open={Boolean(paymentModal)}
        onClose={() => setPaymentModal(null)}
        title="Status Pembayaran Invoice"
        subtitle={`${paymentModal?.invoiceNumber ?? ''} · ${paymentModal?.customerName ?? ''}`}
      >
        <div className="space-y-3">
          {error && <AlertBox tone="rose">{error}</AlertBox>}
          <div>
            <label className="label">Status Pembayaran</label>
            <select
              className="input"
              value={payStatus}
              onChange={(e) => setPayStatus(e.target.value as PaymentStatus)}
            >
              <option value="unpaid">Belum Dibayar</option>
              <option value="dp">DP</option>
              <option value="paid">Lunas</option>
            </select>
          </div>
          <div>
            <label className="label">Nominal Dibayar (Rp, opsional)</label>
            <input
              type="number"
              min="0"
              className="input"
              placeholder="mis. 250000"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Catatan Pembayaran</label>
            <input
              className="input"
              placeholder="mis. Transfer BCA tgl 27 Des"
              value={payNote}
              onChange={(e) => setPayNote(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPaymentModal(null)} className="btn-secondary">
              Batal
            </button>
            <button type="button" disabled={busy} onClick={handleSavePayment} className="btn-primary">
              {busy ? 'Menyimpan…' : 'Simpan Status Pembayaran'}
            </button>
          </div>
        </div>
      </Modal>

      {/* MODAL LENGKAPI HARGA & BUAT INVOICE ULANG */}
      <Modal
        open={Boolean(fixPriceInvoice)}
        onClose={() => setFixPriceInvoice(null)}
        title="Lengkapi Harga & Buat Invoice Ulang"
        subtitle={
          fixPriceInvoice
            ? `${fixPriceInvoice.customerName} · ${fixPriceInvoice.periodStart} - ${fixPriceInvoice.periodEnd}`
            : undefined
        }
      >
        <div className="space-y-3">
          {error && <AlertBox tone="rose">{error}</AlertBox>}
          <AlertBox tone="amber">
            Menyimpan harga akan memperbarui Master Harga Customer dan langsung menghitung ulang
            invoice periode ini tanpa membuat invoice duplikat.
          </AlertBox>
          <div>
            <label className="label">Harga Jasa Pond per 1.000 Lembar (Rp) *</label>
            <input
              type="number"
              min="1"
              step="1000"
              className="input"
              placeholder="mis. 100000"
              value={fixPriceVal}
              onChange={(e) => setFixPriceVal(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setFixPriceInvoice(null)} className="btn-secondary">
              Batal
            </button>
            <button type="button" disabled={busy} onClick={handleFixPriceAndRegenerate} className="btn-primary">
              {busy ? 'Memproses…' : 'Simpan Harga & Buat Invoice Ulang'}
            </button>
          </div>
        </div>
      </Modal>

      {/* MODAL KONFIRMASI AKTIVASI OWNER */}
      <Modal
        open={Boolean(confirmActivation)}
        onClose={() => setConfirmActivation(null)}
        title="Konfirmasi Aktivasi Billing & WhatsApp"
      >
        {confirmActivation && (
          <div className="space-y-4">
            <AlertBox tone={confirmActivation.nextValue ? 'amber' : 'sky'}>
              {confirmActivation.field === 'enabled' ? (
                confirmActivation.nextValue ? (
                  <span>
                    Anda akan mengubah <b>enabled = true</b>. Pastikan token Fonnte sudah terpasang
                    di Firebase Functions Secret sebelum mengirim WhatsApp sungguhan.
                  </span>
                ) : (
                  <span>
                    Anda akan menonaktifkan sistem billing (<b>enabled = false</b> dan{' '}
                    <b>autoSendEnabled = false</b>).
                  </span>
                )
              ) : confirmActivation.nextValue ? (
                <span>
                  Anda akan mengubah <b>autoSendEnabled = true</b>. Scheduler{' '}
                  <b>
                    {formatBillingScheduleLabel(
                      billingSettings.scheduleDay,
                      billingSettings.scheduleHourWib,
                    )}
                  </b>{' '}
                  akan mengirim invoice WhatsApp sungguhan melalui Fonnte (via Cloudflare Worker)
                  ke customer luar yang memiliki pekerjaan dan harga valid.
                </span>
              ) : (
                <span>
                  Anda akan mematikan pengiriman otomatis (<b>autoSendEnabled = false</b>).
                </span>
              )}
            </AlertBox>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmActivation(null)} className="btn-secondary">
                Batal
              </button>
              <button type="button" disabled={busy} onClick={handleConfirmActivation} className="btn-primary">
                {busy ? 'Menyimpan…' : 'Ya, Konfirmasi'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL SIMULASI PENGINGAT REALTIME */}
      <Modal
        open={simModalOpen}
        onClose={() => {
          setSimModalOpen(false)
          setSimPreviewCust(null)
        }}
        title="Simulasi Pengingat Jadwal (Realtime)"
        subtitle={`Periode ${fmtPeriodDateId(periodStart)} - ${fmtPeriodDateId(periodEnd)}`}
        size="xl"
      >
        <div className="space-y-4">
          {simError && <AlertBox tone="rose">{simError}</AlertBox>}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-slate-50/70 p-3">
            <div className="space-y-1 text-xs text-ink-muted">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={simRealtime?.source === 'worker' ? 'success' : 'neutral'}>
                  {simRealtime?.source === 'worker'
                    ? 'Live Cloudflare Worker'
                    : 'Evaluasi Lokal'}
                </Badge>
                <span>
                  Waktu Server:{' '}
                  <b className="text-ink">{simRealtime?.serverTimeWib ?? 'Memuat…'}</b>
                </span>
                <span>
                  Target Jadwal:{' '}
                  <b className="text-ink">
                    {simRealtime
                      ? formatBillingScheduleLabel(simRealtime.targetDay, simRealtime.targetHhmm)
                      : formatBillingScheduleLabel(
                          billingSettings.scheduleDay,
                          billingSettings.scheduleHourWib,
                        )}
                  </b>
                </span>
              </div>
              {simRealtime && (
                <p className="text-ink-subtle">
                  Status Jendela Cron: <b className="text-ink">{simRealtime.scheduleReason}</b>
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={simBusy}
              onClick={handleRunRealtimeSimulation}
              className="btn-secondary"
            >
              {simBusy ? 'Menyegarkan…' : 'Refresh Simulasi Realtime'}
            </button>
          </div>

          {simRealtime && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg border border-line bg-surface p-3">
                  <p className="text-xs text-ink-subtle">Siap Kirim WA</p>
                  <p className="mt-0.5 text-lg font-semibold text-emerald-700">
                    {simRealtime.readyCount} customer
                  </p>
                </div>
                <div className="rounded-lg border border-line bg-surface p-3">
                  <p className="text-xs text-ink-subtle">Sudah Terkirim</p>
                  <p className="mt-0.5 text-lg font-semibold text-brand-700">
                    {simRealtime.alreadySentCount} customer
                  </p>
                </div>
                <div className="rounded-lg border border-line bg-surface p-3">
                  <p className="text-xs text-ink-subtle">Butuh Pemeriksaan</p>
                  <p className="mt-0.5 text-lg font-semibold text-amber-700">
                    {simRealtime.reviewCount} customer
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="ui-table w-full">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>No. WhatsApp</th>
                      <th className="text-right">Pekerjaan</th>
                      <th className="text-right">Tagihan</th>
                      <th>Status Simulasi</th>
                      <th className="text-right">Pesan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {simRealtime.items.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-xs text-ink-subtle">
                          Belum ada pekerjaan customer luar pada periode ini.
                        </td>
                      </tr>
                    ) : (
                      simRealtime.items.map((item) => (
                        <tr key={item.periodKey}>
                          <td>
                            <div className="font-medium text-ink">{item.customerName}</div>
                            <div className="text-[11px] text-ink-subtle">{item.invoiceNumber}</div>
                          </td>
                          <td className="font-mono text-xs">
                            {item.normalizedPhone || <span className="text-rose-600">Kosong</span>}
                          </td>
                          <td className="text-right text-xs">
                            {item.totalJobs} job · {fmtCount(item.totalBillingQuantity)} lbr
                          </td>
                          <td className="text-right font-medium text-ink">
                            {fmtRupiah(item.totalInvoice)}
                          </td>
                          <td>
                            {item.willSend ? (
                              <Badge tone="success">Siap Dikirim</Badge>
                            ) : (
                              <Badge tone={item.existingStatus === 'sent' ? 'info' : 'warning'}>
                                {item.skipReason ?? 'Dilewati'}
                              </Badge>
                            )}
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setSimPreviewCust({
                                  name: item.customerName,
                                  msg: item.whatsappMessage,
                                })
                              }
                              className="text-xs font-medium text-brand-700 hover:underline"
                            >
                              Lihat Pesan
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {simPreviewCust && (
                <div className="space-y-1.5 rounded-lg border border-line bg-slate-50 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">
                      Preview Pesan WA: {simPreviewCust.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSimPreviewCust(null)}
                      className="text-xs text-ink-subtle hover:underline"
                    >
                      Tutup
                    </button>
                  </div>
                  <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-ink">
                    {simPreviewCust.msg}
                  </pre>
                </div>
              )}
            </>
          )}

          {/* Uji Kirim Realtime ke 1 Nomor WA Test (tidak mengirim ke customer) */}
          <div className="space-y-3 rounded-lg border border-line bg-surface p-3.5">
            <div>
              <p className="text-[13px] font-semibold text-ink">
                Uji Kirim WhatsApp Realtime ke Nomor Test
              </p>
              <p className="text-xs text-ink-subtle">
                Kirim 1 pesan simulasi pengingat langsung melalui Fonnte Worker ke nomor HP Anda
                sendiri untuk memastikan integrasi berjalan realtime.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[220px] flex-1">
                <label className="label">Nomor WhatsApp Test (mis. 08123456789)</label>
                <input
                  type="text"
                  className="input-sm w-full"
                  placeholder="0812xxxxxxxx"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                />
              </div>
              <button
                type="button"
                disabled={simBusy || mode !== 'firebase'}
                onClick={handleSendTestReminder}
                className="btn-primary"
              >
                {simBusy ? 'Mengirim…' : 'Kirim Uji WA Sekarang'}
              </button>
              <button
                type="button"
                disabled={
                  simBusy ||
                  mode !== 'firebase' ||
                  !billingSettings.enabled ||
                  !billingSettings.autoSendEnabled
                }
                onClick={handleRunScheduledBatchNow}
                className="btn-secondary"
              >
                Jalankan Batch Scheduler Sekarang
              </button>
            </div>
            {testSendOut && (
              <AlertBox tone={testSendOut.ok ? 'emerald' : 'rose'}>
                <div className="text-xs">
                  <b>{testSendOut.ok ? 'Berhasil dikirim' : 'Gagal kirim'}</b> ke{' '}
                  <code>{testSendOut.phone}</code> — Respons Fonnte:{' '}
                  <code className="break-all">{testSendOut.response}</code>
                </div>
              </AlertBox>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setSimModalOpen(false)
                setSimPreviewCust(null)
              }}
              className="btn-secondary"
            >
              Tutup
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
