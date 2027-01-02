/**
 * HOMYPACK ERP — KPI PRODUKSI MESIN POND
 * Definisi tipe data inti (Firestore-friendly, plain JSON).
 * Koleksi Firestore:
 *   employees/          → Employee
 *   pond_productions/   → PondProduction
 *   pond_audit_logs/    → AuditLog
 *   kpi_targets/        → KpiTarget
 *   customers/          → Customer  (Master Data Customer HOMYPACK)
 *   customer_price_history/ → CustomerPriceHistory (Riwayat perubahan harga per 1.000)
 *   weekly_invoices/    → WeeklyInvoice
 *   whatsapp_logs/      → WhatsappLog
 *   billing_settings/   → BillingSettings
 *   billing_audit_logs/ → BillingAuditLog
 *   admin_notifications/→ AdminNotification
 */

export type Role = 'owner' | 'operator' | 'viewer'

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner / Admin',
  operator: 'Operator Pond',
  viewer: 'Viewer',
}

export type CustomerType = 'internal' | 'external'

export const CUSTOMER_TYPE_LABEL: Record<CustomerType, string> = {
  internal: 'Internal HOMYPACK',
  external: 'Eksternal / Pelanggan Luar',
}

/** Master Data Karyawan — employees/{employeeId} */
export interface Employee {
  id: string
  name: string
  email: string
  username: string
  /** UID dari Firebase Authentication (kosong di mode demo) */
  authUid?: string
  role: Role
  isActive: boolean
  phone?: string
  /** Numeric Telegram User ID untuk integrasi Bot Input Produksi */
  telegramUserId?: string
  /** Whitelist eksplisit: hanya true yang boleh input produksi lewat Telegram */
  telegramAuthorized?: boolean
  createdAt: string // ISO string (Firestore Timestamp di mode live)
  /** Hanya dipakai MODE DEMO (plaintext lokal). Di mode Firebase password hanya di Firebase Auth. */
  demoPassword?: string
}

export interface Customer {
  id: string
  customerId: string
  name: string
  customerName: string
  type: CustomerType
  company?: string
  companyName?: string
  phone?: string
  address?: string
  notes?: string
  status: 'active' | 'inactive'
  /** Harga jasa pond per 1.000 lembar (Rp). Wajib ditetapkan manual oleh Owner; tidak ada default otomatis. */
  pricePer1000?: number | null
  /** Tanggal mulai berlaku harga (YYYY-MM-DD) */
  effectiveDate?: string | null
  /** @deprecated gunakan pricePer1000 */
  unitPrice?: number | null
  priceUpdatedAt?: string
  priceUpdatedBy?: string
  createdAt?: string
  updatedAt?: string
}

/** Riwayat perubahan harga per customer — customer_price_history/{id} */
export interface CustomerPriceHistory {
  id: string
  customerId: string
  customerName: string
  previousPricePer1000: number | null
  newPricePer1000: number | null
  effectiveDate: string
  changedBy: string
  changedByName: string
  changedAt: string
  note?: string
}

export type ProductionStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled'

export const STATUS_LABEL: Record<ProductionStatus, string> = {
  pending: 'Belum Dikerjakan',
  in_progress: 'Sedang Dikerjakan',
  completed: 'Selesai',
  cancelled: 'Dibatalkan',
}

/** Satu pekerjaan pond — pond_productions/{productionId} */
export interface PondProduction {
  id: string
  employeeId: string
  employeeName: string
  productName: string
  customerId?: string
  customerName: string
  customerType: CustomerType

  // Spesifikasi pekerjaan pond (cm) — atas & bawah boleh berbeda atau sama
  topLength: number
  topWidth: number
  bottomLength: number
  bottomWidth: number
  /** Jumlah naik per lembar: 1, 2, 3, 4, atau custom. Ditentukan/dikoreksi operator. */
  upCount: number

