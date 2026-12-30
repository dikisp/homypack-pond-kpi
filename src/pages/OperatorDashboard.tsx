import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import {
  effectiveActual,
  effectiveTotalLC,
  filterByPeriod,
  fmtDateTime,
  fmtNum,
  fmtPct,
  isToday,
  summarize,
} from '../engine/kpi'
import {
  AlertBox,
  Avatar,
  Badge,
  EmptyState,
  PageHeader,
  ProgressBar,
  SectionHeader,
  StatCard,
  StatusBadge,
  TypeBadge,
} from '../components/ui'
import {
  IconAlertTriangle,
  IconGrid,
  IconLayers,
  IconPackage,
  IconPlus,
} from '../components/icons'

export default function OperatorDashboard() {
  const { user, productions, targets } = useApp()

  const data = useMemo(() => {
    if (!user) return null
    const own = productions
      .filter((p) => p.employeeId === user.id)
      .sort((a, b) => b.startTime.localeCompare(a.startTime))
    const todayOwn = own.filter((p) => isToday(p.startTime))
    const todaySummary = summarize(todayOwn, 1)
    const monthSummary = summarize(filterByPeriod(own, 'thisMonth'), 1)
    const myTarget =
      targets.find((t) => t.scope === user.id) ?? targets.find((t) => t.scope === 'global')
    const inProgress = own.filter((p) => p.status === 'in_progress')
    return { own, todayOwn, todaySummary, monthSummary, myTarget, inProgress }
  }, [user, productions, targets])

  if (!user || !data) return null
  const { own, todaySummary, monthSummary, myTarget, inProgress } = data

  const targetActualPct = myTarget?.targetActualOutput
    ? (todaySummary.totalActual / myTarget.targetActualOutput) * 100
    : null
  const targetSheetsPct = myTarget?.targetSheets
    ? (todaySummary.totalSheets / myTarget.targetSheets) * 100
    : null
  const rejectRateToday =
    todaySummary.totalActual > 0
      ? (todaySummary.totalReject / todaySummary.totalActual) * 100
      : 0

  return (
    <div className="space-y-5">
      <div className="ui-surface p-5">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={user.name} size="lg" />
          <div className="min-w-0 flex-1">
            <PageHeader
              eyebrow="Dashboard Saya"
              title={`Halo, ${user.name.split(' ')[0]}`}
              description="Ringkasan produksi pond Anda hari ini. Seluruh data di halaman ini khusus milik Anda."
            />
          </div>
          <Link to="/input" className="btn-primary">
            <IconPlus className="h-4 w-4" />
            Input Produksi Baru
          </Link>
        </div>
      </div>

      {inProgress.length > 0 && (
        <AlertBox tone="amber">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>
              <b>{inProgress.length} pekerjaan masih Sedang Dikerjakan.</b> Selesaikan dari Riwayat
              Produksi agar jam selesai dan hasil aktualnya tercatat.
            </p>
            <Link to="/riwayat?status=in_progress" className="btn-secondary h-8 px-3 text-[13px]">
              Lihat &amp; Selesaikan
            </Link>
          </div>
        </AlertBox>
      )}

      {/* Statistik hari ini */}
      <div className="space-y-3">
        <h2 className="section-title">Pencapaian Hari Ini</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Pekerjaan Hari Ini"
            value={fmtNum(todaySummary.totalJobs)}
            sub={`${inProgress.length} sedang dikerjakan`}
            icon={<IconLayers className="h-4 w-4" />}
            accent="brand"
          />
          <StatCard
            label="Total LC Hari Ini"
            value={`${fmtNum(todaySummary.totalLC)} LC`}
            sub={`Dari ${fmtNum(todaySummary.totalSheets)} lembar hari ini`}
            icon={<IconGrid className="h-4 w-4" />}
            accent="sky"
          />
          <StatCard
            label="Hasil Produksi"
            value={fmtNum(todaySummary.totalActual)}
            sub={`Dari estimasi ${fmtNum(todaySummary.totalEstimated)} pcs`}
            icon={<IconPackage className="h-4 w-4" />}
            accent="emerald"
          />
          <StatCard
            label="Reject / Rusak"
            value={fmtNum(todaySummary.totalReject)}
            sub={`Reject rate ${fmtPct(rejectRateToday)} hari ini`}
            icon={<IconAlertTriangle className="h-4 w-4" />}
            accent="rose"
          />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        {/* Target KPI pribadi */}
        <div className="ui-surface p-5 lg:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="section-title">Target KPI Saya</h3>
            <Badge tone="neutral">
              {myTarget ? `Harian · ${myTarget.updatedByName}` : 'Belum diatur'}
            </Badge>
          </div>

          {myTarget ? (
            <div className="mt-4 space-y-4">
              <div>
                <div className="mb-1.5 flex items-baseline justify-between text-sm">
                  <span className="font-medium text-ink">Hasil aktual</span>
                  <span className="text-ink-muted tabular-nums">
                    <b className="font-semibold text-ink">{fmtNum(todaySummary.totalActual)}</b> /{' '}
                    {fmtNum(myTarget.targetActualOutput)} pcs
                    {targetActualPct !== null && (
                      <span className="ml-1.5 font-medium text-brand-700">
                        {targetActualPct.toFixed(0)}%
                      </span>
                    )}
                  </span>
                </div>
                <ProgressBar pct={targetActualPct ?? 0} />
              </div>

              <div>
                <div className="mb-1.5 flex items-baseline justify-between text-sm">
                  <span className="font-medium text-ink">Total lembar pond</span>
                  <span className="text-ink-muted tabular-nums">
                    <b className="font-semibold text-ink">{fmtNum(todaySummary.totalSheets)}</b> /{' '}
                    {fmtNum(myTarget.targetSheets)} lembar
                    {targetSheetsPct !== null && (
                      <span className="ml-1.5 font-medium text-brand-700">
                        {targetSheetsPct.toFixed(0)}%
                      </span>
                    )}
                  </span>
                </div>
                <ProgressBar pct={targetSheetsPct ?? 0} />
              </div>

              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="rounded-lg bg-surface-muted p-3">
                  <p className="text-xs font-medium text-ink-muted">Target prod./jam</p>
                  <p className="mt-1 text-base font-semibold text-ink tabular-nums">
                    {fmtNum(myTarget.targetProductivityPerHour)}{' '}
                    <span className="text-xs font-normal text-ink-subtle">pcs/jam</span>
                  </p>
                  <p className="mt-0.5 text-xs text-ink-subtle">
                    Anda: {fmtNum(monthSummary.productivityPerHour)} pcs/jam
                  </p>
                </div>
                <div className="rounded-lg bg-surface-muted p-3">
                  <p className="text-xs font-medium text-ink-muted">Batas reject rate</p>
                  <p className="mt-1 text-base font-semibold text-ink tabular-nums">
                    maks. {fmtPct(myTarget.maxRejectRate)}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-subtle">
                    Anda: {fmtPct(rejectRateToday)} hari ini
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <p className="mt-4 text-[13px] leading-[19.5px] text-ink-subtle">
              Owner belum menetapkan target angka KPI. Tetap catat pekerjaan dengan jumlah Up dan
              waktu pengerjaan yang akurat.
            </p>
          )}

          <div className="mt-5 border-t border-line pt-4">
            <p className="text-xs font-medium text-ink-muted">Ringkasan bulan ini</p>
            <div className="mt-2 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              {[
                { l: 'Pekerjaan', v: fmtNum(monthSummary.totalJobs) },
                { l: 'Lembar', v: fmtNum(monthSummary.totalSheets) },
                { l: 'Total LC', v: fmtNum(monthSummary.totalLC) },
                { l: 'Hasil aktual', v: fmtNum(monthSummary.totalActual) },
              ].map((s) => (
                <div key={s.l} className="rounded-lg bg-surface-muted py-2.5">
                  <p className="text-base font-semibold text-ink tabular-nums">{s.v}</p>
                  <p className="text-xs text-ink-subtle">{s.l}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Riwayat terbaru */}
        <div className="ui-surface p-5 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between gap-2">
            <SectionHeader title="Riwayat Pekerjaan Terbaru" />
            <Link to="/riwayat" className="text-[13px] font-medium text-brand-700 hover:underline">
              Lihat semua
            </Link>
          </div>

          {own.length === 0 ? (
            <div>
              <EmptyState
                title="Belum ada pekerjaan tercatat"
                desc="Mulai pekerjaan pond pertama Anda — jam mulai akan tercatat otomatis."
              />
              <div className="pb-4 text-center">
                <Link to="/input" className="btn-primary">
                  Mulai Pekerjaan
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {own.slice(0, 6).map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-medium text-ink">{p.productName}</p>
                      <TypeBadge type={p.customerType} />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-ink-subtle">
                      {p.customerName} · {p.topLength}×{p.topWidth} / {p.bottomLength}×{p.bottomWidth} cm ·{' '}
                      {p.upCount} Up · {fmtNum(p.sheetQuantity)} lembar ·{' '}
                      <b className="font-medium text-brand-700">{fmtNum(effectiveTotalLC(p))} LC</b>
                    </p>
                  </div>
                  <div className="text-right tabular-nums">
                    <p className="text-sm font-semibold text-ink">
                      {fmtNum(effectiveActual(p))} <span className="text-xs font-normal text-ink-subtle">pcs</span>
                    </p>
                    <p className="text-xs text-ink-subtle">{fmtDateTime(p.startTime)}</p>
                  </div>
                  <StatusBadge status={p.status} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
