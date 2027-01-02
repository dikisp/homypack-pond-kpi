/**
 * APP CONTEXT — Auth + Data Store untuk modul KPI Pond.
 *
 * Satu sumber kebenaran untuk:
 *  - Sesi login (Firebase Auth persisten / localStorage di mode demo)
 *  - Master Data Karyawan, Customer, Produksi Pond, Target KPI, Audit Log
 *  - Semua mutasi yang WAJIB menulis audit log (siapa, kapan, sebelum→sesudah)
 *
 * Mode ditentukan oleh src/firebase/config.ts:
 *  - 'firebase' → Firestore onSnapshot (real-time) + serverTimestamp
 *  - 'demo'     → localStorage, agar modul tetap bisa diuji tanpa backend
 *
 * Integrasi HOMYPACK ERP: bila ERP sudah punya login terpusat & Master
 * Data Karyawan, ganti fungsi login()/subscribe dengan pemanggilan ERP
 * yang ada — halaman & engine KPI tidak perlu berubah.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { initializeApp, getApp, type FirebaseApp } from 'firebase/app'

import { auth, db, functions, firebaseConfig, isFirebaseConfigured, DATA_MODE } from '../firebase/config'
import type {
  AdminNotification,
  AuditLog,
  BillingAuditLog,
  BillingSettings,
  Customer,
  CustomerPriceHistory,
  Employee,
  HomypackCancelRequest,
  InvoiceDeliveryComponent,
  KpiTarget,
  PaymentStatus,
  PondProduction,
  ProductionInput,
  ProductionStatus,
  Role,
  ScheduleSimulationResult,
  WeeklyInvoice,
  WhatsappLog,
} from './types'
import { calcEstimated } from './kpi'
import { calculateTotalLC } from './pondPricing'
import {
  HOMYPACK_GROUP_PRODUCT_SENTINEL,
  HomypackApiError,
  buildPondJobRef,
  confirmLayoutingCancellation,
  extractGroupCancelRequest,
  findDuplicateHomypackJob,
  getLayoutingGroups,
  markLayoutingUsed,
  reportLayoutingApiError,
  setLayoutingTokenProvider,
} from './homypackLayouting'
import {
  DEFAULT_BILLING_SETTINGS,
  buildPublicInvoiceUrl,
  createInitialDeliveryComponents,
  generatePublicInvoiceToken,
  generateWeeklyInvoices,
  isValidCustomerPrice,
  normalizeBillingScheduleDay,
  normalizeBillingScheduleHourWib,
  normalizePhoneForFonnte,
  rebuildEditedInvoice,
  todayWibYmd,
  type EditableInvoicePatch,
} from './billing'
import { buildSeed } from './seed'

/* ------------------------------------------------------------------ */

const LS_DATA = 'homypack_pond_v2'
const LS_SESSION = 'homypack_session_v2'

const uid = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const nowIso = () => new Date().toISOString()

function tsToIso(v: unknown): string {
  if (!v) return nowIso()
  if (typeof v === 'string') return v
  const d = v as { toDate?: () => Date }
  if (typeof d.toDate === 'function') return d.toDate().toISOString()
  return nowIso()
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

/** Menghapus properti `undefined` secara rekursif agar Firestore setDoc/updateDoc tidak menolak payload. */
function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = stripUndefinedDeep(v)
    }
    return out as T
  }
  return value
}

interface AppState {
  user: Employee | null
  employees: Employee[]
  customers: Customer[]
  customerPriceHistory: CustomerPriceHistory[]
  productions: PondProduction[]
  targets: KpiTarget[]
  auditLogs: AuditLog[]
  weeklyInvoices: WeeklyInvoice[]
  whatsappLogs: WhatsappLog[]
  billingSettings: BillingSettings
  billingAuditLogs: BillingAuditLog[]
  adminNotifications: AdminNotification[]
  homypackCancelRequests: HomypackCancelRequest[]
  loading: boolean
  mode: 'firebase' | 'demo'

  login: (identifier: string, password: string) => Promise<Employee>
  loginWithGoogle: (demoProfile?: { name?: string; email?: string }) => Promise<Employee>
  registerWithEmail: (payload: {
    name: string
    email: string
    username: string
    phone?: string
    password: string
  }) => Promise<Employee>
  logout: () => Promise<void>
  loginAsDemo: (employeeId: string) => void

  createProduction: (input: ProductionInput) => Promise<PondProduction>
  syncHomypackMarkUsed: (productionId: string) => Promise<PondProduction>
  reportHomypackError: (groupId: string, errorMessage: string, productionId?: string) => Promise<void>
  syncHomypackCancelRequestsFromGroups: () => Promise<{ checked: number; added: number; summary: string }>
  registerManualHomypackCancelRequest: (payload: {
    groupId: string
    version?: number
    reason?: string
    requestedBy?: string
  }) => Promise<HomypackCancelRequest>
  approveHomypackCancelRequest: (requestId: string, note?: string) => Promise<{
    cancelledJobs: number
    homypackNotified: boolean
    homypackNotifyError?: string
  }>
  rejectHomypackCancelRequest: (requestId: string, reason: string) => Promise<{
    homypackNotified: boolean
    homypackNotifyError?: string
  }>
  updateProduction: (
    id: string,
    input: Partial<ProductionInput> & { status?: ProductionStatus; actualOutput?: number },
  ) => Promise<void>
  completeProduction: (
    id: string,
    payload: { actualOutput: number; rejectQuantity: number; notes?: string },
  ) => Promise<void>
  cancelProduction: (id: string, reason: string) => Promise<void>
  deleteProduction: (id: string) => Promise<void>

  createEmployee: (payload: {
    name: string
    email: string
    username: string
    role: Role
    phone?: string
    password?: string
    telegramUserId?: string
    telegramAuthorized?: boolean
  }) => Promise<Employee>
  updateEmployee: (id: string, payload: Partial<Employee>) => Promise<void>
  setEmployeeActive: (id: string, active: boolean) => Promise<void>
  resetEmployeePassword: (employee: Employee, newPassword?: string) => Promise<string>
  requestPasswordReset: (email: string) => Promise<string>

  addCustomer: (name: string, type: Customer['type']) => Promise<Customer>
  createCustomer: (payload: {
    customerName: string
    type?: Customer['type']
    companyName?: string
    phone?: string
    address?: string
    notes?: string
    status?: 'active' | 'inactive'
    pricePer1000?: number | null
    effectiveDate?: string | null
  }) => Promise<Customer>
  updateCustomer: (id: string, payload: Partial<Customer>) => Promise<void>
  deleteCustomer: (id: string) => Promise<void>
  updateCustomerPrice: (
    id: string,
    pricePer1000: number | null,
    effectiveDate?: string | null,
    note?: string,
  ) => Promise<void>

  updateBillingSettings: (patch: Partial<BillingSettings>) => Promise<void>
  generateWeeklyBilling: (
    periodStart: string,
    periodEnd: string,
    opts?: { regenerateNeedsReview?: boolean; onlyCustomerId?: string },
  ) => Promise<{ createdOrUpdated: number; skippedDuplicates: number; needsReviewCount: number }>
  updateInvoicePaymentStatus: (
    invoiceId: string,
    payload: { paymentStatus: PaymentStatus; paidAmount?: number; paymentNote?: string },
  ) => Promise<void>
  updateWeeklyInvoice: (
    invoiceId: string,
    patch: EditableInvoicePatch,
    note?: string,
  ) => Promise<WeeklyInvoice>
  softDeleteWeeklyInvoice: (invoiceId: string, reason?: string) => Promise<void>
  restoreWeeklyInvoice: (invoiceId: string) => Promise<void>
  sendInvoiceWhatsapp: (
    invoiceId: string,
    opts?: {
      dryRun?: boolean
      isRetry?: boolean
      component?: InvoiceDeliveryComponent | 'all'
      forceResendAll?: boolean
    },
  ) => Promise<{
    ok: boolean
    status: WhatsappLog['status']
    response: string
    deliveryComponents?: WeeklyInvoice['deliveryComponents']
    publicUrl?: string
  }>
  simulateBillingReminder: (
    periodStart: string,
    periodEnd: string,
  ) => Promise<ScheduleSimulationResult>
  sendTestReminderWhatsapp: (
    testPhone: string,
    periodStart: string,
    periodEnd: string,
  ) => Promise<{
    ok: boolean
    status: WhatsappLog['status']
    phone: string
    response: string
    messagePreview: string
  }>
  runScheduledBillingNow: (
    periodStart: string,
    periodEnd: string,
  ) => Promise<{
    skipped: boolean
    reason?: string
    createdOrUpdated?: number
    skippedDuplicates?: number
    sentResults?: Array<{ invoiceId: string; status: string; ok: boolean }>
  }>
  resolveAdminNotification: (notificationId: string) => Promise<void>

  saveTarget: (target: Omit<KpiTarget, 'id' | 'updatedBy' | 'updatedByName' | 'updatedAt'> & { id?: string }) => Promise<void>

  resetDemo: () => void
}

const Ctx = createContext<AppState | null>(null)

export function useApp(): AppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp harus dipakai di dalam <AppProvider>')
  return v
}

/* ------------------------------------------------------------------ */

function loadDemo() {
  const seed = buildSeed()
  try {
    const raw = localStorage.getItem(LS_DATA)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ReturnType<typeof buildSeed>>
      return {
        ...seed,
        ...parsed,
        customerPriceHistory: parsed.customerPriceHistory ?? seed.customerPriceHistory,
        weeklyInvoices: parsed.weeklyInvoices ?? [],
        whatsappLogs: parsed.whatsappLogs ?? [],
        billingSettings: parsed.billingSettings ?? { ...DEFAULT_BILLING_SETTINGS },
        billingAuditLogs: parsed.billingAuditLogs ?? [],
        adminNotifications: parsed.adminNotifications ?? [],
        homypackCancelRequests: parsed.homypackCancelRequests ?? [],
      }
    }
  } catch {
    /* abaikan */
  }
  try {
    localStorage.setItem(LS_DATA, JSON.stringify(seed))
  } catch {
    /* abaikan */
  }
  return seed
}

/* ------------------------------------------------------------------ */