  sheetQuantity: number // jumlah lembar produksi input
  /** Pengali LC / pond: 1 jika ukuran atas = bawah (ternormalisasi), 2 jika berbeda */
  lcMultiplier?: 1 | 2
  /** Total LC = sheetQuantity × lcMultiplier */
  totalLC?: number
  estimatedOutput: number // = sheetQuantity × upCount
  actualOutput: number // hasil aktual (opsional saat mulai, diisi saat selesai)
  rejectQuantity: number

  startTime: string // ISO — otomatis saat pekerjaan dibuat (serverTimestamp di Firebase)
  endTime: string | null // ISO — otomatis saat pekerjaan diselesaikan
  status: ProductionStatus
  notes: string
  cancelReason?: string
  sourceChannel?: 'web' | 'telegram'
  telegramUserId?: string
  telegramIdempotencyKey?: string

  /** Referensi integrasi REST API Layouting HOMYPACK ERP (anti-duplikasi & sinkronisasi) */
  homypackGroupId?: string
  homypackProductId?: string
  homypackVersion?: number
  pondJobRef?: string
  homypackSyncStatus?: 'synced' | 'pending_mark_used' | 'conflict' | 'error'
  homypackSyncError?: string
  homypackCancelStatus?: 'none' | 'pending' | 'approved' | 'rejected'
  homypackCancelReason?: string
  homypackCancelRequestId?: string

  /** Penanda tagihan mingguan agar pekerjaan yang sama tidak masuk invoice lain */
  billedInvoiceId?: string | null
  billedPeriodKey?: string | null
  billedAt?: string | null

  createdBy: string
  updatedBy: string
  createdAt: string
  updatedAt: string
}

/** Audit trail — pond_audit_logs/{logId} */
export interface AuditLog {
  id: string
  productionId: string
  /** Ringkasan objek untuk dropdown / tampilan cepat */
  productionLabel: string
  changedBy: string
  changedByName: string
  changedByRole: Role
  changedAt: string
  action: 'create' | 'update' | 'complete' | 'cancel' | 'delete'
  previousData: Partial<PondProduction> | null
  updatedData: Partial<PondProduction> | null
  note?: string
}

/** Target KPI — kpi_targets/{targetId}. Diatur Owner, bukan asumsi sistem. */
export interface KpiTarget {
  id: string
  /** 'global' atau employeeId tertentu */
  scope: string
  period: 'daily' | 'monthly'
  targetSheets: number // target total lembar
  targetActualOutput: number // target total hasil aktual (pcs)
  targetProductivityPerHour: number // target pcs/jam
  maxRejectRate: number // batas atas reject % yang masih wajar
  updatedBy: string
  updatedByName: string
  updatedAt: string
}

/** Payload form input produksi */
export interface ProductionInput {
  productName: string
  customerId?: string
  customerName: string
  customerType: CustomerType
  topLength: number
  topWidth: number
  bottomLength: number
  bottomWidth: number
  upCount: number
  sheetQuantity: number
  actualOutput: number
  rejectQuantity: number
  notes: string
  status: ProductionStatus
  homypackGroupId?: string
  homypackProductId?: string
  homypackVersion?: number
  pondJobRef?: string
}

/** Hasil agregasi KPI untuk satu periode */
export interface KpiSummary {
  operatorCount: number
  totalJobs: number
  totalSheets: number
  /** Total LC = SUM(sheetQuantity × lcMultiplier) */
  totalLC: number
  totalEstimated: number
  totalActual: number
  totalReject: number
  rejectRate: number // %
  jobs1Up: number
  jobs2Up: number
  jobs3UpPlus: number
  totalWorkHours: number
  productivityPerHour: number // pcs/jam
  avgUp: number
}

/** Baris perbandingan produktivitas per operator */
export interface OperatorKpi {
  employeeId: string
  employeeName: string
  role: Role
  isActive: boolean
  totalJobs: number
  totalSheets: number
  /** Total LC = SUM(sheetQuantity × lcMultiplier) */
  totalLC: number
  totalEstimated: number
  totalActual: number
  totalReject: number
  rejectRate: number
  jobs1Up: number
  jobs2Up: number
  jobs3UpPlus: number
  totalWorkHours: number
  productivityPerHour: number
  avgUp: number
  target?: KpiTarget
  /** % pencapaian terhadap target hasil aktual (periode sama dengan filter) */
  achievementPct: number | null
}

