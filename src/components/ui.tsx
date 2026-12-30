import type { ReactNode } from 'react'
import {
  PAYMENT_STATUS_LABEL,
  STATUS_LABEL,
  WHATSAPP_STATUS_LABEL,
  type PaymentStatus,
  type ProductionStatus,
  type Role,
  type WhatsappStatus,
} from '../engine/types'
import {
  IconActivity,
  IconAlertTriangle,
  IconCalculator,
  IconCheckCircle,
  IconFolder,
  IconGrid,
  IconLayers,
  IconMessage,
  IconPackage,
  IconReceipt,
  IconUsers,
  IconWallet,
  IconX,
} from './icons'

/* ---------- Kartu halaman & header ---------- */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string
  title: string
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-xs font-medium text-brand-700">{eyebrow}</p>
        )}
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-desc max-w-2xl">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function SectionHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h2 className="section-title">{title}</h2>
        {description && <p className="section-desc">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/* ---------- Kartu statistik (mengikuti KpiCard di visual-style & dimensions) ---------- */
function renderStatIcon(icon: ReactNode): ReactNode {
  if (typeof icon !== 'string') return icon
  switch (icon) {
    case '👥':
      return <IconUsers className="h-4 w-4" />
    case '🗂️':
      return <IconLayers className="h-4 w-4" />
    case '▦':
      return <IconGrid className="h-4 w-4" />
    case '🧮':
      return <IconCalculator className="h-4 w-4" />
    case '📦':
      return <IconPackage className="h-4 w-4" />
    case '⚡':
      return <IconActivity className="h-4 w-4" />
    case '♻️':
    case '⚠️':
      return <IconAlertTriangle className="h-4 w-4" />
    case '💳':
      return <IconWallet className="h-4 w-4" />
    case '💬':
      return <IconMessage className="h-4 w-4" />
    case '✅':
      return <IconCheckCircle className="h-4 w-4" />
    case '🧾':
      return <IconReceipt className="h-4 w-4" />
    default:
      return <IconGrid className="h-4 w-4" />
  }
}

export function StatCard({
  label,
  value,
  sub,
  icon,
  accent = 'brand',
}: {
  label: string
  value: ReactNode
  sub?: string
  icon?: ReactNode
  accent?: 'emerald' | 'navy' | 'brand' | 'amber' | 'red' | 'rose' | 'sky' | 'violet'
}) {
  const iconTone: Record<string, string> = {
    emerald: 'bg-emerald-50 text-emerald-700',
    navy: 'bg-brand-50 text-brand-700',
    brand: 'bg-brand-50 text-brand-700',
    violet: 'bg-brand-50 text-brand-700',
    amber: 'bg-amber-50 text-amber-600',
    red: 'bg-rose-50 text-rose-600',
    rose: 'bg-rose-50 text-rose-600',
    sky: 'bg-sky-50 text-sky-700',
  }

  return (
    <div className="ui-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="truncate text-[13px] font-medium text-ink-muted">{label}</p>
        {icon && (
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconTone[accent] ?? iconTone.brand}`}
          >
            {renderStatIcon(icon)}
          </div>
        )}
      </div>
      <p className="mt-2 truncate text-[26px] font-semibold leading-[26px] tracking-tight text-ink tabular-nums">
        {value}
      </p>
      {sub && <p className="mt-2 truncate text-[13px] text-ink-subtle">{sub}</p>}
    </div>
  )
}

/* ---------- Badge standar (radius 6px, tinggi 20px, 12px font-medium) ---------- */
export type BadgeTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info'

export function Badge({
  tone = 'neutral',
  dotColor,
  children,
}: {
  tone?: BadgeTone
  dotColor?: string
  children: ReactNode
}) {
  const toneCls: Record<BadgeTone, string> = {
    neutral: 'bg-slate-100 text-slate-700',
    brand: 'bg-brand-50 text-brand-700',
    success: 'bg-emerald-50 text-emerald-700',
    warning: 'bg-amber-50 text-amber-800',
    danger: 'bg-rose-50 text-rose-700',
    info: 'bg-sky-50 text-sky-700',
  }

  return (
    <span
      className={`inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium leading-4 ${toneCls[tone]}`}
    >
      {dotColor && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />}
      {children}
    </span>
  )
}

export function StatusBadge({ status }: { status: ProductionStatus }) {
  const toneMap: Record<ProductionStatus, BadgeTone> = {
    pending: 'neutral',
    in_progress: 'neutral',
    completed: 'success',
    cancelled: 'danger',
  }
  const dot: Record<ProductionStatus, string> = {
    pending: 'bg-slate-400',
    in_progress: 'bg-amber-500',
    completed: 'bg-emerald-500',
    cancelled: 'bg-rose-500',
  }
  return (
    <Badge tone={toneMap[status]} dotColor={dot[status]}>
      {STATUS_LABEL[status]}
    </Badge>
  )
}

export function PaymentBadge({ status }: { status: PaymentStatus }) {
  const toneMap: Record<PaymentStatus, BadgeTone> = {
    unpaid: 'danger',
    dp: 'warning',
    paid: 'success',
  }
  return <Badge tone={toneMap[status]}>{PAYMENT_STATUS_LABEL[status]}</Badge>
}

export function WhatsappBadge({ status }: { status: WhatsappStatus }) {
  const toneMap: Record<WhatsappStatus, BadgeTone> = {
    waiting: 'neutral',
    sent: 'success',
    failed: 'danger',
  }
  return <Badge tone={toneMap[status]}>{WHATSAPP_STATUS_LABEL[status]}</Badge>
}

export function RoleBadge({ role }: { role: Role }) {
  const toneMap: Record<Role, BadgeTone> = {
    owner: 'brand',
    operator: 'success',
    viewer: 'neutral',
  }
  const label: Record<Role, string> = {
    owner: 'Owner / Admin',
    operator: 'Operator',
    viewer: 'Viewer',
  }
  return <Badge tone={toneMap[role]}>{label[role]}</Badge>
}

export function TypeBadge({ type }: { type: 'internal' | 'external' }) {
  return type === 'internal' ? (
    <Badge tone="info">Internal</Badge>
  ) : (
    <Badge tone="brand">Eksternal</Badge>
  )
}

/* ---------- Modal (radius 16px, dari atas layar, overlay 40%, shadow-overlay) ---------- */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  wide = false,
  size,
}: {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  children: ReactNode
  wide?: boolean
  size?: 'md' | 'lg' | 'wide' | 'xl'
}) {
  if (!open) return null
  const widthCls =
    size === 'xl'
      ? 'max-w-4xl'
      : size === 'wide' || wide
        ? 'max-w-3xl'
        : size === 'md'
          ? 'max-w-md'
          : 'max-w-lg'
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto px-4 pb-6 pt-6 sm:px-6 sm:pt-10">
      <div
        className="fixed inset-0 bg-slate-950/40"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`ui-enter relative z-10 w-full rounded-2xl border border-transparent bg-surface shadow-overlay ${widthCls}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold leading-6 text-ink">{title}</h3>
            {subtitle && (
              <p className="mt-0.5 text-[13px] leading-[19.5px] text-ink-subtle">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition duration-150 hover:bg-slate-100 hover:text-ink"
            aria-label="Tutup"
          >
            <IconX className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-5">{children}</div>
      </div>
    </div>
  )
}

/* ---------- Avatar inisial ---------- */
export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const initials = name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
  const cls =
    size === 'lg'
      ? 'h-10 w-10 text-sm'
      : size === 'sm'
        ? 'h-7 w-7 text-[11px]'
        : 'h-8 w-8 text-xs'
  return (
    <div
      className={`flex ${cls} shrink-0 items-center justify-center rounded-full bg-brand-600 font-semibold text-white`}
    >
      {initials}
    </div>
  )
}

/* ---------- Progress pencapaian target ---------- */
export function ProgressBar({ pct, dangerBelow }: { pct: number; dangerBelow?: number }) {
  const capped = Math.max(0, Math.min(100, pct))
  const color =
    dangerBelow !== undefined && pct < dangerBelow
      ? 'bg-rose-500'
      : pct >= 100
        ? 'bg-emerald-500'
        : 'bg-brand-500'
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
      <div
        className={`h-full rounded-full transition-all duration-300 ease-out ${color}`}
        style={{ width: `${capped}%` }}
      />
    </div>
  )
}

/* ---------- Banner peringatan / info ---------- */
export function AlertBox({
  tone = 'sky',
  children,
}: {
  tone?: 'sky' | 'amber' | 'red' | 'rose' | 'emerald'
  children: ReactNode
}) {
  const cls: Record<string, string> = {
    sky: 'bg-sky-50 text-sky-700',
    amber: 'bg-amber-50 text-amber-800',
    red: 'bg-rose-50 text-rose-700',
    rose: 'bg-rose-50 text-rose-700',
    emerald: 'bg-emerald-50 text-emerald-800',
  }
  return (
    <div className={`rounded-lg px-3 py-2.5 text-sm leading-relaxed ${cls[tone] ?? cls.sky}`}>
      {children}
    </div>
  )
}

/* ---------- Empty state (wadah 40px abu-abu, ikon 20px, 14px medium + 13px subtle) ---------- */
export function EmptyState({
  icon,
  title,
  desc,
}: {
  icon?: ReactNode
  title: string
  desc?: string
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-ink-muted">
        {icon && typeof icon !== 'string' ? icon : <IconFolder className="h-5 w-5" />}
      </div>
      <p className="mt-3 text-sm font-medium text-ink">{title}</p>
      {desc && <p className="mt-1 max-w-sm text-[13px] leading-[19.5px] text-ink-subtle">{desc}</p>}
    </div>
  )
}

/* ---------- Pagination (maks. 10 baris per halaman) ---------- */
export const DEFAULT_PAGE_SIZE = 10

export function paginateItems<T>(items: T[], page: number, pageSize = DEFAULT_PAGE_SIZE) {
  const safeSize = Math.max(1, pageSize)
  const totalItems = items.length
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize))
  const safePage = Math.max(1, Math.min(page, totalPages))
  const start = (safePage - 1) * safeSize
  const pageItems = items.slice(start, start + safeSize)
  return {
    pageItems,
    safePage,
    totalPages,
    totalItems,
    startIndex: totalItems === 0 ? 0 : start + 1,
    endIndex: Math.min(totalItems, start + pageItems.length),
  }
}

