import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import {
  PERIOD_LABEL,
  filterByPeriod,
  fmtHours,
  fmtNum,
  fmtPct,
  summarize,
  summarizePerOperator,
  type PeriodPreset,
} from '../engine/kpi'
import {
  AlertBox,
  Avatar,
  DEFAULT_PAGE_SIZE,
  PageHeader,
  Pagination,
  ProgressBar,
  SectionHeader,
  StatCard,
  paginateItems,
} from '../components/ui'
import { isValidCustomerPrice } from '../engine/billing'
import {
  IconActivity,
  IconAlertTriangle,
  IconCalculator,
  IconGrid,
  IconLayers,
  IconPackage,
  IconUsers,
} from '../components/icons'

const PRESETS: PeriodPreset[] = ['today', 'last7', 'thisMonth', 'lastMonth', 'all']

export default function OwnerDashboard() {
  const { user, productions, employees, customers, weeklyInvoices, targets, mode, resetDemo } = useApp()
  const [preset, setPreset] = useState<PeriodPreset>('thisMonth')
  const [operatorPage, setOperatorPage] = useState(1)
  const [confirmReset, setConfirmReset] = useState(false)

  const missingPriceCustomers = useMemo(
    () =>
      customers.filter(
        (c) => c.type === 'external' && c.status !== 'inactive' && !isValidCustomerPrice(c.pricePer1000),
      ),
    [customers],
  )
  const reviewInvoicesCount = useMemo(
    () => weeklyInvoices.filter((i) => !i.deletedAt && i.needsReview).length,
    [weeklyInvoices],
  )

  const filtered = useMemo(() => filterByPeriod(productions, preset), [productions, preset])
  const activeOperators = employees.filter((e) => e.role === 'operator' && e.isActive).length
  const summary = useMemo(
    () => summarize(filtered, activeOperators),
    [filtered, activeOperators],
  )
  const perOperator = useMemo(
    () => summarizePerOperator(filtered, employees, targets),
    [filtered, employees, targets],
  )
  const chartScaleMax = Math.max(
    1,
    ...perOperator.map((r) => Math.max(r.totalActual, r.totalEstimated)),
  )

  if (!user) return null

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={user.role === 'owner' ? 'Panel Owner / Admin' : 'Panel Viewer (hanya lihat)'}
        title="Dashboard KPI Karyawan"
        description={
          <>
            Perbandingan produktivitas seluruh operator mesin pond berdasarkan data produksi aktual.
            Periode aktif: <b className="font-medium text-ink">{PERIOD_LABEL[preset]}</b>.
          </>
        }
        actions={
          <div className="no-print flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setPreset(p)
                  setOperatorPage(1)
                }}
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
        }
      />

      {mode === 'demo' && (
        <AlertBox tone="amber">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>
              <b>Mode Demo:</b> data tersimpan lokal di browser. Untuk produksi sungguhan, isi{' '}
              <code className="rounded bg-white/70 px-1 font-mono text-xs">.env</code> dengan config
              Firebase HOMYPACK lalu jalankan aplikasi pada mode live.
            </p>
            {user.role === 'owner' && (
              <button
                type="button"
                onClick={() => {
                  if (confirmReset) {
                    resetDemo()
                    setConfirmReset(false)
                  } else setConfirmReset(true)
                }}
                className="btn-secondary h-8 shrink-0 px-3 text-[13px]"
              >
                {confirmReset ? 'Klik lagi untuk reset' : 'Reset Data Demo'}
              </button>
            )}
          </div>
        </AlertBox>
      )}

      {(missingPriceCustomers.length > 0 || reviewInvoicesCount > 0) && (
        <AlertBox tone="rose">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>
              <b>Perhatian Billing Customer Luar:</b>{' '}
              {missingPriceCustomers.length > 0
                ? `${missingPriceCustomers.length} customer luar aktif belum memiliki harga jasa pond`
                : ''}
              {missingPriceCustomers.length > 0 && reviewInvoicesCount > 0 ? ' · ' : ''}
              {reviewInvoicesCount > 0 ? `${reviewInvoicesCount} invoice butuh pemeriksaan` : ''}.
            </p>
            <div className="flex gap-2">
              <Link to="/harga-jasa" className="btn-secondary h-8 px-3 text-[13px]">
                Atur Harga Customer
              </Link>
              <Link to="/billing" className="btn-primary h-8 px-3 text-[13px]">
                Buka Billing WA
              </Link>
            </div>
          </div>
        </AlertBox>
      )}

      {/* Baris KPI — gap 12px */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Total Operator"
          value={fmtNum(summary.operatorCount)}
          sub="Operator aktif mesin pond"
          icon={<IconUsers className="h-4 w-4" />}
          accent="brand"
        />
        <StatCard
          label="Total Pekerjaan"
          value={fmtNum(summary.totalJobs)}
          sub={`Periode ${PERIOD_LABEL[preset].toLowerCase()}`}
          icon={<IconLayers className="h-4 w-4" />}
          accent="sky"
        />
        <StatCard
          label="Total LC"
          value={`${fmtNum(summary.totalLC)} LC`}
          sub={`Dari ${fmtNum(summary.totalSheets)} lembar produksi`}
          icon={<IconGrid className="h-4 w-4" />}
          accent="brand"
        />
        <StatCard
          label="Total Estimasi Hasil"
          value={fmtNum(summary.totalEstimated)}
          sub="Lembar × Up"
          icon={<IconCalculator className="h-4 w-4" />}
          accent="brand"
        />
        <StatCard
          label="Total Hasil Aktual"
          value={fmtNum(summary.totalActual)}
          sub="Pcs tercatat operator"
          icon={<IconPackage className="h-4 w-4" />}
          accent="emerald"
        />
        <StatCard
          label="Total Reject"
          value={fmtNum(summary.totalReject)}
          sub={`Reject rate ${fmtPct(summary.rejectRate)}`}
          icon={<IconAlertTriangle className="h-4 w-4" />}
          accent="rose"
        />
        <StatCard
          label="Pekerjaan 1 Up"
          value={fmtNum(summary.jobs1Up)}
          sub="1 naik per lembar"
          icon={<IconActivity className="h-4 w-4" />}
          accent="sky"
        />
        <StatCard
          label="Pekerjaan 2 Up"
          value={fmtNum(summary.jobs2Up)}
          sub={`3 Up+: ${fmtNum(summary.jobs3UpPlus)} pekerjaan`}
          icon={<IconActivity className="h-4 w-4" />}
          accent="amber"
        />
      </div>

      {/* Insight ringkas */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="ui-surface p-5">
          <p className="text-[13px] font-medium text-ink-muted">Produktivitas Rata-rata</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {fmtNum(Math.round(summary.productivityPerHour))}{' '}
            <span className="text-sm font-normal text-ink-subtle">pcs / jam</span>
          </p>
          <p className="mt-1.5 text-[13px] text-ink-subtle">
            Total {fmtHours(summary.totalWorkHours)} jam produksi tercatat pada periode ini.
          </p>
        </div>
        <div className="ui-surface p-5">
          <p className="text-[13px] font-medium text-ink-muted">Rata-rata Up (terbobot lembar)</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {summary.avgUp.toFixed(2).replace('.', ',')}{' '}
            <span className="text-sm font-normal text-ink-subtle">Up / lembar</span>
          </p>
          <p className="mt-1.5 text-[13px] text-ink-subtle">
            Konteks kesulitan pekerjaan — pekerjaan 3–4 Up menghasilkan pcs lebih banyak per lembar.
          </p>
        </div>
        <div className="ui-surface p-5">
          <p className="text-[13px] font-medium text-ink-muted">Reject Rate Keseluruhan</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {fmtPct(summary.rejectRate)}
            <span className="ml-2 text-sm font-normal text-ink-subtle">reject ÷ aktual</span>
          </p>
          <p className="mt-1.5 text-[13px] text-ink-subtle">
            {fmtNum(summary.totalReject)} pcs reject dari {fmtNum(summary.totalActual)} pcs aktual.
          </p>
        </div>
      </div>

      {/* Grafik batang hasil per operator (menggunakan brand-500 sesuai visual-style.md) */}
      <div className="ui-surface p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <SectionHeader
            title="Hasil Aktual per Operator"
            description={`Periode ${PERIOD_LABEL[preset]} — batang terpanjang menunjukkan hasil tertinggi`}
          />
          <div className="flex gap-4 text-xs font-medium text-ink-muted">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-brand-500" />
              Hasil aktual
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-200" />
              Estimasi
            </span>
          </div>
        </div>

        {perOperator.length === 0 ? (
          <p className="py-8 text-center text-sm text-ink-subtle">
            Belum ada data produksi pada periode ini. Operator dapat mulai mencatat di menu Input Produksi.
          </p>
        ) : (
          <div className="space-y-3.5">
            {perOperator.map((r) => (
              <div
                key={r.employeeId}
                className="grid grid-cols-[120px_1fr_auto] items-center gap-3 sm:grid-cols-[180px_1fr_160px]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Avatar name={r.employeeName} size="sm" />
                  <span className="truncate text-sm font-medium text-ink">{r.employeeName}</span>
                </div>
                <div className="relative h-2.5 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-slate-200"
                    style={{ width: `${(r.totalEstimated / chartScaleMax) * 100}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-brand-500"
                    style={{ width: `${(r.totalActual / chartScaleMax) * 100}%` }}
                  />
                </div>
                <p className="text-right text-sm tabular-nums">
                  <span className="font-semibold text-ink">{fmtNum(r.totalActual)}</span>{' '}
                  <span className="text-xs text-ink-subtle">/ {fmtNum(r.totalEstimated)} pcs</span>
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tabel perbandingan produktivitas (.ui-table) */}
      <div className="ui-surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <SectionHeader
            title="Perbandingan Produktivitas Operator"
            description={`Diurutkan dari hasil aktual terbesar · periode ${PERIOD_LABEL[preset]}`}
          />
          <Link to="/laporan" className="btn-secondary no-print h-8 px-3 text-[13px]">
            Buka Laporan Kinerja
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="ui-table min-w-[880px]">
            <thead>
              <tr>
                <th>Operator</th>
                <th className="text-right">Pekerjaan</th>
                <th className="text-right">Total Lembar</th>
                <th className="text-right">Total LC</th>
                <th className="text-right">Estimasi</th>
                <th className="text-right">Total Hasil</th>
                <th className="text-right">Reject</th>
                <th className="text-right">Prod./Jam</th>
                <th className="text-right">Rata2 Up</th>
                <th className="w-48">Pencapaian Target</th>
              </tr>
            </thead>
            <tbody>
              {perOperator.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-ink-subtle">
                    Tidak ada data pada periode ini.
                  </td>
                </tr>
              )}
              {paginateItems(perOperator, operatorPage, DEFAULT_PAGE_SIZE).pageItems.map((r) => (
                <tr key={r.employeeId}>
                  <td>
                    <div className="flex items-center gap-2.5">
                      <Avatar name={r.employeeName} size="sm" />
                      <div>
                        <p className="font-medium text-ink">{r.employeeName}</p>
                        <p className="text-xs text-ink-subtle">
                          {r.isActive ? 'Aktif' : 'Nonaktif'} · 1Up:{r.jobs1Up} 2Up:{r.jobs2Up} 3Up+:{r.jobs3UpPlus}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="text-right font-medium">{fmtNum(r.totalJobs)}</td>
                  <td className="text-right">{fmtNum(r.totalSheets)}</td>
                  <td className="text-right font-medium text-brand-700">{fmtNum(r.totalLC)} LC</td>
                  <td className="text-right text-ink-subtle">{fmtNum(r.totalEstimated)}</td>
                  <td className="text-right font-semibold text-ink">{fmtNum(r.totalActual)}</td>
                  <td className="text-right">
                    {fmtNum(r.totalReject)}{' '}
                    <span className={`text-xs font-medium ${r.rejectRate > 3 ? 'text-rose-700' : 'text-ink-subtle'}`}>
                      ({fmtPct(r.rejectRate)})
                    </span>
                  </td>
                  <td className="text-right">{fmtNum(Math.round(r.productivityPerHour))} pcs</td>
                  <td className="text-right">{r.avgUp.toFixed(2).replace('.', ',')}</td>
                  <td>
                    {r.achievementPct !== null && r.target ? (
                      <div>
                        <div className="mb-1 flex justify-between text-xs font-medium text-ink-muted">
                          <span>{fmtNum(r.totalActual)} / {fmtNum(r.target.targetActualOutput)} pcs</span>
                          <span className="text-brand-700">{r.achievementPct.toFixed(0)}%</span>
                        </div>
                        <ProgressBar pct={r.achievementPct} />
                      </div>
                    ) : (
                      <span className="text-xs text-ink-subtle">Target belum diatur</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Pagination
          page={operatorPage}
          totalItems={perOperator.length}
          pageSize={DEFAULT_PAGE_SIZE}
          onPageChange={setOperatorPage}
        />

        <p className="border-t border-line px-5 py-3 text-[13px] leading-relaxed text-ink-subtle">
          <b>Keadilan evaluasi:</b> jangan bandingkan hasil pcs mentah antar-operator — cek kolom
          rata-rata Up, jam kerja, dan produktivitas per jamnya. Pekerjaan 4 Up menghasilkan pcs lebih
          banyak daripada 1 Up untuk jumlah lembar yang sama.
        </p>
      </div>
    </div>
  )
}