/* ================================================================== */
/* CUSTOMER LUAR & WHATSAPP AUTOMATIC WEEKLY BILLING                  */
/* ================================================================== */

export type PaymentStatus = 'unpaid' | 'dp' | 'paid'

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: 'Belum Dibayar',
  dp: 'DP',
  paid: 'Lunas',
}

export type WhatsappStatus = 'waiting' | 'sent' | 'failed'

export const WHATSAPP_STATUS_LABEL: Record<WhatsappStatus, string> = {
  waiting: 'Menunggu',
  sent: 'Terkirim',
  failed: 'Gagal',
}

export type InvoiceDeliveryComponent = 'text' | 'pdf' | 'link'

export interface DeliveryComponentStatus {
  status: WhatsappStatus
  sentAt?: string | null
  error?: string | null
  apiResponse?: string | null
}

export interface InvoiceDeliveryComponents {
  text: DeliveryComponentStatus
  pdf: DeliveryComponentStatus
  link: DeliveryComponentStatus
}

export interface WeeklyInvoiceItem {
  productionId: string
  productName: string
  startTime: string
  status: ProductionStatus
  statusLabel: string
  topLength: number
  topWidth: number
  bottomLength: number
  bottomWidth: number
  sheetQuantity: number
  upCount: number
  /** totalOutput = sheetQuantity × upCount (untuk ringkasan produksi/KPI) */
  totalOutput: number
  /** Pengali pond: 1 jika ukuran atas = bawah (ternormalisasi), 2 jika berbeda */
  pondMultiplier: 1 | 2
  /** totalPondCount = sheetQuantity × pondMultiplier */
  totalPondCount: number
  /** Dasar tagihan dibulatkan ke atas per 1.000 lembar untuk item ini */
  billingQuantity: number
  /** Snapshot harga jasa customer per 1.000 lembar saat invoice dibuat */
  pricePer1000Snapshot: number | null
  /** subtotal = (billingQuantity / 1000) × pricePer1000Snapshot */
  subtotal: number | null
}

/** Invoice mingguan — weekly_invoices/{periodKey} */
export interface WeeklyInvoice {
  id: string
  /** ID unik pencegahan duplikasi: customerId + '_' + periodStart + '_' + periodEnd */
  periodKey: string
  invoiceNumber: string
  customerId: string
  customerName: string
  companyName?: string
  customerPhone: string
  periodStart: string // YYYY-MM-DD (Senin)
  periodEnd: string // YYYY-MM-DD (Sabtu)
  timezone: 'Asia/Jakarta'

  items: WeeklyInvoiceItem[]
  totalJobs: number
  totalQuantity: number // total lembar produksi
  totalOutput: number // total hasil pond (lembar × up)
  totalPondCount: number // total hitungan pond (SUM quantity × multiplier)
  totalBillingQuantity: number // SUM dasar tagihan per item (masing-masing dibulatkan ke atas per 1.000)
  completedJobs: number
  processingJobs: number
  pendingJobs: number
  cancelledJobs: number

  hasValidPrice: boolean
  needsReview: boolean
  reviewReason?: string | null
  pricePer1000Snapshot: number | null
  totalInvoice: number | null

  paymentStatus: PaymentStatus
  paidAmount?: number
  paymentNote?: string
  paymentUpdatedAt?: string | null

  whatsappStatus: WhatsappStatus
  whatsappMessage: string
  whatsappSentAt?: string | null
  lastApiResponse?: string | null
  /** Token unik kriptografis untuk link invoice online tanpa login */
  publicAccessToken?: string
  /** Status pengiriman terpisah untuk Teks, PDF, dan Link Online */
  deliveryComponents?: InvoiceDeliveryComponents