export function AppProvider({ children }: { children: ReactNode }) {
  const isLive = isFirebaseConfigured && DATA_MODE === 'firebase'

  const [loading, setLoading] = useState(true)
  const [user, setUser] = useState<Employee | null>(null)
  const [employees, setEmployees] = useState<Employee[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [customerPriceHistory, setCustomerPriceHistory] = useState<CustomerPriceHistory[]>([])
  const [productions, setProductions] = useState<PondProduction[]>([])
  const [targets, setTargets] = useState<KpiTarget[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([])
  const [weeklyInvoices, setWeeklyInvoices] = useState<WeeklyInvoice[]>([])
  const [whatsappLogs, setWhatsappLogs] = useState<WhatsappLog[]>([])
  const [billingSettings, setBillingSettings] = useState<BillingSettings>({ ...DEFAULT_BILLING_SETTINGS })
  const [billingAuditLogs, setBillingAuditLogs] = useState<BillingAuditLog[]>([])
  const [adminNotifications, setAdminNotifications] = useState<AdminNotification[]>([])
  const [homypackCancelRequests, setHomypackCancelRequests] = useState<HomypackCancelRequest[]>([])

  const demoRef = useRef<ReturnType<typeof buildSeed> | null>(null)
  const userRef = useRef<Employee | null>(null)
  userRef.current = user
  const authBusyRef = useRef(false)
  const subscribeRef = useRef<((authUid: string, role: Role) => void) | null>(null)

  /* ---------- persist mode demo ---------- */
  const persistDemo = useCallback(
    (next: Partial<ReturnType<typeof buildSeed>>) => {
      if (isLive || !demoRef.current) return
      demoRef.current = { ...demoRef.current, ...next }
      try {
        localStorage.setItem(LS_DATA, JSON.stringify(demoRef.current))
      } catch {
        /* abaikan */
      }
    },
    [isLive],
  )

  /* ---------- inisialisasi: demo / firebase subscribe ---------- */
  useEffect(() => {
    setLayoutingTokenProvider(() =>
      auth?.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null),
    )
    return () => setLayoutingTokenProvider(null)
  }, [])

  useEffect(() => {
    if (!isLive) {
      const seed = loadDemo()
      demoRef.current = seed
      setEmployees(seed.employees)
      setCustomers(seed.customers)
      setCustomerPriceHistory(seed.customerPriceHistory)
      setProductions(seed.productions)
      setTargets(seed.targets)
      setAuditLogs(seed.auditLogs)
      setWeeklyInvoices(seed.weeklyInvoices)
      setWhatsappLogs(seed.whatsappLogs)
      setBillingSettings(seed.billingSettings)
      setBillingAuditLogs(seed.billingAuditLogs)
      setAdminNotifications(seed.adminNotifications)
      setHomypackCancelRequests(seed.homypackCancelRequests ?? [])
      // Pulihkan sesi (session tetap aktif setelah refresh)
      try {
        const sid = localStorage.getItem(LS_SESSION)
        const emp = seed.employees.find((e) => e.id === sid && e.isActive)
        if (emp) setUser(emp)
      } catch {
        /* abaikan */
      }
      setLoading(false)
      return
    }

    if (!auth || !db) {
      setLoading(false)
      return
    }

    let collectionUnsubs: Array<() => void> = []
    const clearCollectionUnsubs = () => {
      collectionUnsubs.forEach((u) => u())
      collectionUnsubs = []
    }

    const resetLiveState = () => {
      setEmployees([])
      setCustomers([])
      setCustomerPriceHistory([])
      setProductions([])
      setTargets([])
      setAuditLogs([])
      setWeeklyInvoices([])
      setWhatsappLogs([])
      setBillingSettings({ ...DEFAULT_BILLING_SETTINGS })
      setBillingAuditLogs([])
      setAdminNotifications([])
      setHomypackCancelRequests([])
    }

    const mapEmployeeDoc = (d: { id: string; data: () => Record<string, unknown> }): Employee => {
      const v = d.data()
      return {
        id: d.id,
        name: String(v.name ?? ''),
        email: String(v.email ?? ''),
        username: String(v.username ?? ''),
        authUid: String(v.authUid ?? d.id),
        role: (v.role as Role) ?? 'operator',
        isActive: v.isActive !== false,
        phone: (v.phone as string) ?? '',
        telegramUserId: v.telegramUserId ? String(v.telegramUserId) : '',
        telegramAuthorized: v.telegramAuthorized === true,
        createdAt: tsToIso(v.createdAt),
      }
    }

    const subscribeRoleAware = (authUid: string, role: Role) => {
      clearCollectionUnsubs()
      const onErr = (name: string) => (err: unknown) => {
        console.warn(`[Firestore:${name}]`, err)
      }

      collectionUnsubs.push(
        onSnapshot(
          collection(db!, 'employees'),
          (snap) => {
            const list = snap.docs.map((d) => mapEmployeeDoc({ id: d.id, data: () => d.data() as Record<string, unknown> }))
            setEmployees(list)
            const me = list.find((e) => e.authUid === authUid || e.id === authUid)
            if (me) {
              if (me.isActive) setUser(me)
              else {
                setUser(null)
                void signOut(auth!)
              }
            }
          },
          onErr('employees'),
        ),
      )

      collectionUnsubs.push(
        onSnapshot(
          collection(db!, 'customers'),
          (snap) =>
            setCustomers(
              snap.docs.map((d) => {
                const v = d.data() as Record<string, unknown>
                const cName = String(v.customerName ?? v.name ?? '')
                const cCompany = String(v.companyName ?? v.company ?? '')
                const rawPrice = v.pricePer1000
                const pricePer1000 =
                  typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice > 0
                    ? rawPrice
                    : null
                return {
                  id: d.id,
                  customerId: String(v.customerId ?? d.id),
                  name: cName,
                  customerName: cName,
                  type: (v.type as Customer['type']) ?? 'external',
                  company: cCompany,
                  companyName: cCompany,
                  phone: (v.phone as string) ?? '',
                  address: (v.address as string) ?? '',
                  notes: (v.notes as string) ?? '',
                  status: (v.status as Customer['status']) === 'inactive' ? 'inactive' : 'active',
                  pricePer1000,
                  effectiveDate: v.effectiveDate ? String(v.effectiveDate) : null,
                  priceUpdatedAt: v.priceUpdatedAt ? tsToIso(v.priceUpdatedAt) : undefined,
                  priceUpdatedBy: (v.priceUpdatedBy as string) ?? undefined,
                  createdAt: v.createdAt ? tsToIso(v.createdAt) : undefined,
                  updatedAt: v.updatedAt ? tsToIso(v.updatedAt) : undefined,
                }
              }),
            ),
          onErr('customers'),
        ),
      )

      const prodSource =
        role === 'operator'
          ? query(collection(db!, 'pond_productions'), where('employeeId', '==', authUid))
          : collection(db!, 'pond_productions')
      collectionUnsubs.push(
        onSnapshot(
          prodSource,
          (snap) =>
            setProductions(
              snap.docs.map((d) => {
                const v = d.data() as Record<string, unknown>
                return {
                  ...(v as unknown as PondProduction),
                  id: d.id,
                  startTime: tsToIso(v.startTime),
                  endTime: v.endTime ? tsToIso(v.endTime) : null,
                  createdAt: tsToIso(v.createdAt),
                  updatedAt: tsToIso(v.updatedAt),
                }
              }),
            ),
          onErr('pond_productions'),
        ),
      )

      const targetSource =
        role === 'operator'
          ? query(collection(db!, 'kpi_targets'), where('scope', 'in', ['global', authUid]))
          : collection(db!, 'kpi_targets')
      collectionUnsubs.push(
        onSnapshot(
          targetSource,
          (snap) =>
            setTargets(
              snap.docs.map((d) => {
                const v = d.data() as Record<string, unknown>
                return {
                  id: d.id,
                  scope: String(v.scope ?? 'global'),
                  period: (v.period as KpiTarget['period']) ?? 'daily',
                  targetSheets: Number(v.targetSheets ?? 0),
                  targetActualOutput: Number(v.targetActualOutput ?? 0),
                  targetProductivityPerHour: Number(v.targetProductivityPerHour ?? 0),
                  maxRejectRate: Number(v.maxRejectRate ?? 0),
                  updatedBy: String(v.updatedBy ?? ''),
                  updatedByName: String(v.updatedByName ?? ''),
                  updatedAt: tsToIso(v.updatedAt),
                }
              }),
            ),
          onErr('kpi_targets'),
        ),
      )

      const auditSource =
        role === 'operator'
          ? query(collection(db!, 'pond_audit_logs'), where('changedBy', '==', authUid))
          : collection(db!, 'pond_audit_logs')
      collectionUnsubs.push(
        onSnapshot(
          auditSource,
          (snap) =>
            setAuditLogs(
              snap.docs
                .map((d) => {
                  const v = d.data() as Record<string, unknown>
                  return {
                    id: d.id,
                    productionId: String(v.productionId ?? ''),
                    productionLabel: String(v.productionLabel ?? ''),
                    changedBy: String(v.changedBy ?? ''),
                    changedByName: String(v.changedByName ?? ''),
                    changedByRole: (v.changedByRole as Role) ?? 'operator',
                    changedAt: tsToIso(v.changedAt),
                    action: (v.action as AuditLog['action']) ?? 'update',
                    previousData: (v.previousData as Partial<PondProduction>) ?? null,
                    updatedData: (v.updatedData as Partial<PondProduction>) ?? null,
                    note: (v.note as string) ?? '',
                  }
                })
                .sort((a, b) => b.changedAt.localeCompare(a.changedAt)),
            ),
          onErr('pond_audit_logs'),
        ),
      )

      if (role === 'owner' || role === 'viewer') {
        collectionUnsubs.push(
          onSnapshot(
            collection(db!, 'customer_price_history'),
            (snap) =>
              setCustomerPriceHistory(
                snap.docs
                  .map((d) => {
                    const v = d.data() as Record<string, unknown>
                    return {
                      id: d.id,
                      customerId: String(v.customerId ?? ''),
                      customerName: String(v.customerName ?? ''),
                      previousPricePer1000:
                        typeof v.previousPricePer1000 === 'number' ? v.previousPricePer1000 : null,
                      newPricePer1000:
                        typeof v.newPricePer1000 === 'number' ? v.newPricePer1000 : null,
                      effectiveDate: String(v.effectiveDate ?? ''),
                      changedBy: String(v.changedBy ?? ''),
                      changedByName: String(v.changedByName ?? ''),
                      changedAt: tsToIso(v.changedAt),
                      note: v.note ? String(v.note) : '',
                    } satisfies CustomerPriceHistory
                  })
                  .sort((a, b) => b.changedAt.localeCompare(a.changedAt)),
              ),
            onErr('customer_price_history'),
          ),
        )

        collectionUnsubs.push(
          onSnapshot(
            collection(db!, 'weekly_invoices'),
            (snap) =>
              setWeeklyInvoices(
                snap.docs
                  .map((d) => {
                    const v = d.data() as Record<string, unknown>
                    return {
                      ...(v as unknown as WeeklyInvoice),
                      id: d.id,
                      deliveryComponents: createInitialDeliveryComponents(
                        v.deliveryComponents as WeeklyInvoice['deliveryComponents'],
                      ),
                      publicAccessToken:
                        typeof v.publicAccessToken === 'string' ? v.publicAccessToken : undefined,
                      createdAt: tsToIso(v.createdAt),
                      updatedAt: tsToIso(v.updatedAt),
                      paymentUpdatedAt: v.paymentUpdatedAt ? tsToIso(v.paymentUpdatedAt) : null,
                      whatsappSentAt: v.whatsappSentAt ? tsToIso(v.whatsappSentAt) : null,
                      deletedAt: v.deletedAt ? tsToIso(v.deletedAt) : null,
                    }
                  })
                  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
              ),
            onErr('weekly_invoices'),
          ),
        )

        collectionUnsubs.push(
          onSnapshot(
            collection(db!, 'whatsapp_logs'),
            (snap) =>
              setWhatsappLogs(
                snap.docs
                  .map((d) => {
                    const v = d.data() as Record<string, unknown>
                    return {
                      ...(v as unknown as WhatsappLog),
                      id: d.id,
                      createdAt: tsToIso(v.createdAt),
                    }
                  })
                  .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
              ),
            onErr('whatsapp_logs'),
          ),
        )

        collectionUnsubs.push(
          onSnapshot(
            doc(db!, 'billing_settings', 'global'),
            (snap) => {
              if (!snap.exists()) {
                setBillingSettings({ ...DEFAULT_BILLING_SETTINGS })
                return
              }
              const v = snap.data() as Record<string, unknown>
              setBillingSettings({
                id: snap.id,
                enabled: v.enabled === true,
                autoSendEnabled: v.autoSendEnabled === true,
                provider: 'fonnte',
                scheduleDay: normalizeBillingScheduleDay(v.scheduleDay),
                scheduleHourWib: normalizeBillingScheduleHourWib(v.scheduleHourWib),
                timezone: 'Asia/Jakarta',
                lastScheduledRunKey:
                  typeof v.lastScheduledRunKey === 'string' ? v.lastScheduledRunKey : undefined,
                updatedBy: (v.updatedBy as string) ?? undefined,
                updatedByName: (v.updatedByName as string) ?? undefined,
                updatedAt: v.updatedAt ? tsToIso(v.updatedAt) : undefined,
              })
            },
            onErr('billing_settings'),
          ),
        )

        collectionUnsubs.push(
          onSnapshot(
            collection(db!, 'billing_audit_logs'),
            (snap) =>
              setBillingAuditLogs(
                snap.docs
                  .map((d) => {
                    const v = d.data() as Record<string, unknown>
                    return {
                      ...(v as unknown as BillingAuditLog),
                      id: d.id,
                      changedAt: tsToIso(v.changedAt),
                    }
                  })
                  .sort((a, b) => b.changedAt.localeCompare(a.changedAt)),
              ),
            onErr('billing_audit_logs'),
          ),
        )

        collectionUnsubs.push(
          onSnapshot(
            collection(db!, 'admin_notifications'),
            (snap) =>
              setAdminNotifications(
                snap.docs
                  .map((d) => {
                    const v = d.data() as Record<string, unknown>
                    return {
                      ...(v as unknown as AdminNotification),
                      id: d.id,
                      createdAt: tsToIso(v.createdAt),
                      resolvedAt: v.resolvedAt ? tsToIso(v.resolvedAt) : null,
                    }
                  })
                  .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
              ),
            onErr('admin_notifications'),
          ),
        )
      }

      collectionUnsubs.push(
        onSnapshot(
          collection(db!, 'homypack_cancel_requests'),
          (snap) =>
            setHomypackCancelRequests(
              snap.docs
                .map((d) => {
                  const v = d.data() as Record<string, unknown>
                  return {
                    id: d.id,
                    groupId: String(v.groupId ?? ''),
                    version: Number(v.version ?? 1),
                    pondJobRef: v.pondJobRef ? String(v.pondJobRef) : undefined,
                    productionIds: Array.isArray(v.productionIds) ? v.productionIds.map(String) : [],
                    reason: String(v.reason ?? ''),
                    requestedBy: String(v.requestedBy ?? 'HOMYPACK Layouting'),
                    requestedAt: tsToIso(v.requestedAt),
                    status: (v.status as HomypackCancelRequest['status']) ?? 'pending',
                    decidedBy: v.decidedBy ? String(v.decidedBy) : null,
                    decidedByName: v.decidedByName ? String(v.decidedByName) : null,
                    decidedAt: v.decidedAt ? tsToIso(v.decidedAt) : null,
                    decisionNote: v.decisionNote ? String(v.decisionNote) : null,
                    homypackNotified: Boolean(v.homypackNotified),
                    homypackNotifyError: v.homypackNotifyError ? String(v.homypackNotifyError) : null,
                  }
                })
                .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)),
            ),
          onErr('homypack_cancel_requests'),
        ),
      )
    }

    subscribeRef.current = subscribeRoleAware
    let cancelled = false
    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (cancelled) return
      if (authBusyRef.current) return
      if (!fbUser) {
        clearCollectionUnsubs()
        resetLiveState()
        setUser(null)
        setLoading(false)
        return
      }
      try {
        let empRec: Employee | null = null
        const directSnap = await getDoc(doc(db!, 'employees', fbUser.uid))
        if (directSnap.exists()) {
          empRec = mapEmployeeDoc({
            id: directSnap.id,
            data: () => directSnap.data() as Record<string, unknown>,
          })
        } else {
          const q = query(collection(db!, 'employees'), where('authUid', '==', fbUser.uid))
          const snap = await getDocs(q)
          if (!snap.empty) {
            const d = snap.docs[0]
            empRec = mapEmployeeDoc({
              id: d.id,
              data: () => d.data() as Record<string, unknown>,
            })
          }
        }
        if (cancelled) return
        if (!empRec || !empRec.isActive) {
          clearCollectionUnsubs()
          resetLiveState()
          setUser(null)
          setLoading(false)
          await signOut(auth!).catch(() => undefined)
          return
        }
        setUser(empRec)
        subscribeRoleAware(fbUser.uid, empRec.role)
      } catch (err) {
        console.warn('[AuthResolve]', err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })

    return () => {
      cancelled = true
      subscribeRef.current = null
      unsubAuth()
      clearCollectionUnsubs()
    }
  }, [isLive])

  /* ---------- helpers audit ---------- */
  const writeAudit = useCallback(
    async (log: Omit<AuditLog, 'id' | 'changedAt'>) => {
      const entry: AuditLog = { ...log, id: uid('log'), changedAt: nowIso() }
      if (isLive && db) {
        await addDoc(
          collection(db, 'pond_audit_logs'),
          stripUndefinedDeep({
            ...entry,
            changedAt: serverTimestamp(),
          }),
        ).catch((err) => console.warn('[writeAudit]', err))
      } else {
        setAuditLogs((prev) => {
          const next = [entry, ...prev]
          persistDemo({ auditLogs: next })
          return next
        })
      }
      return entry
    },
    [isLive, persistDemo],
  )

  const actor = (): Employee => {
    const u = userRef.current
    if (!u) throw new Error('Sesi login tidak ditemukan. Silakan login ulang.')
    return u
  }

  /* ---------- autentikasi ---------- */
  const login = useCallback(
    async (identifier: string, password: string): Promise<Employee> => {
      const clean = identifier.trim().toLowerCase()
      if (!clean || !password) throw new Error('Email/username dan password wajib diisi.')

      if (isLive && auth && db) {
        const email = clean.includes('@') ? clean : `${clean}@homypack.id`
        const cred = await signInWithEmailAndPassword(auth, email, password)
        let empRec: Employee | null = null
        const directSnap = await getDoc(doc(db, 'employees', cred.user.uid))
        if (directSnap.exists()) {
          const v = directSnap.data() as Record<string, unknown>
          empRec = {
            id: directSnap.id,
            name: String(v.name ?? ''),
            email: String(v.email ?? email),
            username: String(v.username ?? ''),
            authUid: cred.user.uid,
            role: (v.role as Role) ?? 'operator',
            isActive: v.isActive !== false,
            phone: (v.phone as string) ?? '',
            createdAt: tsToIso(v.createdAt),
          }
        } else {
          const q = query(collection(db, 'employees'), where('authUid', '==', cred.user.uid))
          const snap = await getDocs(q)
          if (!snap.empty) {
            const d = snap.docs[0]
            const v = d.data() as Record<string, unknown>
            empRec = {
              id: d.id,
              name: String(v.name ?? ''),
              email: String(v.email ?? email),
              username: String(v.username ?? ''),
              authUid: cred.user.uid,
              role: (v.role as Role) ?? 'operator',
              isActive: v.isActive !== false,
              phone: (v.phone as string) ?? '',
              createdAt: tsToIso(v.createdAt),
            }
          }
        }
        if (!empRec) {
          await signOut(auth)
          throw new Error('Profil karyawan belum terdaftar di Firestore (employees). Hubungi Owner/Admin.')
        }
        if (!empRec.isActive) {
          await signOut(auth)
          throw new Error('Akun Anda telah dinonaktifkan oleh Admin. Hubungi Owner/Admin.')
        }
        setUser(empRec)
        return empRec
      }

      // ---------- MODE DEMO ----------
      const emp = employees.find(
        (e) =>
          e.email.toLowerCase() === clean ||
          e.username.toLowerCase() === clean ||
          e.id === clean,
      )
      if (!emp) throw new Error('Akun tidak ditemukan. Periksa email/username Anda.')
      if (emp.demoPassword !== password)
        throw new Error('Password salah. Periksa kembali atau hubungi Admin untuk reset.')
      if (!emp.isActive)
        throw new Error('Akun Anda telah dinonaktifkan oleh Admin. Hubungi Owner/Admin.')
      try {
        localStorage.setItem(LS_SESSION, emp.id)
      } catch {
        /* abaikan */
      }
      setUser(emp)
      return emp
    },
    [isLive, employees],
  )

  const loginAsDemo = useCallback(
    (employeeId: string) => {
      if (isLive) return
      const emp = employees.find((e) => e.id === employeeId && e.isActive)
      if (!emp) return
      try {
        localStorage.setItem(LS_SESSION, emp.id)
      } catch {
        /* abaikan */
      }
      setUser(emp)
    },
    [isLive, employees],
  )

  const loginWithGoogle = useCallback(
    async (demoProfile?: { name?: string; email?: string }): Promise<Employee> => {
      if (isLive && auth && db) {
        authBusyRef.current = true
        try {
          const provider = new GoogleAuthProvider()
          provider.setCustomParameters({ prompt: 'select_account' })
          const cred = await signInWithPopup(auth, provider)
          const fbUser = cred.user
          const email = (fbUser.email ?? '').trim().toLowerCase()
          if (!email) {
            await signOut(auth)
            throw new Error('Akun Google tidak memiliki alamat email yang valid.')
          }

          let empRec: Employee | null = null
          const directSnap = await getDoc(doc(db, 'employees', fbUser.uid))
          if (directSnap.exists()) {
            const v = directSnap.data() as Record<string, unknown>
            empRec = {
              id: directSnap.id,
              name: String(v.name ?? fbUser.displayName ?? email.split('@')[0]),
              email: String(v.email ?? email),
              username: String(v.username ?? email.split('@')[0]),
              authUid: fbUser.uid,
              role: (v.role as Role) ?? 'operator',
              isActive: v.isActive !== false,
              phone: (v.phone as string) ?? '',
              createdAt: tsToIso(v.createdAt),
            }
          } else {
            // Cek apakah email sudah ada & nonaktif
            const emailSnap = await getDocs(
              query(collection(db, 'employees'), where('email', '==', email)),
            )
            if (!emailSnap.empty) {
              const existingData = emailSnap.docs[0].data() as Record<string, unknown>
              if (existingData.isActive === false) {
                await signOut(auth)
                throw new Error(
                  'Akun Anda telah dinonaktifkan oleh Admin. Hubungi Owner/Admin.',
                )
              }
            }

            // Daftar otomatis sebagai operator di employees/{uid}
            const baseUsername =
              email
                .split('@')[0]
                .replace(/[^a-z0-9._-]/gi, '')
                .toLowerCase() || `user${fbUser.uid.slice(0, 6)}`
            empRec = {
              id: fbUser.uid,
              authUid: fbUser.uid,
              name: (fbUser.displayName ?? '').trim() || baseUsername,
              email,
              username: baseUsername,
              role: 'operator',
              isActive: true,
              phone: fbUser.phoneNumber ?? '',
              createdAt: nowIso(),
            }
            await setDoc(
              doc(db, 'employees', fbUser.uid),
              stripUndefinedDeep({
                ...empRec,
                createdAt: serverTimestamp(),
              }),
            )
          }

          if (!empRec.isActive) {
            await signOut(auth)
            throw new Error(
              'Akun Anda telah dinonaktifkan oleh Admin. Hubungi Owner/Admin.',
            )
          }
          setUser(empRec)
          subscribeRef.current?.(fbUser.uid, empRec.role)
          return empRec
        } catch (err) {
          const code = (err as { code?: string })?.code ?? ''
          if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
            throw new Error('Login dengan Google dibatalkan.')
          }
          if (code === 'auth/popup-blocked') {
            throw new Error('Popup Google diblokir browser. Izinkan popup lalu coba lagi.')
          }
          if (code === 'auth/operation-not-allowed') {
            throw new Error(
              'Provider Google Sign-In belum diaktifkan di Firebase Console (Authentication → Sign-in method → Google).',
            )
          }
          if (code === 'auth/unauthorized-domain') {
            throw new Error(
              'Domain ini belum masuk Authorized domains di Firebase Authentication.',
            )
          }
          if (code === 'permission-denied') {
            await signOut(auth).catch(() => undefined)
            throw new Error(
              'Izin Firestore belum diperbarui untuk pendaftaran mandiri. Jalankan "firebase deploy --only firestore:rules".',
            )
          }
          throw err instanceof Error ? err : new Error('Gagal masuk dengan Google.')
        } finally {
          authBusyRef.current = false
        }
      }

      // ---------- MODE DEMO ----------
      const cleanEmail = (demoProfile?.email ?? 'google.demo@homypack.id').trim().toLowerCase()
      const existing = employees.find((e) => e.email.toLowerCase() === cleanEmail)
      if (existing) {
        if (!existing.isActive) {
          throw new Error('Akun Anda telah dinonaktifkan oleh Admin.')
        }
        try {
          localStorage.setItem(LS_SESSION, existing.id)
        } catch {
          /* abaikan */
        }
        setUser(existing)
        return existing
      }

      const baseName =
        (demoProfile?.name ?? '').trim() || cleanEmail.split('@')[0] || 'Google User'
      const newEmp: Employee = {
        id: uid('emp'),
        name: baseName,
        email: cleanEmail,
        username: cleanEmail.split('@')[0].toLowerCase(),
        role: 'operator',
        isActive: true,
        phone: '',
        createdAt: nowIso(),
        demoPassword: 'google-oauth-demo',
      }
      setEmployees((prev) => {
        const next = [...prev, newEmp]
        persistDemo({ employees: next })
        return next
      })
      try {
        localStorage.setItem(LS_SESSION, newEmp.id)
      } catch {
        /* abaikan */
      }
      setUser(newEmp)
      return newEmp
    },
    [isLive, employees, persistDemo],
  )

  const registerWithEmail = useCallback(
    async (payload: {
      name: string
      email: string
      username: string
      phone?: string
      password: string
    }): Promise<Employee> => {
      const cleanName = payload.name.trim()
      const cleanEmail = payload.email.trim().toLowerCase()
      const cleanUser = payload.username.trim().toLowerCase()
      if (!cleanName || !cleanEmail || !cleanUser) {
        throw new Error('Nama lengkap, email, dan username wajib diisi.')
      }
      if (!cleanEmail.includes('@')) {
        throw new Error('Format email tidak valid.')
      }
      if (payload.password.length < 6) {
        throw new Error('Password minimal 6 karakter.')
      }

      if (isLive && auth && db) {
        authBusyRef.current = true
        try {
          let fbUid = ''
          try {
            const cred = await createUserWithEmailAndPassword(auth, cleanEmail, payload.password)
            fbUid = cred.user.uid
          } catch (createErr) {
            const cCode = (createErr as { code?: string })?.code ?? ''
            if (cCode === 'auth/email-already-in-use') {
              // Pulihkan akun Auth yang sempat terbuat tanpa dokumen employees (mis. rules lama)
              let signedInUid = ''
              try {
                const existingCred = await signInWithEmailAndPassword(
                  auth,
                  cleanEmail,
                  payload.password,
                )
                signedInUid = existingCred.user.uid
              } catch {
                throw new Error('Email sudah terdaftar. Silakan masuk atau gunakan Reset Password.')
              }
              const existingDoc = await getDoc(doc(db, 'employees', signedInUid))
              if (existingDoc.exists()) {
                await signOut(auth).catch(() => undefined)
                throw new Error('Email sudah terdaftar. Silakan masuk di tab Masuk.')
              }
              fbUid = signedInUid
            } else {
              throw createErr
            }
          }

          const emp: Employee = {
            id: fbUid,
            authUid: fbUid,
            name: cleanName,
            email: cleanEmail,
            username: cleanUser,
            role: 'operator',
            isActive: true,
            phone: (payload.phone ?? '').trim(),
            createdAt: nowIso(),
          }
          await setDoc(
            doc(db, 'employees', fbUid),
            stripUndefinedDeep({
              ...emp,
              createdAt: serverTimestamp(),
            }),
          )
          setUser(emp)
          subscribeRef.current?.(fbUid, emp.role)
          return emp
        } catch (err) {
          const code = (err as { code?: string })?.code ?? ''
          if (code === 'auth/email-already-in-use') {
            throw new Error('Email sudah terdaftar. Silakan masuk atau gunakan Reset Password.')
          }
          if (code === 'auth/weak-password') {
            throw new Error('Password minimal 6 karakter.')
          }
          if (code === 'auth/invalid-email') {
            throw new Error('Format email tidak valid.')
          }
          if (code === 'permission-denied') {
            await signOut(auth).catch(() => undefined)
            throw new Error(
              'Izin Firestore belum diperbarui untuk pendaftaran mandiri. Jalankan "firebase deploy --only firestore:rules".',
            )
          }
          throw err instanceof Error ? err : new Error('Gagal mendaftarkan akun.')
        } finally {
          authBusyRef.current = false
        }
      }

      // ---------- MODE DEMO ----------
      if (employees.some((e) => e.email.toLowerCase() === cleanEmail)) {
        throw new Error('Email sudah terdaftar.')
      }
      if (employees.some((e) => e.username.toLowerCase() === cleanUser)) {
        throw new Error('Username sudah digunakan.')
      }
      const emp: Employee = {
        id: uid('emp'),
        name: cleanName,
        email: cleanEmail,
        username: cleanUser,
        role: 'operator',
        isActive: true,
        phone: (payload.phone ?? '').trim(),
        createdAt: nowIso(),
        demoPassword: payload.password,
      }
      setEmployees((prev) => {
        const next = [...prev, emp]
        persistDemo({ employees: next })
        return next
      })
      try {
        localStorage.setItem(LS_SESSION, emp.id)
      } catch {
        /* abaikan */
      }
      setUser(emp)
      return emp
    },
    [isLive, employees, persistDemo],
  )

  const logout = useCallback(async () => {
    if (isLive && auth) await signOut(auth).catch(() => undefined)
    try {
      localStorage.removeItem(LS_SESSION)
    } catch {
      /* abaikan */
    }
    setUser(null)
  }, [isLive])

  /* ---------- produksi: buat / ubah / selesaikan / batalkan / hapus ---------- */

  const createProduction = useCallback(
    async (input: ProductionInput): Promise<PondProduction> => {
      const u = actor()
      if (u.role === 'viewer') throw new Error('Viewer tidak dapat menginput produksi.')
      const ts = nowIso()
      const estimated = calcEstimated(input.sheetQuantity, input.upCount)
      const lc = calculateTotalLC(
        Number(input.sheetQuantity),
        Number(input.topLength),
        Number(input.topWidth),
        Number(input.bottomLength),
        Number(input.bottomWidth),
      )

      const hasHomypack = Boolean(input.homypackGroupId)
      const hpProductId = input.homypackProductId?.trim() || HOMYPACK_GROUP_PRODUCT_SENTINEL
      const hpVersion = Number(input.homypackVersion ?? 1)
      const isWholeGroup = hpProductId === HOMYPACK_GROUP_PRODUCT_SENTINEL
      if (hasHomypack) {
        const localDup = findDuplicateHomypackJob(
          productions,
          input.homypackGroupId!,
          hpProductId,
          hpVersion,
        )
        if (localDup) {
          throw new HomypackApiError(
            `Duplikasi dicegah: grup ${input.homypackGroupId} (v${hpVersion}) sudah pernah dibuat (${localDup.pondJobRef || localDup.id}).`,
            { status: 409, code: 'LOCAL_DUPLICATE', retryable: false },
          )
        }
        if (isLive && db && u.role === 'owner') {
          const dupSnap = await getDocs(
            query(
              collection(db, 'pond_productions'),
              where('homypackGroupId', '==', input.homypackGroupId!),
            ),
          )
          const remoteDup = dupSnap.docs.find((d) => {
            const v = d.data() as Record<string, unknown>
            if (v.status === 'cancelled' || Number(v.homypackVersion ?? 1) !== hpVersion) return false
            if (isWholeGroup) return true
            return (
              v.homypackProductId === HOMYPACK_GROUP_PRODUCT_SENTINEL ||
              v.homypackProductId === hpProductId
            )
          })
          if (remoteDup) {
            throw new HomypackApiError(
              `Duplikasi dicegah di database: grup ${input.homypackGroupId} (v${hpVersion}) sudah dipakai oleh operator lain.`,
              { status: 409, code: 'LOCAL_DUPLICATE', retryable: false },
            )
          }
        }
      }

      const pondJobRef = hasHomypack
        ? input.pondJobRef?.trim() ||
          buildPondJobRef(input.homypackGroupId!, hpProductId)
        : undefined

      // Jika berasal dari HOMYPACK dan status tujuan 'completed', simpan dulu sebagai 'in_progress'
      // agar operator tetap bisa otomatis rollback ke 'cancelled' bila mark-used ditolak (409 Conflict).
      const targetCompleted = input.status === 'completed'
      const initialStatus: ProductionStatus =
        hasHomypack && targetCompleted ? 'in_progress' : input.status
      const initialCompleted = initialStatus === 'completed'

      const prod: PondProduction = {
        id: uid('prod'),
        employeeId: u.id,
        employeeName: u.name,
        productName: input.productName.trim(),
        customerId: input.customerId ?? '',
        customerName: input.customerName.trim(),
        customerType: input.customerType,
        topLength: Number(input.topLength),
        topWidth: Number(input.topWidth),
        bottomLength: Number(input.bottomLength),
        bottomWidth: Number(input.bottomWidth),
        upCount: Number(input.upCount),
        sheetQuantity: Number(input.sheetQuantity),
        lcMultiplier: lc.multiplier,
        totalLC: lc.totalLC,
        estimatedOutput: estimated,
        actualOutput: Number(input.actualOutput || 0),
        rejectQuantity: Number(input.rejectQuantity || 0),
        startTime: ts, // otomatis — di Firestore memakai serverTimestamp()
        endTime: initialCompleted ? ts : null,
        status: initialStatus,
        notes: input.notes ?? '',
        ...(hasHomypack
          ? {
              homypackGroupId: input.homypackGroupId,
              homypackProductId: hpProductId,
              homypackVersion: hpVersion,
              pondJobRef,
              homypackSyncStatus: 'pending_mark_used' as const,
            }
          : {}),
        createdBy: u.id,
        updatedBy: u.id,
        createdAt: ts,
        updatedAt: ts,
      }

      if (isLive && db) {
        const ref = doc(collection(db, 'pond_productions'))
        await setDoc(
          ref,
          stripUndefinedDeep({
            ...prod,
            id: ref.id,
            startTime: serverTimestamp(),
            endTime: initialCompleted ? serverTimestamp() : null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        )
        prod.id = ref.id
      } else {
        setProductions((prev) => {
          const next = [prod, ...prev]
          persistDemo({ productions: next })
          return next
        })
      }

      await writeAudit({
        productionId: prod.id,
        productionLabel: `${prod.productName} — ${prod.employeeName}`,
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        action: 'create',
        previousData: null,
        updatedData: prod,
        note: hasHomypack
          ? `Dibuat dari HOMYPACK Layouting (${input.homypackGroupId} / ${isWholeGroup ? 'hasil grouping' : hpProductId})`
          : targetCompleted
            ? 'Input langsung selesai'
            : input.status === 'pending'
              ? 'Pekerjaan dijadwalkan (Belum Dikerjakan)'
              : 'Pekerjaan dimulai',
      })

      if (hasHomypack && pondJobRef) {
        try {
          await markLayoutingUsed(input.homypackGroupId!, {
            pond_job_ref: pondJobRef,
            used_by: u.name,
            ...(isWholeGroup ? {} : { product_ids: [hpProductId] }),
          })

          const finalPatch: Partial<PondProduction> = {
            homypackSyncStatus: 'synced',
            homypackSyncError: '',
            updatedBy: u.id,
            updatedAt: nowIso(),
            ...(targetCompleted
              ? { status: 'completed' as const, endTime: nowIso() }
              : {}),
          }
          if (isLive && db) {
            await updateDoc(
              doc(db, 'pond_productions', prod.id),
              stripUndefinedDeep({
                ...finalPatch,
                ...(targetCompleted ? { endTime: serverTimestamp() } : {}),
                updatedAt: serverTimestamp(),
              }),
            )
          } else {
            setProductions((prev) => {
              const next = prev.map((p) => (p.id === prod.id ? { ...p, ...finalPatch } : p))
              persistDemo({ productions: next })
              return next
            })
          }
          Object.assign(prod, finalPatch)
        } catch (syncErr) {
          const isConflict =
            syncErr instanceof HomypackApiError && syncErr.status === 409
          const syncMsg =
            syncErr instanceof Error ? syncErr.message : 'Gagal menghubungi HOMYPACK API.'

          if (isConflict) {
            const cancelNote = `Dibatalkan otomatis karena konflik HOMYPACK: ${syncMsg}`
            const cancelPatch: Partial<PondProduction> = {
              status: 'cancelled',
              cancelReason: cancelNote,
              homypackSyncStatus: 'conflict',
              homypackSyncError: syncMsg,
              notes: prod.notes ? `${prod.notes}\n[Konflik HOMYPACK] ${syncMsg}` : `[Konflik HOMYPACK] ${syncMsg}`,
              updatedBy: u.id,
              updatedAt: nowIso(),
            }
            if (isLive && db) {
              await updateDoc(
                doc(db, 'pond_productions', prod.id),
                stripUndefinedDeep({ ...cancelPatch, updatedAt: serverTimestamp() }),
              ).catch(() => undefined)
            } else {
              setProductions((prev) => {
                const next = prev.map((p) => (p.id === prod.id ? { ...p, ...cancelPatch } : p))
                persistDemo({ productions: next })
                return next
              })
            }
            await writeAudit({
              productionId: prod.id,
              productionLabel: `${prod.productName} — ${prod.employeeName}`,
              changedBy: u.id,
              changedByName: u.name,
              changedByRole: u.role,
              action: 'cancel',
              previousData: prod,
              updatedData: { ...prod, ...cancelPatch },
              note: cancelNote,
            }).catch(() => undefined)
            throw syncErr
          }

          // Jaringan gagal / timeout / error sementara: simpan pekerjaan + pondJobRef agar aman di-retry
          const pendingPatch: Partial<PondProduction> = {
            homypackSyncStatus: 'pending_mark_used',
            homypackSyncError: syncMsg,
            updatedBy: u.id,
            updatedAt: nowIso(),
          }
          if (isLive && db) {
            await updateDoc(
              doc(db, 'pond_productions', prod.id),
              stripUndefinedDeep({ ...pendingPatch, updatedAt: serverTimestamp() }),
            ).catch(() => undefined)
          } else {
            setProductions((prev) => {
              const next = prev.map((p) => (p.id === prod.id ? { ...p, ...pendingPatch } : p))
              persistDemo({ productions: next })
              return next
            })
          }
          // Jika bukan timeout jaringan (mis. server balas 500), coba lapor error ke /api-error
          if (syncErr instanceof HomypackApiError && syncErr.status >= 500 && syncErr.status !== 502 && syncErr.status !== 504) {
            await reportLayoutingApiError(input.homypackGroupId!, syncMsg).catch(() => undefined)
          }
          Object.assign(prod, pendingPatch)
        }
      }

      return prod
    },
    [isLive, productions, persistDemo, writeAudit],
  )

  const syncHomypackMarkUsed = useCallback(
    async (productionId: string): Promise<PondProduction> => {
      const u = actor()
      const current = productions.find((p) => p.id === productionId)
      if (!current) throw new Error('Data produksi tidak ditemukan.')
      if (!current.homypackGroupId) {
        throw new Error('Pekerjaan ini tidak terhubung dengan HOMYPACK Layouting.')
      }
      const hpProductId = current.homypackProductId || HOMYPACK_GROUP_PRODUCT_SENTINEL
      const isWholeGroup = hpProductId === HOMYPACK_GROUP_PRODUCT_SENTINEL
      const pondJobRef =
        current.pondJobRef ||
        buildPondJobRef(current.homypackGroupId, hpProductId, current.id)

      try {
        await markLayoutingUsed(current.homypackGroupId, {
          pond_job_ref: pondJobRef,
          used_by: u.name,
          ...(isWholeGroup ? {} : { product_ids: [hpProductId] }),
        })
        const patch: Partial<PondProduction> = {
          pondJobRef,
          homypackSyncStatus: 'synced',
          homypackSyncError: '',
          updatedBy: u.id,
          updatedAt: nowIso(),
        }
        if (isLive && db) {
          await updateDoc(
            doc(db, 'pond_productions', current.id),
            stripUndefinedDeep({ ...patch, updatedAt: serverTimestamp() }),
          )
        } else {
          setProductions((prev) => {
            const next = prev.map((p) => (p.id === current.id ? { ...p, ...patch } : p))
            persistDemo({ productions: next })
            return next
          })
        }
        return { ...current, ...patch }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal sinkronisasi mark-used.'
        const isConflict = err instanceof HomypackApiError && err.status === 409
        const failPatch: Partial<PondProduction> = {
          pondJobRef,
          homypackSyncStatus: isConflict ? 'conflict' : 'error',
          homypackSyncError: msg,
          ...(isConflict && current.status !== 'completed'
            ? { status: 'cancelled' as const, cancelReason: `Konflik HOMYPACK: ${msg}` }
            : {}),
          updatedBy: u.id,
          updatedAt: nowIso(),
        }
        if (isLive && db) {
          await updateDoc(
            doc(db, 'pond_productions', current.id),
            stripUndefinedDeep({ ...failPatch, updatedAt: serverTimestamp() }),
          ).catch(() => undefined)
        } else {
          setProductions((prev) => {
            const next = prev.map((p) => (p.id === current.id ? { ...p, ...failPatch } : p))
            persistDemo({ productions: next })
            return next
          })
        }
        throw err
      }
    },
    [isLive, productions, persistDemo],
  )

  const reportHomypackError = useCallback(
    async (groupId: string, errorMessage: string, productionId?: string) => {
      const u = actor()
      await reportLayoutingApiError(groupId, errorMessage)
      if (productionId) {
        const patch: Partial<PondProduction> = {
          homypackSyncStatus: 'error',
          homypackSyncError: `[Dilaporkan ke HOMYPACK] ${errorMessage}`,
          updatedBy: u.id,
          updatedAt: nowIso(),
        }
        if (isLive && db) {
          await updateDoc(
            doc(db, 'pond_productions', productionId),
            stripUndefinedDeep({ ...patch, updatedAt: serverTimestamp() }),
          ).catch(() => undefined)
        } else {
          setProductions((prev) => {
            const next = prev.map((p) => (p.id === productionId ? { ...p, ...patch } : p))
            persistDemo({ productions: next })
            return next
          })
        }
      }
    },
    [isLive, persistDemo],
  )

  const registerManualHomypackCancelRequest = useCallback(
    async (payload: {
      groupId: string
      version?: number
      reason?: string
      requestedBy?: string
    }): Promise<HomypackCancelRequest> => {
      const u = actor()
      if (u.role === 'viewer') throw new Error('Viewer tidak diizinkan mencatat pembatalan.')
      const cleanGroup = payload.groupId.trim()
      if (!cleanGroup) throw new Error('Group ID wajib diisi.')
      const version = Number(payload.version ?? 1) || 1
      const reqId = `cancel_${cleanGroup.replace(/[^a-zA-Z0-9_-]/g, '_')}_v${version}`
      const existing = homypackCancelRequests.find((r) => r.id === reqId)
      if (existing && existing.status === 'pending') return existing

      const matched = productions.filter(
        (p) =>
          p.status !== 'cancelled' &&
          p.homypackGroupId === cleanGroup &&
          (p.homypackVersion ?? 1) === version,
      )
      const ts = nowIso()
      const record: HomypackCancelRequest = {
        id: reqId,
        groupId: cleanGroup,
        version,
        pondJobRef: matched[0]?.pondJobRef,
        productionIds: matched.map((m) => m.id),
        reason: payload.reason?.trim() || 'Permintaan pembatalan dari HOMYPACK Layouting',
        requestedBy: payload.requestedBy?.trim() || u.name,
        requestedAt: ts,
        status: 'pending',
        homypackNotified: false,
      }

      if (isLive && db) {
        await setDoc(
          doc(db, 'homypack_cancel_requests', reqId),
          stripUndefinedDeep({
            ...record,
            requestedAt: serverTimestamp(),
          }),
        )
        for (const p of matched) {
          if (u.role === 'owner' || (p.employeeId === u.id && (p.status === 'pending' || p.status === 'in_progress'))) {
            await updateDoc(
              doc(db, 'pond_productions', p.id),
              stripUndefinedDeep({
                homypackCancelStatus: 'pending',
                homypackCancelReason: record.reason,
                homypackCancelRequestId: reqId,
                updatedBy: u.id,
                updatedAt: serverTimestamp(),
              }),
            ).catch(() => undefined)
          }
        }
      } else {
        setHomypackCancelRequests((prev) => {
          const next = [record, ...prev.filter((r) => r.id !== reqId)]
          persistDemo({ homypackCancelRequests: next })
          return next
        })
        setProductions((prev) => {
          const next = prev.map((p) =>
            matched.some((m) => m.id === p.id)
              ? {
                  ...p,
                  homypackCancelStatus: 'pending' as const,
                  homypackCancelReason: record.reason,
                  homypackCancelRequestId: reqId,
                }
              : p,
          )
          persistDemo({ productions: next })
          return next
        })
      }

      return record
    },
    [homypackCancelRequests, isLive, persistDemo, productions],
  )

  const syncHomypackCancelRequestsFromGroups = useCallback(async () => {
    const res = await getLayoutingGroups({ status: 'all', include_used: true, limit: 100 })
    const groups = res.groups ?? []
    let added = 0
    const summaryParts: string[] = []
    for (const g of groups) {
      summaryParts.push(`${g.group_id} (${g.status}, cancel_state=${g.cancel_state ?? 'none'})`)
      const cancelInfo = extractGroupCancelRequest(g)
      if (!cancelInfo) continue
      const hasActivePondJob = productions.some(
        (p) =>
          p.status !== 'cancelled' &&
          p.homypackGroupId === g.group_id &&
          (p.homypackVersion ?? 1) === Number(g.version || 1),
      )
      if (cancelInfo.finalCancelled && !hasActivePondJob) continue

      const reqId = `cancel_${g.group_id.replace(/[^a-zA-Z0-9_-]/g, '_')}_v${Number(g.version || 1)}`
      if (!homypackCancelRequests.some((r) => r.id === reqId)) {
        await registerManualHomypackCancelRequest({
          groupId: g.group_id,
          version: g.version,
          reason: cancelInfo.reason,
          requestedBy: cancelInfo.requestedBy,
        })
        added += 1
      }
    }
    return { checked: groups.length, added, summary: summaryParts.join(' · ') }
  }, [homypackCancelRequests, productions, registerManualHomypackCancelRequest])

  const approveHomypackCancelRequest = useCallback(
    async (requestId: string, note = '') => {
      const u = actor()
      if (u.role === 'viewer') throw new Error('Viewer tidak diizinkan menyetujui pembatalan.')
      const req = homypackCancelRequests.find((r) => r.id === requestId)
      if (!req) throw new Error('Permintaan pembatalan tidak ditemukan.')

      const ts = nowIso()
      const cleanNote =
        note.trim() || `Disetujui pembatalan HOMYPACK (${req.groupId}): ${req.reason}`
      const matched = productions.filter(
        (p) =>
          p.status !== 'cancelled' &&
          (req.productionIds.includes(p.id) ||
            (p.homypackGroupId === req.groupId && (p.homypackVersion ?? 1) === req.version)),
      )

      let cancelledJobs = 0
      for (const job of matched) {
        if (u.role !== 'owner' && (job.employeeId !== u.id || (job.status !== 'pending' && job.status !== 'in_progress'))) {
          continue
        }
        const patch: Partial<PondProduction> = {
          status: 'cancelled',
          cancelReason: cleanNote,
          homypackCancelStatus: 'approved',
          homypackCancelReason: req.reason,
          homypackCancelRequestId: req.id,
          notes: job.notes ? `${job.notes}\n[Batal HOMYPACK] ${cleanNote}` : `[Batal HOMYPACK] ${cleanNote}`,
          updatedBy: u.id,
          updatedAt: ts,
        }
        if (isLive && db) {
          await updateDoc(
            doc(db, 'pond_productions', job.id),
            stripUndefinedDeep({ ...patch, updatedAt: serverTimestamp() }),
          )
        } else {
          setProductions((prev) => {
            const next = prev.map((p) => (p.id === job.id ? { ...p, ...patch } : p))
            persistDemo({ productions: next })
            return next
          })
        }
        await writeAudit({
          productionId: job.id,
          productionLabel: `${job.productName} — ${job.employeeName}`,
          changedBy: u.id,
          changedByName: u.name,
          changedByRole: u.role,
          action: 'cancel',
          previousData: job,
          updatedData: { ...job, ...patch },
          note: cleanNote,
        })
        cancelledJobs += 1
      }

      let homypackNotified = false
      let homypackNotifyError = ''
      try {
        await confirmLayoutingCancellation(req.groupId, 'cancel-confirm', {
          request_id: req.id,
          pond_job_ref: req.pondJobRef,
          decided_by: u.name,
          reason: req.reason,
          note: cleanNote,
        })
        homypackNotified = true
      } catch (err) {
        homypackNotifyError =
          err instanceof Error ? err.message : 'Endpoint cancel-confirm HOMYPACK belum merespons.'
      }

      const reqPatch: Partial<HomypackCancelRequest> = {
        status: 'approved',
        decidedBy: u.id,
        decidedByName: u.name,
        decidedAt: ts,
        decisionNote: cleanNote,
        homypackNotified,
        homypackNotifyError: homypackNotifyError || null,
      }
      if (isLive && db) {
        await updateDoc(
          doc(db, 'homypack_cancel_requests', req.id),
          stripUndefinedDeep({ ...reqPatch, decidedAt: serverTimestamp() }),
        )
      } else {
        setHomypackCancelRequests((prev) => {
          const next = prev.map((r) => (r.id === req.id ? { ...r, ...reqPatch } : r))
          persistDemo({ homypackCancelRequests: next })
          return next
        })
      }
      return {
        cancelledJobs,
        homypackNotified,
        ...(homypackNotifyError ? { homypackNotifyError } : {}),
      }
    },
    [homypackCancelRequests, isLive, persistDemo, productions, writeAudit],
  )

  const rejectHomypackCancelRequest = useCallback(
    async (requestId: string, reason: string) => {
      const u = actor()
      if (u.role === 'viewer') throw new Error('Viewer tidak diizinkan menolak pembatalan.')
      const req = homypackCancelRequests.find((r) => r.id === requestId)
      if (!req) throw new Error('Permintaan pembatalan tidak ditemukan.')
      const cleanReason = reason.trim() || 'Pekerjaan sudah diproses di ERP Pond'
      const ts = nowIso()

      const matched = productions.filter(
        (p) =>
          p.status !== 'cancelled' &&
          (req.productionIds.includes(p.id) ||
            (p.homypackGroupId === req.groupId && (p.homypackVersion ?? 1) === req.version)),
      )
      for (const job of matched) {
        if (u.role !== 'owner' && (job.employeeId !== u.id || (job.status !== 'pending' && job.status !== 'in_progress'))) {
          continue
        }
        const patch: Partial<PondProduction> = {
          homypackCancelStatus: 'rejected',
          homypackCancelReason: cleanReason,
          homypackCancelRequestId: req.id,
          updatedBy: u.id,
          updatedAt: ts,
        }
        if (isLive && db) {
          await updateDoc(
            doc(db, 'pond_productions', job.id),
            stripUndefinedDeep({ ...patch, updatedAt: serverTimestamp() }),
          ).catch(() => undefined)
        } else {
          setProductions((prev) => {
            const next = prev.map((p) => (p.id === job.id ? { ...p, ...patch } : p))
            persistDemo({ productions: next })
            return next
          })
        }
      }

      let homypackNotified = false
      let homypackNotifyError = ''
      try {
        await confirmLayoutingCancellation(req.groupId, 'cancel-reject', {
          request_id: req.id,
          pond_job_ref: req.pondJobRef,
          decided_by: u.name,
          reason: cleanReason,
          note: cleanReason,
        })
        homypackNotified = true
      } catch (err) {
        homypackNotifyError =
          err instanceof Error ? err.message : 'Endpoint cancel-reject HOMYPACK belum merespons.'
      }

      const reqPatch: Partial<HomypackCancelRequest> = {
        status: 'rejected',
        decidedBy: u.id,
        decidedByName: u.name,
        decidedAt: ts,
        decisionNote: cleanReason,
        homypackNotified,
        homypackNotifyError: homypackNotifyError || null,
      }
      if (isLive && db) {
        await updateDoc(
          doc(db, 'homypack_cancel_requests', req.id),
          stripUndefinedDeep({ ...reqPatch, decidedAt: serverTimestamp() }),
        )
      } else {
        setHomypackCancelRequests((prev) => {
          const next = prev.map((r) => (r.id === req.id ? { ...r, ...reqPatch } : r))
          persistDemo({ homypackCancelRequests: next })
          return next
        })
      }
      return {
        homypackNotified,
        ...(homypackNotifyError ? { homypackNotifyError } : {}),
      }
    },
    [homypackCancelRequests, isLive, persistDemo, productions],
  )

  const updateProduction = useCallback(
    async (
      id: string,
      patchInput: Partial<ProductionInput> & { status?: ProductionStatus },
    ) => {
      const u = actor()
      const current = productions.find((p) => p.id === id)
      if (!current) throw new Error('Data produksi tidak ditemukan.')

      const sheets = Number(patchInput.sheetQuantity ?? current.sheetQuantity)
      const up = Number(patchInput.upCount ?? current.upCount)
      const nextTopL = Number(patchInput.topLength ?? current.topLength)
      const nextTopW = Number(patchInput.topWidth ?? current.topWidth)
      const nextBotL = Number(patchInput.bottomLength ?? current.bottomLength)
      const nextBotW = Number(patchInput.bottomWidth ?? current.bottomWidth)
      const lc = calculateTotalLC(sheets, nextTopL, nextTopW, nextBotL, nextBotW)
      const patch: Partial<PondProduction> = {
        ...(patchInput.productName !== undefined ? { productName: patchInput.productName } : {}),
        ...(patchInput.customerName !== undefined ? { customerName: patchInput.customerName } : {}),
        ...(patchInput.customerId !== undefined ? { customerId: patchInput.customerId } : {}),
        ...(patchInput.customerType !== undefined ? { customerType: patchInput.customerType } : {}),
        ...(patchInput.topLength !== undefined ? { topLength: nextTopL } : {}),
        ...(patchInput.topWidth !== undefined ? { topWidth: nextTopW } : {}),
        ...(patchInput.bottomLength !== undefined ? { bottomLength: nextBotL } : {}),
        ...(patchInput.bottomWidth !== undefined ? { bottomWidth: nextBotW } : {}),
        ...(patchInput.upCount !== undefined ? { upCount: up } : {}),
        ...(patchInput.sheetQuantity !== undefined ? { sheetQuantity: sheets } : {}),
        lcMultiplier: lc.multiplier,
        totalLC: lc.totalLC,
        estimatedOutput: calcEstimated(sheets, up),
        ...(patchInput.actualOutput !== undefined ? { actualOutput: Number(patchInput.actualOutput) } : {}),
        ...(patchInput.rejectQuantity !== undefined ? { rejectQuantity: Number(patchInput.rejectQuantity) } : {}),
        ...(patchInput.notes !== undefined ? { notes: patchInput.notes } : {}),
        ...(patchInput.status !== undefined ? { status: patchInput.status } : {}),
        updatedBy: u.id,
        updatedAt: nowIso(),
      }
      // Jika diubah menjadi selesai tanpa endTime, kunci waktu selesai sekarang
      if (patch.status === 'completed' && !current.endTime) patch.endTime = nowIso()

      if (isLive && db) {
        await updateDoc(
          doc(db, 'pond_productions', id),
          stripUndefinedDeep({
            ...patch,
            updatedAt: serverTimestamp(),
            ...(patch.endTime ? { endTime: serverTimestamp() } : {}),
          }),
        )
      } else {
        setProductions((prev) => {
          const next = prev.map((p) => (p.id === id ? { ...p, ...patch } : p))
          persistDemo({ productions: next })
          return next
        })
      }

      await writeAudit({
        productionId: id,
        productionLabel: `${current.productName} — ${current.employeeName}`,
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        action: patch.status === 'completed' && current.status !== 'completed' ? 'complete' : 'update',
        previousData: current,
        updatedData: { ...current, ...patch },
        note: 'Perubahan data produksi',
      })
    },
    [isLive, productions, persistDemo, writeAudit],
  )

  const completeProduction = useCallback(
    async (
      id: string,
      payload: { actualOutput: number; rejectQuantity: number; notes?: string },
    ) => {
      const u = actor()
      const current = productions.find((p) => p.id === id)
      if (!current) throw new Error('Data produksi tidak ditemukan.')
      const ts = nowIso()
      const patch: Partial<PondProduction> = {
        status: 'completed',
        actualOutput: Number(payload.actualOutput || 0),
        rejectQuantity: Number(payload.rejectQuantity || 0),
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
        endTime: ts, // jam selesai otomatis tercatat permanen
        updatedBy: u.id,
        updatedAt: ts,
      }
      if (isLive && db) {
        await updateDoc(doc(db, 'pond_productions', id), {
          ...patch,
          endTime: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      } else {
        setProductions((prev) => {
          const next = prev.map((p) => (p.id === id ? { ...p, ...patch } : p))
          persistDemo({ productions: next })
          return next
        })
      }
      await writeAudit({
        productionId: id,
        productionLabel: `${current.productName} — ${current.employeeName}`,
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        action: 'complete',
        previousData: current,
        updatedData: { ...current, ...patch },
        note: 'Pekerjaan diselesaikan',
      })
    },
    [isLive, productions, persistDemo, writeAudit],
  )

  const cancelProduction = useCallback(
    async (id: string, reason: string) => {
      const u = actor()
      const current = productions.find((p) => p.id === id)
      if (!current) throw new Error('Data produksi tidak ditemukan.')
      const patch: Partial<PondProduction> = {
        status: 'cancelled',
        cancelReason: reason,
        notes: current.notes ? `${current.notes}\n[Dibatalkan] ${reason}` : `[Dibatalkan] ${reason}`,
        updatedBy: u.id,
        updatedAt: nowIso(),
      }
      if (isLive && db) {
        await updateDoc(doc(db, 'pond_productions', id), {
          ...patch,
          updatedAt: serverTimestamp(),
        })
      } else {
        setProductions((prev) => {
          const next = prev.map((p) => (p.id === id ? { ...p, ...patch } : p))
          persistDemo({ productions: next })
          return next
        })
      }
      await writeAudit({
        productionId: id,
        productionLabel: `${current.productName} — ${current.employeeName}`,
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        action: 'cancel',
        previousData: current,
        updatedData: { ...current, ...patch },
        note: `Dibatalkan: ${reason}`,
      })
    },
    [isLive, productions, persistDemo, writeAudit],
  )

  const deleteProduction = useCallback(
    async (id: string) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat menghapus data.')
      const current = productions.find((p) => p.id === id)
      if (!current) throw new Error('Data produksi tidak ditemukan.')
      await writeAudit({
        productionId: id,
        productionLabel: `${current.productName} — ${current.employeeName}`,
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        action: 'delete',
        previousData: current,
        updatedData: null,
        note: 'Data dihapus oleh Owner/Admin',
      })
      if (isLive && db) {
        await deleteDoc(doc(db, 'pond_productions', id))
      } else {
        setProductions((prev) => {
          const next = prev.filter((p) => p.id !== id)
          persistDemo({ productions: next })
          return next
        })
      }
    },
    [isLive, productions, persistDemo, writeAudit],
  )

  /* ---------- karyawan ---------- */

  const createEmployee = useCallback(
    async (payload: {
      name: string
      email: string
      username: string
      role: Role
      phone?: string
      password?: string
      telegramUserId?: string
      telegramAuthorized?: boolean
    }): Promise<Employee> => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat membuat akun.')
      const password = payload.password || 'operator123'
      const cleanTgId = String(payload.telegramUserId ?? '').replace(/\D/g, '')
      if (cleanTgId && employees.some((e) => e.telegramUserId === cleanTgId)) {
        throw new Error('1 Telegram ID hanya boleh untuk 1 karyawan. ID ini sudah terdaftar.')
      }
      const emp: Employee = {
        id: uid('emp'),
        name: payload.name.trim(),
        email: payload.email.trim().toLowerCase(),
        username: payload.username.trim().toLowerCase(),
        role: payload.role,
        isActive: true,
        phone: payload.phone ?? '',
        telegramUserId: cleanTgId,
        telegramAuthorized: Boolean(cleanTgId) && payload.telegramAuthorized === true,
        createdAt: nowIso(),
        demoPassword: password,
      }

      if (isLive && db && auth) {
        // Buat user Firebase Auth pada app sekunder agar sesi Admin tidak terganti.
        let secondary: FirebaseApp
        try {
          secondary = getApp('secondary')
        } catch {
          secondary = initializeApp(firebaseConfig, 'secondary')
        }
        const secondaryAuth = getAuth(secondary)
        const cred = await createUserWithEmailAndPassword(
          secondaryAuth,
          emp.email,
          password,
        )
        emp.authUid = cred.user.uid
        emp.id = cred.user.uid
        delete emp.demoPassword
        await setDoc(
          doc(db, 'employees', emp.id),
          stripUndefinedDeep({
            ...emp,
            createdAt: serverTimestamp(),
          }),
        )
        await signOut(secondaryAuth).catch(() => undefined)
      } else {
        setEmployees((prev) => {
          const next = [...prev, emp]
          persistDemo({ employees: next })
          return next
        })
      }
      return emp
    },
    [isLive, employees, persistDemo],
  )

  const updateEmployee = useCallback(
    async (id: string, payload: Partial<Employee>) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat mengubah akun.')
      const sanitized: Partial<Employee> = {
        ...payload,
        ...(payload.telegramUserId !== undefined
          ? { telegramUserId: String(payload.telegramUserId).replace(/\D/g, '') }
          : {}),
      }
      if (sanitized.telegramUserId) {
        const conflict = employees.find(
          (e) => e.id !== id && e.telegramUserId === sanitized.telegramUserId,
        )
        if (conflict) {
          throw new Error(
            `1 Telegram ID hanya boleh untuk 1 karyawan. ID ini sudah terhubung ke "${conflict.name}".`,
          )
        }
      }
      if (sanitized.telegramUserId === '') {
        sanitized.telegramAuthorized = false
      }
      if (isLive && db) {
        const { demoPassword: _drop, ...rest } = sanitized
        await updateDoc(doc(db, 'employees', id), stripUndefinedDeep(rest))
      } else {
        setEmployees((prev) => {
          const next = prev.map((e) => (e.id === id ? { ...e, ...sanitized } : e))
          persistDemo({ employees: next })
          if (userRef.current?.id === id)
            setUser({ ...userRef.current, ...sanitized })
          return next
        })
      }
    },
    [isLive, employees, persistDemo],
  )

  const setEmployeeActive = useCallback(
    async (id: string, active: boolean) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat menonaktifkan akun.')
      if (id === u.id && !active) throw new Error('Anda tidak dapat menonaktifkan akun yang sedang login.')
      if (isLive && db) {
        await updateDoc(doc(db, 'employees', id), { isActive: active })
      } else {
        setEmployees((prev) => {
          const next = prev.map((e) => (e.id === id ? { ...e, isActive: active } : e))
          persistDemo({ employees: next })
          return next
        })
      }
    },
    [isLive, persistDemo],
  )

  const resetEmployeePassword = useCallback(
    async (employee: Employee, newPassword?: string): Promise<string> => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat mereset password.')
      const pwd = newPassword || 'operator123'
      if (isLive && auth) {
        await sendPasswordResetEmail(auth, employee.email)
        return `Tautan reset password Firebase telah dikirim ke ${employee.email}.`
      }
      // Mode demo: setel ulang password lokal
      setEmployees((prev) => {
        const next = prev.map((e) => (e.id === employee.id ? { ...e, demoPassword: pwd } : e))
        persistDemo({ employees: next })
        return next
      })
      return `Password ${employee.name} disetel ulang menjadi "${pwd}" (mode demo). Sampaikan password ini ke karyawan ybs.`
    },
    [isLive, persistDemo],
  )

  const requestPasswordReset = useCallback(
    async (email: string): Promise<string> => {
      const clean = email.trim().toLowerCase()
      if (!clean || !clean.includes('@')) {
        throw new Error('Masukkan alamat email akun yang valid.')
      }
      if (isLive && auth) {
        await sendPasswordResetEmail(auth, clean)
        return `Tautan reset password telah dikirim ke ${clean}. Periksa kotak masuk atau folder spam email Anda.`
      }
      return 'Mode Demo aktif: reset password dilakukan oleh Owner/Admin di menu Manajemen Akun.'
    },
    [isLive],
  )

  /* ---------- customer, harga, billing & WhatsApp ---------- */

  const writeBillingAudit = useCallback(
    async (entry: Omit<BillingAuditLog, 'id' | 'changedAt'>) => {
      const log: BillingAuditLog = { ...entry, id: uid('baudit'), changedAt: nowIso() }
      if (isLive && db) {
        await setDoc(
          doc(db, 'billing_audit_logs', log.id),
          stripUndefinedDeep({
            ...log,
            changedAt: serverTimestamp(),
          }),
        ).catch((err) => console.warn('[writeBillingAudit]', err))
      } else {
        setBillingAuditLogs((prev) => {
          const next = [log, ...prev]
          persistDemo({ billingAuditLogs: next })
          return next
        })
      }
      return log
    },
    [isLive, persistDemo],
  )

  const writePriceHistory = useCallback(
    async (entry: Omit<CustomerPriceHistory, 'id' | 'changedAt'>) => {
      const rec: CustomerPriceHistory = {
        ...entry,
        id: uid('cph'),
        changedAt: nowIso(),
      }
      if (isLive && db) {
        await setDoc(
          doc(db, 'customer_price_history', rec.id),
          stripUndefinedDeep({
            ...rec,
            changedAt: serverTimestamp(),
          }),
        ).catch((err) => console.warn('[writePriceHistory]', err))
      } else {
        setCustomerPriceHistory((prev) => {
          const next = [rec, ...prev]
          persistDemo({ customerPriceHistory: next })
          return next
        })
      }
      return rec
    },
    [isLive, persistDemo],
  )

  const createCustomer = useCallback(
    async (payload: {
      customerName: string
      type?: Customer['type']
      companyName?: string
      phone?: string
      address?: string
      notes?: string
      status?: 'active' | 'inactive'
      pricePer1000?: number | null
      effectiveDate?: string | null
    }): Promise<Customer> => {
      const cleanName = payload.customerName.trim()
      if (!cleanName) throw new Error('Nama customer wajib diisi.')
      const ts = nowIso()
      const id = isLive && db ? doc(collection(db, 'customers')).id : uid('cus')
      const validPrice = isValidCustomerPrice(payload.pricePer1000)
        ? Number(payload.pricePer1000)
        : null
      const effectiveDate = validPrice !== null ? (payload.effectiveDate || todayWibYmd()) : null
      const cust: Customer = {
        id,
        customerId: id,
        name: cleanName,
        customerName: cleanName,
        type: payload.type ?? 'external',
        company: (payload.companyName ?? '').trim(),
        companyName: (payload.companyName ?? '').trim(),
        phone: (payload.phone ?? '').trim(),
        address: (payload.address ?? '').trim(),
        notes: (payload.notes ?? '').trim(),
        status: payload.status ?? 'active',
        pricePer1000: validPrice,
        effectiveDate,
        ...(validPrice !== null && userRef.current
          ? { priceUpdatedAt: ts, priceUpdatedBy: userRef.current.id }
          : {}),
        createdAt: ts,
        updatedAt: ts,
      }
      if (isLive && db) {
        await setDoc(
          doc(db, 'customers', id),
          stripUndefinedDeep({
            ...cust,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            ...(validPrice !== null ? { priceUpdatedAt: serverTimestamp() } : {}),
          }),
        )
      } else {
        setCustomers((prev) => {
          const next = [...prev, cust]
          persistDemo({ customers: next })
          return next
        })
      }
      if (validPrice !== null && userRef.current && userRef.current.role === 'owner') {
        await writePriceHistory({
          customerId: id,
          customerName: cleanName,
          previousPricePer1000: null,
          newPricePer1000: validPrice,
          effectiveDate: effectiveDate ?? todayWibYmd(),
          changedBy: userRef.current.id,
          changedByName: userRef.current.name,
          note: 'Penetapan tarif awal customer',
        })
      }
      return cust
    },
    [isLive, persistDemo, writePriceHistory],
  )

  const addCustomer = useCallback(
    async (name: string, type: Customer['type']): Promise<Customer> => {
      // Tidak pernah membuat harga default secara otomatis (pricePer1000 tetap null)
      return createCustomer({ customerName: name, type, pricePer1000: null })
    },
    [createCustomer],
  )

  const updateCustomer = useCallback(
    async (
      id: string,
      payload: Partial<Customer> & { priceChangeNote?: string },
    ) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat mengubah data customer.')
      const current = customers.find((c) => c.id === id)
      if (!current) throw new Error('Customer tidak ditemukan.')
      const ts = nowIso()
      const nextName = (payload.customerName ?? payload.name ?? current.customerName ?? current.name).trim()
      const nextCompany = (payload.companyName ?? payload.company ?? current.companyName ?? '').trim()
      const nextPricePer1000 =
        payload.pricePer1000 !== undefined
          ? isValidCustomerPrice(payload.pricePer1000)
            ? Number(payload.pricePer1000)
            : null
          : current.pricePer1000 ?? null
      const nextEffectiveDate =
        payload.effectiveDate !== undefined
          ? payload.effectiveDate
          : nextPricePer1000 !== null
            ? current.effectiveDate ?? todayWibYmd()
            : null

      const priceChanged =
        payload.pricePer1000 !== undefined && nextPricePer1000 !== (current.pricePer1000 ?? null)
      const effectiveChanged =
        payload.effectiveDate !== undefined && nextEffectiveDate !== (current.effectiveDate ?? null)

      const patch: Partial<Customer> = {
        customerId: id,
        name: nextName,
        customerName: nextName,
        company: nextCompany,
        companyName: nextCompany,
        ...(payload.type !== undefined ? { type: payload.type } : {}),
        ...(payload.phone !== undefined ? { phone: payload.phone.trim() } : {}),
        ...(payload.address !== undefined ? { address: payload.address.trim() } : {}),
        ...(payload.notes !== undefined ? { notes: payload.notes.trim() } : {}),
        ...(payload.status !== undefined ? { status: payload.status } : {}),
        pricePer1000: nextPricePer1000,
        effectiveDate: nextEffectiveDate,
        ...(priceChanged || effectiveChanged
          ? { priceUpdatedAt: ts, priceUpdatedBy: u.id }
          : {}),
        updatedAt: ts,
      }

      if (isLive && db) {
        await updateDoc(
          doc(db, 'customers', id),
          stripUndefinedDeep({
            ...patch,
            updatedAt: serverTimestamp(),
            ...(priceChanged || effectiveChanged ? { priceUpdatedAt: serverTimestamp() } : {}),
          }),
        )
      } else {
        setCustomers((prev) => {
          const next = prev.map((c) => (c.id === id ? { ...c, ...patch } : c))
          persistDemo({ customers: next })
          return next
        })
      }

      if (priceChanged || effectiveChanged) {
        const effStr = nextEffectiveDate || todayWibYmd()
        await writePriceHistory({
          customerId: id,
          customerName: nextName,
          previousPricePer1000: current.pricePer1000 ?? null,
          newPricePer1000: nextPricePer1000,
          effectiveDate: effStr,
          changedBy: u.id,
          changedByName: u.name,
          note: payload.priceChangeNote || 'Pembaruan tarif per 1.000 lembar',
        })
        await writeBillingAudit({
          invoiceId: '-',
          periodKey: '-',
          customerId: id,
          customerName: nextName,
          action: 'customer_price_update',
          changedBy: u.id,
          changedByName: u.name,
          changedByRole: u.role,
          previousData: {
            pricePer1000: current.pricePer1000 ?? null,
            effectiveDate: current.effectiveDate ?? null,
          },
          updatedData: {
            pricePer1000: nextPricePer1000,
            effectiveDate: effStr,
          },
          note: 'Perubahan tarif master customer per 1.000 lembar (tidak mengubah invoice lama)',
        })
      }
    },
    [isLive, customers, persistDemo, writePriceHistory, writeBillingAudit],
  )

  const updateCustomerPrice = useCallback(
    async (
      id: string,
      pricePer1000: number | null,
      effectiveDate?: string | null,
      note?: string,
    ) => {
      if (pricePer1000 !== null && !isValidCustomerPrice(pricePer1000)) {
        throw new Error('Harga jasa pond per 1.000 lembar harus lebih besar dari 0 atau dikosongkan.')
      }
      await updateCustomer(id, {
        pricePer1000,
        effectiveDate: pricePer1000 !== null ? (effectiveDate || todayWibYmd()) : null,
        priceChangeNote: note,
      })
    },
    [updateCustomer],
  )

  const deleteCustomer = useCallback(
    async (id: string) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat menghapus customer.')
      const current = customers.find((c) => c.id === id)
      if (!current) throw new Error('Customer tidak ditemukan.')
      if (current.type === 'internal') {
        throw new Error('Customer internal HOMYPACK tidak dapat dihapus.')
      }
      if (isLive && db) {
        await deleteDoc(doc(db, 'customers', id))
      } else {
        setCustomers((prev) => {
          const next = prev.filter((c) => c.id !== id)
          persistDemo({ customers: next })
          return next
        })
      }
    },
    [isLive, customers, persistDemo],
  )

  const updateBillingSettings = useCallback(
    async (patch: Partial<BillingSettings>) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat mengubah aktivasi billing.')
      const prev = billingSettings
      const next: BillingSettings = {
        ...DEFAULT_BILLING_SETTINGS,
        ...prev,
        ...patch,
        scheduleDay: normalizeBillingScheduleDay(patch.scheduleDay ?? prev.scheduleDay),
        scheduleHourWib: normalizeBillingScheduleHourWib(
          patch.scheduleHourWib ?? prev.scheduleHourWib,
        ),
        id: 'global',
        updatedBy: u.id,
        updatedByName: u.name,
        updatedAt: nowIso(),
      }
      if (isLive && db) {
        await setDoc(
          doc(db, 'billing_settings', 'global'),
          stripUndefinedDeep({
            ...next,
            updatedAt: serverTimestamp(),
          }),
        )
      } else {
        setBillingSettings(next)
        persistDemo({ billingSettings: next })
      }
      await writeBillingAudit({
        invoiceId: 'billing_settings',
        periodKey: 'global',
        customerId: 'global',
        customerName: 'Pengaturan Sistem Billing',
        action: 'settings_update',
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        previousData: {
          enabled: prev.enabled,
          autoSendEnabled: prev.autoSendEnabled,
          scheduleDay: prev.scheduleDay,
          scheduleHourWib: prev.scheduleHourWib,
        },
        updatedData: {
          enabled: next.enabled,
          autoSendEnabled: next.autoSendEnabled,
          scheduleDay: next.scheduleDay,
          scheduleHourWib: next.scheduleHourWib,
        },
        note: 'Perubahan aktivasi atau jadwal pengingat Billing & WhatsApp Otomatis oleh Owner',
      })
    },
    [isLive, billingSettings, persistDemo, writeBillingAudit],
  )

  const generateWeeklyBilling = useCallback(
    async (
      periodStart: string,
      periodEnd: string,
      opts?: { regenerateNeedsReview?: boolean; onlyCustomerId?: string },
    ) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat membuat invoice mingguan.')

      const res = generateWeeklyInvoices({
        customers,
        productions,
        periodStart,
        periodEnd,
        existingInvoices: weeklyInvoices,
        actorId: u.id,
        actorName: u.name,
        actorRole: u.role,
        nowIso: nowIso(),
        regenerateNeedsReview: opts?.regenerateNeedsReview,
        onlyCustomerId: opts?.onlyCustomerId,
      })

      if (isLive && db) {
        const batch = writeBatch(db)
        for (const inv of res.upsertedInvoices) {
          batch.set(
            doc(db, 'weekly_invoices', inv.id),
            stripUndefinedDeep({
              ...inv,
              updatedAt: serverTimestamp(),
            }),
          )
        }
        for (const link of res.billedProductionLinks) {
          batch.update(doc(db, 'pond_productions', link.productionId), {
            billedInvoiceId: link.invoiceId,
            billedPeriodKey: link.periodKey,
            billedAt: serverTimestamp(),
          })
        }
        for (const notif of res.notifications) {
          batch.set(
            doc(db, 'admin_notifications', notif.id),
            stripUndefinedDeep({
              ...notif,
              createdAt: serverTimestamp(),
            }),
          )
        }
        for (const log of res.auditLogs) {
          batch.set(
            doc(db, 'billing_audit_logs', log.id),
            stripUndefinedDeep({
              ...log,
              changedAt: serverTimestamp(),
            }),
          )
        }
        await batch.commit()

        // Tandai notifikasi missing_price sebagai selesai jika invoice valid sudah dibuat ulang
        for (const inv of res.upsertedInvoices) {
          if (inv.hasValidPrice) {
            const notif = adminNotifications.find(
              (n) => n.periodKey === inv.periodKey && n.type === 'missing_price' && !n.resolved,
            )
            if (notif) {
              await updateDoc(doc(db, 'admin_notifications', notif.id), {
                resolved: true,
                resolvedAt: serverTimestamp(),
              }).catch(() => undefined)
            }
          }
        }
      } else {
        const upsertedMap = new Map(res.upsertedInvoices.map((i) => [i.id, i]))
        const nextInvoices = [
          ...res.upsertedInvoices,
          ...weeklyInvoices.filter((i) => !upsertedMap.has(i.id)),
        ]
        const linkMap = new Map(res.billedProductionLinks.map((l) => [l.productionId, l]))
        const nextProductions = productions.map((p) => {
          const l = linkMap.get(p.id)
          if (!l) return p
          return {
            ...p,
            billedInvoiceId: l.invoiceId,
            billedPeriodKey: l.periodKey,
            billedAt: nowIso(),
          }
        })
        const resolvedPeriodKeys = new Set(
          res.upsertedInvoices.filter((i) => i.hasValidPrice).map((i) => i.periodKey),
        )
        const notifMap = new Map(res.notifications.map((n) => [n.id, n]))
        const nextNotifs = [
          ...res.notifications,
          ...adminNotifications
            .filter((n) => !notifMap.has(n.id))
            .map((n) =>
              resolvedPeriodKeys.has(n.periodKey) && n.type === 'missing_price'
                ? { ...n, resolved: true, resolvedAt: nowIso() }
                : n,
            ),
        ]
        const nextBillingAudits = [...res.auditLogs, ...billingAuditLogs]

        setWeeklyInvoices(nextInvoices)
        setProductions(nextProductions)
        setAdminNotifications(nextNotifs)
        setBillingAuditLogs(nextBillingAudits)
        persistDemo({
          weeklyInvoices: nextInvoices,
          productions: nextProductions,
          adminNotifications: nextNotifs,
          billingAuditLogs: nextBillingAudits,
        })
      }

      return {
        createdOrUpdated: res.upsertedInvoices.length,
        skippedDuplicates: res.skippedExistingPeriodKeys.length,
        needsReviewCount: res.upsertedInvoices.filter((i) => i.needsReview).length,
      }
    },
    [
      isLive,
      customers,
      productions,
      weeklyInvoices,
      adminNotifications,
      billingAuditLogs,
      persistDemo,
    ],
  )

  const updateInvoicePaymentStatus = useCallback(
    async (
      invoiceId: string,
      payload: { paymentStatus: PaymentStatus; paidAmount?: number; paymentNote?: string },
    ) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat mengubah status pembayaran.')
      const current = weeklyInvoices.find((i) => i.id === invoiceId)
      if (!current) throw new Error('Invoice tidak ditemukan.')
      const ts = nowIso()
      const patch = {
        paymentStatus: payload.paymentStatus,
        ...(payload.paidAmount !== undefined ? { paidAmount: Number(payload.paidAmount) } : {}),
        ...(payload.paymentNote !== undefined ? { paymentNote: payload.paymentNote.trim() } : {}),
        paymentUpdatedAt: ts,
        updatedAt: ts,
        updatedBy: u.id,
      }
      if (isLive && db) {
        await updateDoc(
          doc(db, 'weekly_invoices', invoiceId),
          stripUndefinedDeep({
            ...patch,
            paymentUpdatedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        )
      } else {
        setWeeklyInvoices((prev) => {
          const next = prev.map((i) => (i.id === invoiceId ? { ...i, ...patch } : i))
          persistDemo({ weeklyInvoices: next })
          return next
        })
      }
      await writeBillingAudit({
        invoiceId: current.id,
        periodKey: current.periodKey,
        customerId: current.customerId,
        customerName: current.customerName,
        action: 'payment_update',
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        previousData: {
          paymentStatus: current.paymentStatus,
          paidAmount: current.paidAmount ?? null,
        },
        updatedData: {
          paymentStatus: patch.paymentStatus,
          paidAmount: patch.paidAmount ?? current.paidAmount ?? null,
        },
        note: `Status pembayaran diubah menjadi ${payload.paymentStatus}`,
      })
    },
    [isLive, weeklyInvoices, persistDemo, writeBillingAudit],
  )

  const updateWeeklyInvoice = useCallback(
    async (
      invoiceId: string,
      patch: EditableInvoicePatch,
      note?: string,
    ): Promise<WeeklyInvoice> => {
      const u = actor()
      if (u.role !== 'owner') {
        throw new Error('Hanya Owner/Admin yang dapat mengedit invoice.')
      }
      const current = weeklyInvoices.find((i) => i.id === invoiceId)
      if (!current) throw new Error('Invoice tidak ditemukan.')
      if (!patch.items || patch.items.length === 0) {
        throw new Error('Minimal harus ada 1 rincian pekerjaan pada invoice.')
      }

      const ts = nowIso()
      const updated = rebuildEditedInvoice(current, patch, u.id, ts)

      if (isLive && db) {
        const firestorePatch = stripUndefinedDeep({
          invoiceNumber: updated.invoiceNumber,
          customerName: updated.customerName,
          companyName: updated.companyName,
          customerPhone: updated.customerPhone,
          periodStart: updated.periodStart,
          periodEnd: updated.periodEnd,
          items: updated.items,
          totalJobs: updated.totalJobs,
          totalQuantity: updated.totalQuantity,
          totalOutput: updated.totalOutput,
          totalPondCount: updated.totalPondCount,
          totalBillingQuantity: updated.totalBillingQuantity,
          completedJobs: updated.completedJobs,
          processingJobs: updated.processingJobs,
          pendingJobs: updated.pendingJobs,
          cancelledJobs: updated.cancelledJobs,
          pricePer1000Snapshot: updated.pricePer1000Snapshot,
          hasValidPrice: updated.hasValidPrice,
          needsReview: updated.needsReview,
          reviewReason: updated.reviewReason ?? null,
          totalInvoice: updated.totalInvoice,
          whatsappMessage: updated.whatsappMessage,
          updatedAt: serverTimestamp(),
          updatedBy: u.id,
        })
        await updateDoc(doc(db, 'weekly_invoices', invoiceId), firestorePatch)
      } else {
        setWeeklyInvoices((prev) => {
          const next = prev.map((i) => (i.id === invoiceId ? updated : i))
          persistDemo({ weeklyInvoices: next })
          return next
        })
      }

      await writeBillingAudit({
        invoiceId: current.id,
        periodKey: current.periodKey,
        customerId: current.customerId,
        customerName: updated.customerName,
        action: 'update',
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        previousData: {
          invoiceNumber: current.invoiceNumber,
          totalJobs: current.totalJobs,
          totalPondCount: current.totalPondCount,
          pricePer1000Snapshot: current.pricePer1000Snapshot,
          totalInvoice: current.totalInvoice,
        },
        updatedData: {
          invoiceNumber: updated.invoiceNumber,
          totalJobs: updated.totalJobs,
          totalPondCount: updated.totalPondCount,
          pricePer1000Snapshot: updated.pricePer1000Snapshot,
          totalInvoice: updated.totalInvoice,
        },
        note: note?.trim() || 'Edit detail pekerjaan, jumlah LC, harga, atau total tagihan invoice',
      })

      return updated
    },
    [isLive, weeklyInvoices, persistDemo, writeBillingAudit],
  )

  const softDeleteWeeklyInvoice = useCallback(
    async (invoiceId: string, reason?: string) => {
      const u = actor()
      if (u.role !== 'owner') {
        throw new Error('Hanya Owner/Admin yang dapat menghapus invoice.')
      }
      const current = weeklyInvoices.find((i) => i.id === invoiceId)
      if (!current) throw new Error('Invoice tidak ditemukan.')
      if (current.deletedAt) throw new Error('Invoice ini sudah berada di arsip terhapus.')

      const ts = nowIso()
      const cleanReason = reason?.trim() || 'Dihapus oleh Owner/Admin'
      const patch = {
        deletedAt: ts,
        deletedBy: u.id,
        deletedByName: u.name,
        deleteReason: cleanReason,
        updatedAt: ts,
        updatedBy: u.id,
      }

      if (isLive && db) {
        await updateDoc(doc(db, 'weekly_invoices', invoiceId), {
          ...patch,
          deletedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      } else {
        setWeeklyInvoices((prev) => {
          const next = prev.map((i) => (i.id === invoiceId ? { ...i, ...patch } : i))
          persistDemo({ weeklyInvoices: next })
          return next
        })
      }

      await writeBillingAudit({
        invoiceId: current.id,
        periodKey: current.periodKey,
        customerId: current.customerId,
        customerName: current.customerName,
        action: 'soft_delete',
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        previousData: {
          invoiceNumber: current.invoiceNumber,
          totalInvoice: current.totalInvoice,
          deletedAt: null,
        },
        updatedData: {
          deletedAt: ts,
          deleteReason: cleanReason,
        },
        note: cleanReason,
      })
    },
    [isLive, weeklyInvoices, persistDemo, writeBillingAudit],
  )

  const restoreWeeklyInvoice = useCallback(
    async (invoiceId: string) => {
      const u = actor()
      if (u.role !== 'owner') {
        throw new Error('Hanya Owner/Admin yang dapat memulihkan invoice.')
      }
      const current = weeklyInvoices.find((i) => i.id === invoiceId)
      if (!current) throw new Error('Invoice tidak ditemukan.')

      const ts = nowIso()
      const patch = {
        deletedAt: null,
        deletedBy: null,
        deletedByName: null,
        deleteReason: null,
        updatedAt: ts,
        updatedBy: u.id,
      }

      if (isLive && db) {
        await updateDoc(doc(db, 'weekly_invoices', invoiceId), {
          ...patch,
          updatedAt: serverTimestamp(),
        })
      } else {
        setWeeklyInvoices((prev) => {
          const next = prev.map((i) => (i.id === invoiceId ? { ...i, ...patch } : i))
          persistDemo({ weeklyInvoices: next })
          return next
        })
      }

      await writeBillingAudit({
        invoiceId: current.id,
        periodKey: current.periodKey,
        customerId: current.customerId,
        customerName: current.customerName,
        action: 'restore',
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        previousData: { deletedAt: current.deletedAt ?? null },
        updatedData: { deletedAt: null },
        note: `Invoice ${current.invoiceNumber} dipulihkan dari arsip`,
      })
    },
    [isLive, weeklyInvoices, persistDemo, writeBillingAudit],
  )

  const callBillingWorker = useCallback(async <T,>(payload: Record<string, unknown>): Promise<T | null> => {
    const workerUrl = String(import.meta.env.VITE_BILLING_WORKER_URL ?? '')
      .trim()
      .replace(/\/+$/, '')
    if (!isLive || !workerUrl || !auth?.currentUser) return null
    const idToken = await auth.currentUser.getIdToken()
    let resp: Response
    try {
      resp = await fetch(`${workerUrl}/billing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(payload),
      })
    } catch (err) {
      const origin = typeof window !== 'undefined' ? window.location.origin : ''
      const rawMsg = err instanceof Error ? err.message : 'Network error'
      throw new Error(
        `Gagal terhubung ke Cloudflare Worker (${workerUrl}) dari ${origin || 'browser'}: ${rawMsg}. Pastikan jaringan/DNS tidak memblokir workers.dev.`,
      )
    }
    const data = (await resp.json()) as T & { error?: string }
    if (!resp.ok || data.error) {
      throw new Error(data.error || `Cloudflare Worker HTTP ${resp.status}`)
    }
    return data
  }, [isLive])

  const sendInvoiceWhatsapp = useCallback(
    async (
      invoiceId: string,
      opts?: {
        dryRun?: boolean
        isRetry?: boolean
        component?: InvoiceDeliveryComponent | 'all'
        forceResendAll?: boolean
      },
    ): Promise<{
      ok: boolean
      status: WhatsappLog['status']
      response: string
      deliveryComponents?: WeeklyInvoice['deliveryComponents']
      publicUrl?: string
    }> => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat mengirim WhatsApp invoice.')
      const inv = weeklyInvoices.find((i) => i.id === invoiceId)
      if (!inv) throw new Error('Invoice tidak ditemukan.')
      if (inv.needsReview || !inv.hasValidPrice) {
        throw new Error('Invoice membutuhkan pemeriksaan harga terlebih dahulu. Tidak boleh dikirim sebelum harga valid.')
      }

      const dryRun = opts?.dryRun ?? !isLive
      const phone = normalizePhoneForFonnte(inv.customerPhone)
      if (!phone) {
        throw new Error(`Nomor WhatsApp untuk ${inv.customerName} belum diisi di Master Customer Luar.`)
      }

      if (!dryRun && !billingSettings.enabled) {
        throw new Error('Sistem WhatsApp Billing masih nonaktif (enabled = false). Aktifkan terlebih dahulu oleh Owner.')
      }

      const ts = nowIso()

      if (!dryRun) {
        const workerRes = await callBillingWorker<{
          ok?: boolean
          status?: WhatsappLog['status']
          response?: string
          deliveryComponents?: WeeklyInvoice['deliveryComponents']
          publicUrl?: string
        }>({
          action: 'send_single',
          invoiceId: inv.id,
          isRetry: Boolean(opts?.isRetry),
          component: opts?.component,
          forceResendAll: Boolean(opts?.forceResendAll),
        })
        if (workerRes) {
          return {
            ok: Boolean(workerRes.ok),
            status: workerRes.status ?? (workerRes.ok ? 'sent' : 'failed'),
            response: workerRes.response ?? '',
            deliveryComponents: workerRes.deliveryComponents,
            publicUrl: workerRes.publicUrl,
          }
        }
      }

      if (isLive && !dryRun && functions) {
        const fn = httpsCallable<
          {
            action: string
            invoiceId: string
            isRetry?: boolean
            component?: InvoiceDeliveryComponent | 'all'
            forceResendAll?: boolean
          },
          {
            ok: boolean
            status: WhatsappLog['status']
            response: string
            deliveryComponents?: WeeklyInvoice['deliveryComponents']
            publicUrl?: string
          }
        >(functions, 'runWeeklyBillingManual')
        const result = await fn({
          action: 'send_single',
          invoiceId: inv.id,
          isRetry: Boolean(opts?.isRetry),
          component: opts?.component,
          forceResendAll: Boolean(opts?.forceResendAll),
        })
        return result.data
      }

      // Simulasi aman 3 komponen: Teks, PDF, Link Online (tidak mengirim WhatsApp sungguhan)
      const publicAccessToken = inv.publicAccessToken || generatePublicInvoiceToken()
      const components = createInitialDeliveryComponents(inv.deliveryComponents)
      const targetComps: InvoiceDeliveryComponent[] =
        opts?.component && opts.component !== 'all' ? [opts.component] : ['text', 'pdf', 'link']
      const publicUrl = buildPublicInvoiceUrl(
        typeof window !== 'undefined' ? window.location.origin : 'https://affiliate-kpi-7fc41.web.app',
        inv.id,
        publicAccessToken,
      )

      const simLogs: WhatsappLog[] = []
      for (const comp of targetComps) {
        const simResponse = JSON.stringify({
          status: true,
          simulation: true,
          component: comp,
          provider: 'fonnte',
          target: phone,
          detail: `Simulasi pengiriman ${comp.toUpperCase()} Fonnte berhasil (tidak mengirim pesan sungguhan)`,
        })
        components[comp] = { status: 'sent', sentAt: ts, error: null, apiResponse: simResponse }
        simLogs.push({
          id: uid('walog'),
          invoiceId: inv.id,
          periodKey: inv.periodKey,
          invoiceNumber: inv.invoiceNumber,
          customerId: inv.customerId,
          customerName: inv.customerName,
          phone,
          message:
            comp === 'text'
              ? inv.whatsappMessage
              : comp === 'pdf'
                ? `[PDF Invoice] ${inv.invoiceNumber}.pdf`
                : `Link Invoice Online: ${publicUrl}`,
          component: comp,
          provider: 'fonnte',
          status: 'sent',
          apiResponse: simResponse,
          isSimulation: true,
          triggeredBy: u.id,
          createdAt: ts,
        })
      }

      const combinedResponse = targetComps.map((c) => `${c.toUpperCase()}: sent (simulasi)`).join(' | ')
      const allSent = components.text.status === 'sent' && components.pdf.status === 'sent' && components.link.status === 'sent'

      // Status pengiriman WhatsApp TIDAK mengubah paymentStatus
      const invPatch: Partial<WeeklyInvoice> = {
        publicAccessToken,
        deliveryComponents: components,
        whatsappStatus: allSent ? 'sent' : 'waiting',
        whatsappSentAt: ts,
        lastApiResponse: combinedResponse,
        updatedAt: ts,
        updatedBy: u.id,
      }

      if (isLive && db) {
        const batch = writeBatch(db)
        for (const log of simLogs) {
          batch.set(doc(db, 'whatsapp_logs', log.id), {
            ...log,
            createdAt: serverTimestamp(),
          })
        }
        batch.update(doc(db, 'weekly_invoices', inv.id), {
          ...invPatch,
          whatsappSentAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
        await batch.commit()
      } else {
        setWhatsappLogs((prev) => {
          const next = [...simLogs, ...prev]
          persistDemo({ whatsappLogs: next })
          return next
        })
        setWeeklyInvoices((prev) => {
          const next = prev.map((i) => (i.id === inv.id ? { ...i, ...invPatch } : i))
          persistDemo({ weeklyInvoices: next })
          return next
        })
      }

      await writeBillingAudit({
        invoiceId: inv.id,
        periodKey: inv.periodKey,
        customerId: inv.customerId,
        customerName: inv.customerName,
        action: opts?.isRetry ? 'whatsapp_retry' : 'whatsapp_send',
        changedBy: u.id,
        changedByName: u.name,
        changedByRole: u.role,
        previousData: { whatsappStatus: inv.whatsappStatus },
        updatedData: { whatsappStatus: invPatch.whatsappStatus, deliveryComponents: components, isSimulation: true },
        note: opts?.isRetry
          ? `Simulasi retry komponen (${targetComps.join(', ')})`
          : `Simulasi pengiriman 3 komponen (${targetComps.join(', ')})`,
      })

      return {
        ok: true,
        status: (invPatch.whatsappStatus ?? 'sent') as WhatsappLog['status'],
        response: combinedResponse,
        deliveryComponents: components,
        publicUrl,
      }
    },
    [isLive, weeklyInvoices, billingSettings.enabled, persistDemo, writeBillingAudit, callBillingWorker],
  )

  const simulateBillingReminder = useCallback(
    async (periodStart: string, periodEnd: string): Promise<ScheduleSimulationResult> => {
      const u = actor()
      if (u.role !== 'owner') {
        throw new Error('Hanya Owner/Admin yang dapat menjalankan simulasi pengingat.')
      }
      const workerRes = await callBillingWorker<Omit<ScheduleSimulationResult, 'source'>>({
        action: 'simulate_schedule',
        periodStart,
        periodEnd,
      })
      if (workerRes) {
        return { ...workerRes, source: 'worker' }
      }

      // Fallback lokal saat mode demo atau VITE_BILLING_WORKER_URL belum terpasang
      const generated = generateWeeklyInvoices({
        customers,
        productions,
        periodStart,
        periodEnd,
        existingInvoices: [],
        actorId: u.id,
        actorName: u.name,
        actorRole: u.role,
        nowIso: nowIso(),
      })
      const existingByKey = new Map(weeklyInvoices.map((i) => [i.periodKey, i]))
      const wibMs = Date.now() + 7 * 3_600_000
      const wibDate = new Date(wibMs)
      const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
      const weekday = weekdays[wibDate.getUTCDay()]
      const hhmm = `${String(wibDate.getUTCHours()).padStart(2, '0')}:${String(wibDate.getUTCMinutes()).padStart(2, '0')}`
      const items = generated.upsertedInvoices.map((inv) => {
        const existing = existingByKey.get(inv.periodKey)
        const normalizedPhone = normalizePhoneForFonnte(inv.customerPhone)
        const existingStatus = existing?.deletedAt
          ? ('deleted' as const)
          : existing?.whatsappStatus ?? ('none' as const)
        let skipReason: string | null = null
        if (existing?.deletedAt) skipReason = 'Invoice berada di arsip terhapus'
        else if (inv.needsReview || !inv.hasValidPrice) skipReason = inv.reviewReason || 'Harga belum valid'
        else if (!normalizedPhone) skipReason = 'Nomor WhatsApp customer belum diisi'
        else if (existingStatus === 'sent') skipReason = 'Invoice periode ini sudah terkirim (anti-duplikasi)'
        return {
          customerId: inv.customerId,
          customerName: inv.customerName,
          phone: inv.customerPhone,
          normalizedPhone,
          invoiceNumber: inv.invoiceNumber,
          periodKey: inv.periodKey,
          totalJobs: inv.totalJobs,
          totalQuantity: inv.totalQuantity,
          totalPondCount: inv.totalPondCount,
          totalBillingQuantity: inv.totalBillingQuantity,
          totalInvoice: inv.totalInvoice,
          hasValidPrice: inv.hasValidPrice,
          needsReview: inv.needsReview,
          existingStatus,
          willSend: skipReason === null,
          skipReason,
          whatsappMessage: inv.whatsappMessage,
        }
      })
      return {
        source: 'local',
        checkedAtIso: nowIso(),
        serverTimeWib: `${todayWibYmd()} ${hhmm} WIB`,
        weekday,
        enabled: billingSettings.enabled,
        autoSendEnabled: billingSettings.autoSendEnabled,
        targetDay: billingSettings.scheduleDay,
        targetHhmm: billingSettings.scheduleHourWib,
        scheduleDue: false,
        scheduleReason: 'Simulasi dihitung dari data lokal.',
        periodStart,
        periodEnd,
        readyCount: items.filter((i) => i.willSend).length,
        alreadySentCount: items.filter((i) => i.existingStatus === 'sent').length,
        reviewCount: items.filter((i) => i.needsReview).length,
        items,
      }
    },
    [callBillingWorker, customers, productions, weeklyInvoices, billingSettings],
  )

  const sendTestReminderWhatsapp = useCallback(
    async (testPhone: string, periodStart: string, periodEnd: string) => {
      const u = actor()
      if (u.role !== 'owner') {
        throw new Error('Hanya Owner/Admin yang dapat mengirim uji pengingat WhatsApp.')
      }
      const workerRes = await callBillingWorker<{
        ok: boolean
        status: WhatsappLog['status']
        phone: string
        response: string
        messagePreview: string
      }>({
        action: 'test_reminder',
        testPhone,
        periodStart,
        periodEnd,
      })
      if (!workerRes) {
        throw new Error('Cloudflare Worker belum aktif atau sedang dalam mode demo.')
      }
      return workerRes
    },
    [callBillingWorker],
  )

  const runScheduledBillingNow = useCallback(
    async (periodStart: string, periodEnd: string) => {
      const u = actor()
      if (u.role !== 'owner') {
        throw new Error('Hanya Owner/Admin yang dapat menjalankan scheduler.')
      }
      const workerRes = await callBillingWorker<{
        skipped: boolean
        reason?: string
        createdOrUpdated?: number
        skippedDuplicates?: number
        sentResults?: Array<{ invoiceId: string; status: string; ok: boolean }>
      }>({
        action: 'run_scheduled',
        force: true,
        periodStart,
        periodEnd,
      })
      if (!workerRes) {
        throw new Error('Cloudflare Worker belum aktif atau sedang dalam mode demo.')
      }
      return workerRes
    },
    [callBillingWorker],
  )

  const resolveAdminNotification = useCallback(
    async (notificationId: string) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat menutup notifikasi.')
      const ts = nowIso()
      if (isLive && db) {
        await updateDoc(doc(db, 'admin_notifications', notificationId), {
          resolved: true,
          resolvedAt: serverTimestamp(),
        })
      } else {
        setAdminNotifications((prev) => {
          const next = prev.map((n) =>
            n.id === notificationId ? { ...n, resolved: true, resolvedAt: ts } : n,
          )
          persistDemo({ adminNotifications: next })
          return next
        })
      }
    },
    [isLive, persistDemo],
  )

  const saveTarget = useCallback(
    async (
      target: Omit<KpiTarget, 'id' | 'updatedBy' | 'updatedByName' | 'updatedAt'> & { id?: string },
    ) => {
      const u = actor()
      if (u.role !== 'owner') throw new Error('Hanya Owner/Admin yang dapat mengatur target KPI.')
      const existing = targets.find(
        (t) => t.scope === target.scope && t.period === target.period,
      )
      const rec: KpiTarget = {
        id: target.id ?? existing?.id ?? uid('target'),
        scope: target.scope,
        period: target.period,
        targetSheets: Number(target.targetSheets),
        targetActualOutput: Number(target.targetActualOutput),
        targetProductivityPerHour: Number(target.targetProductivityPerHour),
        maxRejectRate: Number(target.maxRejectRate),
        updatedBy: u.id,
        updatedByName: u.name,
        updatedAt: nowIso(),
      }
      if (isLive && db) {
        await setDoc(doc(db, 'kpi_targets', rec.id), {
          ...rec,
          updatedAt: serverTimestamp(),
        })
      } else {
        setTargets((prev) => {
          const without = prev.filter((t) => t.id !== rec.id && t.scope !== rec.scope)
          const next = [...without, rec]
          persistDemo({ targets: next })
          return next
        })
      }
    },
    [isLive, targets, persistDemo],
  )

  const resetDemo = useCallback(() => {
    if (isLive) return
    try {
      localStorage.removeItem(LS_DATA)
      localStorage.removeItem(LS_SESSION)
    } catch {
      /* abaikan */
    }
    const seed = buildSeed()
    demoRef.current = seed
    setEmployees(seed.employees)
    setCustomers(seed.customers)
    setCustomerPriceHistory(seed.customerPriceHistory)
    setProductions(seed.productions)
    setTargets(seed.targets)
    setAuditLogs(seed.auditLogs)
    setWeeklyInvoices(seed.weeklyInvoices)
    setWhatsappLogs(seed.whatsappLogs)
    setBillingSettings(seed.billingSettings)
    setBillingAuditLogs(seed.billingAuditLogs)
    setAdminNotifications(seed.adminNotifications)
    setHomypackCancelRequests(seed.homypackCancelRequests ?? [])
    setUser(null)
  }, [isLive])

  const value: AppState = useMemo(
    () => ({
      user,
      employees,
      customers,
      customerPriceHistory,
      productions,
      targets,
      auditLogs,
      weeklyInvoices,
      whatsappLogs,
      billingSettings,
      billingAuditLogs,
      adminNotifications,
      homypackCancelRequests,
      loading,
      mode: isLive ? 'firebase' : 'demo',
      login,
      loginWithGoogle,
      registerWithEmail,
      logout,
      loginAsDemo,
      createProduction,
      syncHomypackMarkUsed,
      reportHomypackError,
      syncHomypackCancelRequestsFromGroups,
      registerManualHomypackCancelRequest,
      approveHomypackCancelRequest,
      rejectHomypackCancelRequest,
      updateProduction,
      completeProduction,
      cancelProduction,
      deleteProduction,
      createEmployee,
      updateEmployee,
      setEmployeeActive,
      resetEmployeePassword,
      requestPasswordReset,
      addCustomer,
      createCustomer,
      updateCustomer,
      deleteCustomer,
      updateCustomerPrice,
      updateBillingSettings,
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
      saveTarget,
      resetDemo,
    }),
    [
      user, employees, customers, customerPriceHistory, productions, targets, auditLogs,
      weeklyInvoices, whatsappLogs, billingSettings, billingAuditLogs, adminNotifications, homypackCancelRequests,
      loading, isLive,
      login, loginWithGoogle, registerWithEmail, logout, loginAsDemo, createProduction,
      syncHomypackMarkUsed, reportHomypackError, syncHomypackCancelRequestsFromGroups,
      registerManualHomypackCancelRequest, approveHomypackCancelRequest,
      rejectHomypackCancelRequest, updateProduction,
      completeProduction, cancelProduction, deleteProduction, createEmployee,
      updateEmployee, setEmployeeActive, resetEmployeePassword, requestPasswordReset, addCustomer,
      createCustomer, updateCustomer, deleteCustomer, updateCustomerPrice,
      updateBillingSettings, generateWeeklyBilling, updateInvoicePaymentStatus,
      updateWeeklyInvoice, softDeleteWeeklyInvoice, restoreWeeklyInvoice,
      sendInvoiceWhatsapp, simulateBillingReminder, sendTestReminderWhatsapp,
      runScheduledBillingNow, resolveAdminNotification, saveTarget, resetDemo,
    ],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