function buildPageTokens(safePage: number, totalPages: number): Array<number | 'dots'> {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1)
  const tokens: Array<number | 'dots'> = [1]
  const winStart = Math.max(2, safePage - 1)
  const winEnd = Math.min(totalPages - 1, safePage + 1)
  if (winStart > 2) tokens.push('dots')
  for (let p = winStart; p <= winEnd; p += 1) tokens.push(p)
  if (winEnd < totalPages - 1) tokens.push('dots')
  tokens.push(totalPages)
  return tokens
}

export function Pagination({
  page,
  totalItems,
  pageSize = DEFAULT_PAGE_SIZE,
  onPageChange,
  className = '',
}: {
  page: number
  totalItems: number
  pageSize?: number
  onPageChange: (page: number) => void
  className?: string
}) {
  if (totalItems <= 0) return null
  const safeSize = Math.max(1, pageSize)
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize))
  const safePage = Math.max(1, Math.min(page, totalPages))
  const start = (safePage - 1) * safeSize + 1
  const end = Math.min(totalItems, safePage * safeSize)
  const tokens = buildPageTokens(safePage, totalPages)

  return (
    <div
      className={`no-print flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 ${className}`}
    >
      <p className="text-[13px] text-ink-subtle tabular-nums">
        Menampilkan <b className="font-medium text-ink">{start}–{end}</b> dari{' '}
        <b className="font-medium text-ink">{totalItems}</b> data · Halaman{' '}
        <b className="font-medium text-ink">{safePage}</b> / {totalPages}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="btn-secondary h-8 px-3 text-[13px]"
        >
          Sebelumnya
        </button>
        {tokens.map((tok, i) =>
          tok === 'dots' ? (
            <span key={`dots-${i}`} className="px-1 text-xs text-ink-subtle">
              …
            </span>
          ) : (
            <button
              key={tok}
              type="button"
              onClick={() => onPageChange(tok)}
              className={`h-8 min-w-8 rounded-lg px-2 text-[13px] font-medium transition ${
                safePage === tok
                  ? 'bg-brand-600 text-white'
                  : 'text-ink-muted hover:bg-slate-100 hover:text-ink'
              }`}
            >
              {tok}
            </button>
          ),
        )}
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="btn-secondary h-8 px-3 text-[13px]"
        >
          Selanjutnya
        </button>
      </div>
    </div>
  )
}
