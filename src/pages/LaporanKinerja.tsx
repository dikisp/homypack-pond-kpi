import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import {
  PERIOD_LABEL,
  filterByPeriod,
  fmtDateTime,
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
  Badge,
  DEFAULT_PAGE_SIZE,
  EmptyState,
  PageHeader,
  Pagination,
  ProgressBar,
  SectionHeader,
  StatCard,
  paginateItems,
} from '../components/ui'
import { STATUS_LABEL } from '../engine/types'
import {
  IconActivity,
  IconAlertTriangle,
  IconDownload,
  IconGrid,
  IconPackage,
} from '../components/icons'

const PRESETS: PeriodPreset[] = ['today', 'last7', 'thisMonth', 'lastMonth', 'all']

const ACTION_LABEL: Record<string, string> = {
  create: 'Buat pekerjaan',
  update: 'Ubah data',
  complete: 'Selesaikan',
  cancel: 'Batalkan',
  delete: 'Hapus data',
}

export default function LaporanKinerja() {
  const { user, productions, employees, targets, auditLogs } = useApp()
  const [searchParams] = useSearchParams()
  const spPreset = (searchParams.get('preset') as PeriodPreset) || 'thisMonth'
  const [preset, setPreset] = useState<PeriodPreset>(spPreset)
  const [prevSpPreset, setPrevSpPreset] = useState(spPreset)
  if (spPreset !== prevSpPreset) {
    setPrevSpPreset(spPreset)
    setPreset(spPreset)
  }
  const [operatorFilter, setOperatorFilter] = useState('all')
  const [operatorPage, setOperatorPage] = useState(1)
  const [auditPage, setAuditPage] = useState(1)
  const [showAudit, setShowAudit] = useState(false)

  const filtered = useMemo(() => {
    let list = filterByPeriod(productions, preset)
    if (operatorFilter !== 'all') list = list.filter((p) => p.employeeId === operatorFilter)
    return list
  }, [productions, preset, operatorFilter])

  const summary = useMemo(
    () =>
      summarize(
        filtered,
        employees.filter((e) => e.role === 'operator' && e.isActive).length,
      ),
    [filtered, employees],
  )
  const perOperator = useMemo(
    () => summarizePerOperator(filtered, employees, targets),
    [filtered, employees, targets],
  )
  const operators = employees.filter((e) => e.role === 'operator')

  if (!user) return null

  const exportCsv = () => {
    const header =
      'Operator,Pekerjaan,Total Lembar,Total LC,Estimasi,Aktual,Reject,Reject %,1Up,2Up,3Up+,Jam Kerja,Prod per Jam,Rata2 Up\n'
    const rows = perOperator
      .map((r) =>
        [
          `"${r.employeeName}"`,
          r.totalJobs,
          r.totalSheets,
          r.totalLC,
          r.totalEstimated,
          r.totalActual,
          r.totalReject,
          r.rejectRate.toFixed(2),
          r.jobs1Up,
          r.jobs2Up,
          r.jobs3UpPlus,
          r.totalWorkHours.toFixed(2),
          Math.round(r.productivityPerHour),
          r.avgUp.toFixed(2),
        ].join(','),
      )
      .join('\n')
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `laporan-kpi-pond-${preset}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Evaluasi Karyawan Mesin Pond"
        title="Laporan Kinerja Karyawan"
        description={
          <>
            Laporan periode <b className="font-medium text-ink">{PERIOD_LABEL[preset]}</b>
            {operatorFilter !== 'all'
              ? ` — ${employees.find((e) => e.id === operatorFilter)?.name ?? ''}`
              : ' — seluruh operator'}. Dapat diunduh sebagai CSV atau dicetak.
          </>
        }
        actions={
          <div className="no-print flex flex-wrap gap-2">
            <button type="button" onClick={exportCsv} className="btn-secondary">
              <IconDownload className="h-4 w-4" />
              Export CSV
            </button>
            <button type="button" onClick={() => window.print()} className="btn-primary">
              Cetak Laporan
            </button>
          </div>
        }
      />

      {/* Filter */}
      <div className="ui-surface flex flex-wrap items-end gap-4 p-4 no-print">
        <div>
          <label className="label" htmlFor="period">Periode</label>
          <div className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setPreset(p)
                  setOperatorPage(1)
                }}
                className={`h-8 rounded-md px-3 text-[13px] font-medium transition ${
                  preset === p
                    ? 'bg-surface text-ink shadow-surface'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {PERIOD_LABEL[p]}
              </button>
            ))}
          </div>
        </div>
        <div className="min-w-48">
          <label className="label" htmlFor="opFilter">Operator</label>
          <select
            id="opFilter"
            className="input"
            value={operatorFilter}
            onChange={(e) => {
              setOperatorFilter(e.target.value)
              setOperatorPage(1)
            }}
          >
            <option value="all">Semua Operator</option>
            {operators.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}{e.isActive ? '' : ' (nonaktif)'}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Ringkasan KPI */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Hasil Aktual"
          value={fmtNum(summary.totalActual)}
          sub="Pcs pada periode ini"
          icon={<IconPackage className="h-4 w-4" />}
          accent="emerald"
        />
        <StatCard
          label="Total LC"
          value={`${fmtNum(summary.totalLC)} LC`}
          sub={`Dari ${fmtNum(summary.totalSheets)} lembar pond`}
          icon={<IconGrid className="h-4 w-4" />}
          accent="brand"
        />
        <StatCard
          label="Produktivitas / Jam"
          value={`${fmtNum(Math.round(summary.productivityPerHour))} pcs`}
          sub="Per jam kerja tercatat"
          icon={<IconActivity className="h-4 w-4" />}
          accent="amber"
        />
        <StatCard
          label="Reject Rate"
          value={fmtPct(summary.rejectRate)}
          sub={`${fmtNum(summary.totalReject)} pcs reject`}
          icon={<IconAlertTriangle className="h-4 w-4" />}
          accent="rose"
        />
      </div>

      <AlertBox tone="sky">
        <b>Cara membaca laporan secara adil:</b> hasil pcs mentah tidak dapat dibandingkan langsung
        antar-pekerjaan. Perhatikan <b>rata-rata Up</b>, <b>Total LC</b>, <b>jam kerja</b>, dan{' '}
        <b>produktivitas per jam</b>.
      </AlertBox>

      {/* Tabel per operator */}
      <div className="ui-surface overflow-hidden">
        <div className="border-b border-line px-5 py-4">
          <SectionHeader
            title={`Kinerja per Operator — ${PERIOD_LABEL[preset]}`}
            description={`${fmtHours(summary.totalWorkHours)} total jam kerja · rata-rata ${summary.avgUp.toFixed(2).replace('.', ',')} Up/lembar`}
          />
        </div>
        {perOperator.length === 0 ? (
          <EmptyState
            title="Tidak ada data produksi"
            desc="Tidak ada pekerjaan tercatat pada periode & filter ini. Coba periode lain."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="ui-table min-w-[980px]">
              <thead>
                <tr>
                  <th>Operator</th>
                  <th className="text-right">Pekerjaan</th>
                  <th className="text-right">Lembar</th>
                  <th className="text-right">Total LC</th>
                  <th className="text-right">Estimasi</th>
                  <th className="text-right">Aktual</th>
                  <th className="text-right">Reject</th>
                  <th className="text-right">Jam Kerja</th>
                  <th className="text-right">Prod./Jam</th>
                  <th className="text-right">Rata2 Up</th>
                  <th>Sebaran Up</th>
                  <th className="w-44">Target</th>
                </tr>
              </thead>
              <tbody>
                {paginateItems(perOperator, operatorPage, DEFAULT_PAGE_SIZE).pageItems.map((r) => (
                  <tr key={r.employeeId}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <Avatar name={r.employeeName} size="sm" />
                        <div>
                          <p className="font-medium text-ink">{r.employeeName}</p>
                          <p className="text-xs text-ink-subtle">{r.isActive ? 'Aktif' : 'Nonaktif'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="text-right font-medium">{fmtNum(r.totalJobs)}</td>
                    <td className="text-right">{fmtNum(r.totalSheets)}</td>
                    <td className="text-right font-medium text-brand-700">{fmtNum(r.totalLC)} LC</td>
                    <td className="text-right text-ink-subtle">{fmtNum(r.totalEstimated)}</td>
                    <td className="text-right font-semibold text-emerald-700">{fmtNum(r.totalActual)}</td>
                    <td className="text-right">
                      {fmtNum(r.totalReject)}{' '}
                      <span className={`text-xs font-medium ${r.rejectRate > 3 ? 'text-rose-700' : 'text-ink-subtle'}`}>
                        ({fmtPct(r.rejectRate)})
                      </span>
                    </td>
                    <td className="text-right">{fmtHours(r.totalWorkHours)}</td>
                    <td className="text-right font-medium text-ink">{fmtNum(Math.round(r.productivityPerHour))} pcs</td>
                    <td className="text-right">{r.avgUp.toFixed(2).replace('.', ',')}</td>
                    <td className="whitespace-nowrap text-xs text-ink-muted">
                      1Up: <b>{r.jobs1Up}</b> · 2Up: <b>{r.jobs2Up}</b> · 3Up+: <b>{r.jobs3UpPlus}</b>
                    </td>
                    <td>
                      {r.achievementPct !== null && r.target ? (
                        <div>
                          <div className="mb-1 flex justify-between text-xs font-medium text-ink-muted">
                            <span>{fmtNum(r.totalActual)} / {fmtNum(r.target.targetActualOutput)}</span>
                            <span className="text-brand-700">{r.achievementPct.toFixed(0)}%</span>
                          </div>
                          <ProgressBar pct={r.achievementPct} />
                          <p className="mt-1 text-xs text-ink-subtle">
                            Target {r.target.period === 'daily' ? 'harian' : 'bulanan'}
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-ink-subtle">Belum diatur</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          page={operatorPage}
          totalItems={perOperator.length}
          pageSize={DEFAULT_PAGE_SIZE}
          onPageChange={setOperatorPage}
        />
        <p className="border-t border-line px-5 py-3 text-[13px] leading-relaxed text-ink-subtle">
          *Persentase target membandingkan capaian pada periode filter terhadap nilai target tersimpan.
        </p>
      </div>

      {/* Audit Log (Owner) */}
      {user.role === 'owner' && (
        <div className="ui-surface overflow-hidden no-print">
          <button
            type="button"
            onClick={() => setShowAudit((v) => !v)}
            className="flex w-full items-center justify-between px-5 py-4 text-left transition hover:bg-surface-muted"
          >
            <span>
              <span className="block text-[15px] font-semibold text-ink">
                Audit Log Perubahan Data Produksi
              </span>
              <span className="text-[13px] text-ink-subtle">
                Siapa mengubah apa, kapan, serta nilai sebelum → sesudah. Total {auditLogs.length} catatan.
              </span>
            </span>
            <span className="text-sm font-medium text-ink-muted">
              {showAudit ? 'Tutup' : 'Tampilkan'}
            </span>
          </button>
          {showAudit && (
            <div className="border-t border-line">
              {auditLogs.length === 0 ? (
                <p className="px-6 py-8 text-center text-sm text-ink-subtle">
                  Belum ada perubahan tercatat.
                </p>
              ) : (
                <>
                  {paginateItems(auditLogs, auditPage, DEFAULT_PAGE_SIZE).pageItems.map((a) => (
                    <div
                      key={a.id}
                      className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 text-sm last:border-b-0"
                    >
                      <Avatar name={a.changedByName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-ink">{a.productionLabel}</p>
                        <p className="text-xs text-ink-subtle">
                          <b className="font-medium text-ink">{a.changedByName}</b> ({a.changedByRole}) ·{' '}
                          {fmtDateTime(a.changedAt)} · {ACTION_LABEL[a.action] ?? a.action}
                        </p>
                        {a.note && <p className="text-xs text-ink-subtle">{a.note}</p>}
                      </div>
                      <Badge tone="neutral">{a.action}</Badge>
                      {a.updatedData?.status && (
                        <span className="text-xs font-medium text-ink-muted">
                          → {STATUS_LABEL[a.updatedData.status]}
                        </span>
                      )}
                    </div>
                  ))}
                  <Pagination
                    page={auditPage}
                    totalItems={auditLogs.length}
                    pageSize={DEFAULT_PAGE_SIZE}
                    onPageChange={setAuditPage}
                  />
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