  /** Soft delete metadata agar histori tetap bisa dipulihkan */
  deletedAt?: string | null
  deletedBy?: string | null
  deletedByName?: string | null
  deleteReason?: string | null

  createdAt: string
  updatedAt: string
  createdBy: string
  updatedBy: string
}

/** Log pengiriman WhatsApp Fonnte — whatsapp_logs/{logId} */
export interface WhatsappLog {
  id: string
  invoiceId: string
  periodKey: string
  invoiceNumber: string
  customerId: string
  customerName: string
  phone: string
  message: string
  provider: 'fonnte'
  status: WhatsappStatus
  apiResponse: string
  component?: InvoiceDeliveryComponent | 'all' | 'test'
  isSimulation: boolean
  triggeredBy: string
  createdAt: string
}

export type BillingScheduleDay =
  | 'daily'
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday'

/** Pengaturan & aktivasi billing otomatis — billing_settings/global */
export interface BillingSettings {
  id: string
  enabled: boolean
  autoSendEnabled: boolean
  provider: 'fonnte'
  scheduleDay: BillingScheduleDay
  scheduleHourWib: string
  timezone: 'Asia/Jakarta'
  lastScheduledRunKey?: string
  updatedBy?: string
  updatedByName?: string
  updatedAt?: string
}

export interface ScheduleSimulationItem {
  customerId: string
  customerName: string
  phone: string
  normalizedPhone: string
  invoiceNumber: string
  periodKey: string
  totalJobs: number
  totalQuantity: number
  totalPondCount: number
  totalBillingQuantity: number
  totalInvoice: number | null
  hasValidPrice: boolean
  needsReview: boolean
  existingStatus: 'none' | 'waiting' | 'sent' | 'failed' | 'deleted'
  willSend: boolean
  skipReason: string | null
  whatsappMessage: string
}

export interface ScheduleSimulationResult {
  source: 'worker' | 'local'
  checkedAtIso: string
  serverTimeWib: string
  weekday: string
  enabled: boolean
  autoSendEnabled: boolean
  targetDay: BillingScheduleDay
  targetHhmm: string
  scheduleDue: boolean
  scheduleReason: string
  periodStart: string
  periodEnd: string
  readyCount: number
  alreadySentCount: number
  reviewCount: number
  items: ScheduleSimulationItem[]
}

export type BillingAuditAction =
  | 'create'
  | 'regenerate'
  | 'update'
  | 'soft_delete'
  | 'restore'
  | 'payment_update'
  | 'whatsapp_send'
  | 'whatsapp_retry'
  | 'settings_update'
  | 'customer_price_update'

/** Audit log billing & invoice — billing_audit_logs/{logId} */
export interface BillingAuditLog {
  id: string
  invoiceId: string
  periodKey: string
  customerId: string
  customerName: string
  action: BillingAuditAction
  changedBy: string
  changedByName: string
  changedByRole: Role | 'system'
  changedAt: string
  previousData: Record<string, unknown> | null
  updatedData: Record<string, unknown> | null
  note?: string
}

/** Notifikasi Admin/Owner untuk item butuh pemeriksaan — admin_notifications/{id} */
export interface AdminNotification {
  id: string
  type: 'missing_price' | 'whatsapp_failed' | 'billing_info' | 'homypack_cancel_request'
  customerId: string
  customerName: string
  periodKey: string
  title: string
  message: string
  resolved: boolean
  createdAt: string
  resolvedAt?: string | null
}

/** Permintaan pembatalan dari HOMYPACK Layouting yang menunggu konfirmasi ERP Pond */
export interface HomypackCancelRequest {
  id: string
  groupId: string
  version: number
  pondJobRef?: string
  productionIds: string[]
  reason: string
  requestedBy: string
  requestedAt: string
  status: 'pending' | 'approved' | 'rejected'
  decidedBy?: string | null
  decidedByName?: string | null
  decidedAt?: string | null
  decisionNote?: string | null
  homypackNotified?: boolean
  homypackNotifyError?: string | null
}
