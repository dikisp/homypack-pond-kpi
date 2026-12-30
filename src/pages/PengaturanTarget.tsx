import { useMemo, useState } from 'react'
import { useApp } from '../engine/AppContext'
import { fmtNum, fmtPct, isToday, summarize } from '../engine/kpi'
import { AlertBox, Avatar, PageHeader, ProgressBar } from '../components/ui'
import { IconTarget } from '../components/icons'
import { useFeedback } from '../components/FeedbackPopup'

interface Draft {
  scope: string
  label: string
  id?: string
  targetSheets: string
  targetActualOutput: string
  targetProductivityPerHour: string
  maxRejectRate: string
}

export default function PengaturanTarget() {
  const { user, employees, productions, targets, saveTarget } = useApp()
  const { showPopup } = useFeedback()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busyScope, setBusyScope] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})

  const operators = useMemo(() => employees.filter((e) => e.role === 'operator'), [employees])

  const rows: Draft[] = useMemo(() => {
    const global = targets.find((t) => t.scope === 'global')
    const base: Draft[] = [
      {
        scope: 'global',
        label: 'Target Global (berlaku untuk operator tanpa target khusus)',
        id: global?.id,
        targetSheets: String(global?.targetSheets ?? 1200),
        targetActualOutput: String(global?.targetActualOutput ?? 2000),
        targetProductivityPerHour: String(global?.targetProductivityPerHour ?? 450),
        maxRejectRate: String(global?.maxRejectRate ?? 3),
      },
      ...operators.map((op) => {
        const t = targets.find((x) => x.scope === op.id)
        return {
          scope: op.id,
          label: op.name,
          id: t?.id,
          targetSheets: String(t?.targetSheets ?? ''),
          targetActualOutput: String(t?.targetActualOutput ?? ''),
          targetProductivityPerHour: String(t?.targetProductivityPerHour ?? ''),
          maxRejectRate: String(t?.maxRejectRate ?? ''),
        }
      }),
    ]
    return base
  }, [targets, operators])

  const todayByEmployee = useMemo(() => {
    const map = new Map<string, ReturnType<typeof summarize>>()
    operators.forEach((op) => {
      map.set(op.id, summarize(productions.filter((p) => p.employeeId === op.id && isToday(p.startTime)), 1))
    })
    return map
  }, [operators, productions])

  if (!user || user.role !== 'owner') {
    return <AlertBox tone="rose">Halaman ini khusus Owner/Admin.</AlertBox>
  }

  const getDraft = (row: Draft): Draft => drafts[row.scope] ?? row

  const setField = (row: Draft, field: keyof Draft, value: string) => {
    const current = getDraft(row)
    setDrafts((prev) => ({ ...prev, [row.scope]: { ...current, [field]: value } }))
  }

  const handleSave = async (row: Draft) => {
    const d = getDraft(row)
    const nums = {
      targetSheets: Number(d.targetSheets),
      targetActualOutput: Number(d.targetActualOutput),
      targetProductivityPerHour: Number(d.targetProductivityPerHour),
      maxRejectRate: Number(d.maxRejectRate),
    }
    if (Object.values(nums).some((n) => Number.isNaN(n) || n < 0)) {
      setError('Semua angka target harus valid dan tidak negatif. Untuk operator, kosongkan barisnya lalu jangan disimpan bila ingin memakai target global.')
      return
    }
    if (row.scope !== 'global' && (!nums.targetSheets || !nums.targetActualOutput)) {
      setError(`Lengkapi minimal target lembar & hasil aktual untuk ${row.label}, atau kosongkan (menggunakan target global).`)
      return
    }
    setError('')
    setBusyScope(row.scope)
    try {
      await saveTarget({ scope: row.scope, period: 'daily', ...nums })
      const msg = `Target KPI untuk ${row.label} berhasil disimpan. Operator akan melihatnya di Dashboard Saya mulai sekarang.`
      setNotice(msg)
      showPopup({ title: 'Target KPI Disimpan', message: msg, tone: 'success' })
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[row.scope]
        return next
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan target.')
    } finally {
      setBusyScope(null)
    }
  }

  const globalTarget = targets.find((t) => t.scope === 'global')

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Hanya Owner / Admin"
        title="Pengaturan Target KPI"
        description="Sistem tidak menetapkan target berdasarkan asumsi. Seluruh angka di bawah adalah keputusan Owner sendiri — global atau khusus per operator."
      />

      {notice && (
        <AlertBox tone="emerald">
          <div className="flex items-center justify-between gap-3">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice('')}
              className="shrink-0 text-[13px] font-medium hover:underline"
            >
              Tutup
            </button>
          </div>
        </AlertBox>
      )}
      {error && <AlertBox tone="rose">{error}</AlertBox>}

      <AlertBox tone="sky">
        Target di halaman ini adalah <b>target harian</b>. Pencapaian di bawah membandingkan produksi{' '}
        <b>hari ini</b> terhadap target tersebut. Operator tanpa target khusus otomatis memakai target
        global.
      </AlertBox>

      <div className="space-y-4">
        {rows.map((row) => {
          const d = getDraft(row)
          const isGlobal = row.scope === 'global'
          const emp = isGlobal ? null : employees.find((e) => e.id === row.scope)
          const today = emp ? todayByEmployee.get(emp.id) : null
          const effective = emp
            ? (targets.find((t) => t.scope === emp.id) ?? globalTarget)
            : globalTarget
          const pctActual = effective?.targetActualOutput && today
            ? (today.totalActual / effective.targetActualOutput) * 100
            : null

          return (
            <div key={row.scope} className="ui-surface p-5">
              <div className="flex flex-wrap items-center gap-3">
                {emp ? (
                  <Avatar name={emp.name} />
                ) : (
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                    <IconTarget className="h-4 w-4" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold text-ink">
                    {isGlobal ? 'Target Global Harian' : emp?.name}
                  </p>
                  <p className="text-[13px] text-ink-subtle">
                    {isGlobal
                      ? row.label
                      : targets.some((t) => t.scope === emp?.id)
                        ? 'Menggunakan target khusus operator ini'
                        : 'Belum ada target khusus — memakai target global'}
                  </p>
                </div>
                {emp && today && pctActual !== null && (
                  <div className="w-44">
                    <div className="mb-1 flex justify-between text-xs font-medium text-ink-muted tabular-nums">
                      <span>Hari ini: {fmtNum(today.totalActual)} pcs</span>
                      <span className="text-brand-700">{pctActual.toFixed(0)}%</span>
                    </div>
                    <ProgressBar pct={pctActual} />
                  </div>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div>
                  <label className="label" htmlFor={`sheets-${row.scope}`}>Target Lembar / Hari</label>
                  <input
                    id={`sheets-${row.scope}`}
                    type="number"
                    min="0"
                    className="input tabular-nums"
                    placeholder="mis. 1200"
                    value={d.targetSheets}
                    onChange={(e) => setField(row, 'targetSheets', e.target.value)}
                  />
                </div>
                <div>
                  <label className="label" htmlFor={`actual-${row.scope}`}>Target Hasil Aktual (pcs) / Hari</label>
                  <input
                    id={`actual-${row.scope}`}
                    type="number"
                    min="0"
                    className="input tabular-nums"
                    placeholder="mis. 2000"
                    value={d.targetActualOutput}
                    onChange={(e) => setField(row, 'targetActualOutput', e.target.value)}
                  />
                </div>
                <div>
                  <label className="label" htmlFor={`prod-${row.scope}`}>Target Prod. per Jam (pcs)</label>
                  <input
                    id={`prod-${row.scope}`}
                    type="number"
                    min="0"
                    className="input tabular-nums"
                    placeholder="mis. 450"
                    value={d.targetProductivityPerHour}
                    onChange={(e) => setField(row, 'targetProductivityPerHour', e.target.value)}
                  />
                </div>
                <div>
                  <label className="label" htmlFor={`reject-${row.scope}`}>Batas Reject Rate (%)</label>
                  <input
                    id={`reject-${row.scope}`}
                    type="number"
                    min="0"
                    step="0.1"
                    className="input tabular-nums"
                    placeholder="mis. 3"
                    value={d.maxRejectRate}
                    onChange={(e) => setField(row, 'maxRejectRate', e.target.value)}
                  />
                  <p className="label-hint">Maks. wajar, mis. 3 = 3%</p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleSave(row)}
                  disabled={busyScope === row.scope || !drafts[row.scope]}
                  className="btn-primary"
                >
                  {busyScope === row.scope ? 'Menyimpan…' : 'Simpan Target'}
                </button>
                {drafts[row.scope] && (
                  <span className="text-xs font-medium text-amber-800">
                    Ada perubahan belum disimpan
                  </span>
                )}
                {emp && today && (
                  <span className="ml-auto text-xs text-ink-subtle tabular-nums">
                    Hari ini: reject{' '}
                    {fmtPct(today.totalActual ? (today.totalReject / today.totalActual) * 100 : 0)} ·{' '}
                    {fmtNum(today.totalSheets)} lembar
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <AlertBox tone="sky">
        <b>Tips menetapkan target yang adil:</b> tinjau data 2–4 minggu pertama (Lembar, Total LC,
        Up, Jam Kerja, dan Prod./Jam di Laporan Kinerja) sebelum mengunci target. Operator yang
        banyak memegang pekerjaan 1 Up wajar memiliki target pcs lebih rendah daripada operator 3–4 Up.
      </AlertBox>
    </div>
  )
}
