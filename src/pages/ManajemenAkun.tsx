import { useMemo, useState } from 'react'
import { useApp } from '../engine/AppContext'
import { summarizePerOperator } from '../engine/kpi'
import type { Employee, Role } from '../engine/types'
import {
  AlertBox,
  Avatar,
  Badge,
  DEFAULT_PAGE_SIZE,
  Modal,
  PageHeader,
  Pagination,
  RoleBadge,
  paginateItems,
} from '../components/ui'
import { IconPlus } from '../components/icons'
import { useFeedback } from '../components/FeedbackPopup'

export default function ManajemenAkun() {
  const {
    user, employees, productions, targets, mode,
    createEmployee, updateEmployee, setEmployeeActive, resetEmployeePassword,
  } = useApp()
  const { showPopup } = useFeedback()

  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [page, setPage] = useState(1)

  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState({
    name: '',
    email: '',
    username: '',
    role: 'operator' as Role,
    phone: '',
    password: 'operator123',
    telegramUserId: '',
    telegramAuthorized: false,
  })

  const [editing, setEditing] = useState<Employee | null>(null)
  const [editForm, setEditForm] = useState({
    name: '',
    role: 'operator' as Role,
    phone: '',
    telegramUserId: '',
    telegramAuthorized: false,
  })

  const [resetTarget, setResetTarget] = useState<Employee | null>(null)
  const [resetDemoPwd, setResetDemoPwd] = useState('operator123')
  const [showResetPwd, setShowResetPwd] = useState(false)
  const [resetError, setResetError] = useState('')

  const jobCountByEmployee = useMemo(() => {
    const map = new Map<string, number>()
    productions.forEach((p) => map.set(p.employeeId, (map.get(p.employeeId) ?? 0) + 1))
    return map
  }, [productions])

  const perOperator = useMemo(
    () => summarizePerOperator(productions, employees, targets),
    [productions, employees, targets],
  )
  const pendingTelegramEmployees = useMemo(
    () => employees.filter((e) => Boolean(e.telegramUserId) && !e.telegramAuthorized),
    [employees],
  )
  const actualById = useMemo(
    () => new Map(perOperator.map((r) => [r.employeeId, r.totalActual])),
    [perOperator],
  )

  if (!user || user.role !== 'owner') {
    return <AlertBox tone="rose">Halaman ini khusus Owner/Admin.</AlertBox>
  }

  const flash = (msg: string, popupTitle?: string, popupTone: 'success' | 'delete' | 'warning' = 'success') => {
    setNotice(msg)
    setError('')
    if (popupTitle) {
      showPopup({ title: popupTitle, message: msg, tone: popupTone })
    }
  }

  const handleCreate = async () => {
    setError('')
    if (!form.name.trim() || !form.email.trim() || !form.username.trim()) {
      setError('Nama, email, dan username wajib diisi.')
      return
    }
    if (!form.email.includes('@')) {
      setError('Format email tidak valid.')
      return
    }
    if (employees.some((e) => e.email.toLowerCase() === form.email.trim().toLowerCase())) {
      setError('Email sudah dipakai karyawan lain.')
      return
    }
    if (employees.some((e) => e.username.toLowerCase() === form.username.trim().toLowerCase())) {
      setError('Username sudah dipakai karyawan lain.')
      return
    }
    const cleanTgId = form.telegramUserId.replace(/\D/g, '')
    if (form.telegramUserId.trim() && !cleanTgId) {
      setError('Telegram User ID harus berupa angka (cek lewat /start di bot Telegram).')
      return
    }
    if (cleanTgId && employees.some((e) => e.telegramUserId === cleanTgId)) {
      setError('Telegram User ID sudah terhubung ke karyawan lain.')
      return
    }
    setBusy(true)
    try {
      const emp = await createEmployee({
        ...form,
        email: form.email.trim(),
        username: form.username.trim(),
        telegramUserId: cleanTgId,
        telegramAuthorized: Boolean(cleanTgId) && form.telegramAuthorized,
      })
      flash(
        mode === 'firebase'
          ? `Akun ${emp.name} dibuat di Firebase Authentication (UID: ${emp.authUid ?? '-'}). Sampaikan email & password awal kepada karyawan ybs.`
          : `Akun ${emp.name} dibuat. Password awal: "${form.password}" — sampaikan ke karyawan ybs (mode demo).`,
        'Akun Karyawan Dibuat',
        'success',
      )
      setShowCreate(false)
      setForm({
        name: '',
        email: '',
        username: '',
        role: 'operator',
        phone: '',
        password: 'operator123',
        telegramUserId: '',
        telegramAuthorized: false,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal membuat akun.')
    } finally {
      setBusy(false)
    }
  }

  const handleToggleActive = async (emp: Employee) => {
    setBusy(true)
    try {
      await setEmployeeActive(emp.id, !emp.isActive)
      flash(
        emp.isActive
          ? `Akun ${emp.name} DINONAKTIFKAN — yang bersangkutan tidak dapat login lagi.`
          : `Akun ${emp.name} diaktifkan kembali.`,
        emp.isActive ? 'Akun Dinonaktifkan' : 'Akun Diaktifkan',
        emp.isActive ? 'warning' : 'success',
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal mengubah status akun.')
    } finally {
      setBusy(false)
    }
  }

  const openResetModal = (emp: Employee) => {
    setResetTarget(emp)
    setResetDemoPwd('operator123')
    setShowResetPwd(false)
    setResetError('')
  }

  const handleConfirmReset = async () => {
    if (!resetTarget) return
    setResetError('')
    if (mode === 'demo' && resetDemoPwd.trim().length < 6) {
      setResetError('Password baru minimal 6 karakter.')
      return
    }
    setBusy(true)
    try {
      const msg = await resetEmployeePassword(
        resetTarget,
        mode === 'demo' ? resetDemoPwd.trim() : undefined,
      )
      flash(msg, 'Reset Password Diproses', 'success')
      setResetTarget(null)
    } catch (e) {
      setResetError(e instanceof Error ? e.message : 'Gagal me-reset password.')
    } finally {
      setBusy(false)
    }
  }

  const openEdit = (emp: Employee) => {
    setEditing(emp)
    setEditForm({
      name: emp.name,
      role: emp.role,
      phone: emp.phone ?? '',
      telegramUserId: emp.telegramUserId ?? '',
      telegramAuthorized: emp.telegramAuthorized === true,
    })
    setError('')
  }

  const handleSaveEdit = async () => {
    if (!editing) return
    if (!editForm.name.trim()) {
      setError('Nama tidak boleh kosong.')
      return
    }
    if (editing.id === user.id && editForm.role !== 'owner') {
      setError('Anda tidak dapat menurunkan role akun Owner yang sedang login.')
      return
    }
    const cleanTgId = editForm.telegramUserId.replace(/\D/g, '')
    if (editForm.telegramUserId.trim() && !cleanTgId) {
      setError('Telegram User ID harus berupa angka (cek lewat /start di bot Telegram).')
      return
    }
    if (cleanTgId && employees.some((e) => e.id !== editing.id && e.telegramUserId === cleanTgId)) {
      setError('Telegram User ID sudah dipakai karyawan lain.')
      return
    }
    setBusy(true)
    try {
      await updateEmployee(editing.id, {
        name: editForm.name.trim(),
        role: editForm.role,
        phone: editForm.phone,
        telegramUserId: cleanTgId,
        telegramAuthorized: Boolean(cleanTgId) && editForm.telegramAuthorized,
      })
      flash(`Data akun ${editForm.name} diperbarui.`, 'Perubahan Akun Disimpan', 'success')
      setEditing(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan.')
    } finally {
      setBusy(false)
    }
  }

  const handleApproveTelegram = async (emp: Employee) => {
    setBusy(true)
    try {
      await updateEmployee(emp.id, { telegramAuthorized: true })
      flash(
        `Akses Telegram untuk ${emp.name} (ID: ${emp.telegramUserId}) disetujui.`,
        'Telegram Disetujui',
        'success',
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyetujui Telegram.')
    } finally {
      setBusy(false)
    }
  }

  const handleUnbindTelegram = async (emp: Employee) => {
    setBusy(true)
    try {
      await updateEmployee(emp.id, { telegramUserId: '', telegramAuthorized: false })
      flash(
        `Tautan Telegram pada akun ${emp.name} dilepas.`,
        'Tautan Telegram Dilepas',
        'warning',
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal melepas Telegram.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Master Data Karyawan HOMYPACK"
        title="Manajemen Akun Karyawan"
        description="Setiap operator wajib memiliki akun login sendiri agar seluruh aktivitas produksi tercatat berdasarkan identitas masing-masing. Akun nonaktif tidak dapat login."
        actions={
          <button
            type="button"
            onClick={() => { setShowCreate(true); setError('') }}
            className="btn-primary no-print"
          >
            <IconPlus className="h-4 w-4" />
            Buat Akun Karyawan
          </button>
        }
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
        Mode saat ini: <b>{mode === 'firebase' ? 'Firebase Authentication + Firestore' : 'Demo lokal'}</b>.
        {mode === 'firebase'
          ? ' Akun baru dibuat langsung di Firebase Auth (app sekunder) — sesi Admin Anda tidak terganti. Reset password mengirim email reset Firebase.'
          : ' Pada mode demo, akun & password tersimpan lokal untuk keperluan pengujian. Setelah .env Firebase terisi, pembuatan akun otomatis berpindah ke Firebase Auth.'}
      </AlertBox>

      {pendingTelegramEmployees.length > 0 && (
        <AlertBox tone="amber">
          <div className="space-y-2">
            <p className="font-semibold">
              Permintaan Tautan Bot Telegram ({pendingTelegramEmployees.length} akun menunggu ACC)
            </p>
            <p className="text-xs">
              Karyawan mendaftar lewat <code>/start</code> bot Telegram memakai nama mereka.
              1 Telegram ID hanya terhubung ke 1 karyawan. Klik Setujui jika benar pemilik akun:
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {pendingTelegramEmployees.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink"
                >
                  <span>
                    <b>{p.name}</b> ({p.role}) · TG: <code>{p.telegramUserId}</code>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleApproveTelegram(p)}
                    className="btn-primary h-7 px-2.5 text-xs"
                  >
                    Setujui Telegram
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleUnbindTelegram(p)}
                    className="btn-danger h-7 px-2.5 text-xs"
                  >
                    Tolak
                  </button>
                </div>
              ))}
            </div>
          </div>
        </AlertBox>
      )}

      <div className="ui-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ui-table min-w-[860px]">
            <thead>
              <tr>
                <th>Karyawan</th>
                <th>Email / Username</th>
                <th>Role</th>
                <th>Status Akun</th>
                <th className="text-right">Total Pekerjaan</th>
                <th className="text-right">Total Hasil</th>
                <th className="no-print">Kelola Akun</th>
              </tr>
            </thead>
            <tbody>
              {paginateItems(employees, page, DEFAULT_PAGE_SIZE).pageItems.map((e) => (
                <tr key={e.id} className={e.isActive ? '' : 'opacity-65'}>
                  <td>
                    <div className="flex items-center gap-3">
                      <Avatar name={e.name} size="sm" />
                      <div>
                        <p className="font-medium text-ink">
                          {e.name}
                          {e.id === user.id && (
                            <span className="ml-1.5">
                              <Badge tone="brand">Anda</Badge>
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-ink-subtle">
                          {e.phone || '—'}
                          {e.authUid ? ` · UID: ${e.authUid.slice(0, 10)}…` : ''}
                        </p>
                        {e.telegramUserId && (
                          <p className="mt-0.5 text-[11px]">
                            <Badge tone={e.telegramAuthorized ? 'success' : 'neutral'}>
                              TG: {e.telegramUserId}
                              {e.telegramAuthorized ? ' (Whitelist)' : ' (Belum Aktif)'}
                            </Badge>
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>
                    <p className="font-medium text-ink">{e.email}</p>
                    <p className="text-xs text-ink-subtle">username: {e.username}</p>
                  </td>
                  <td><RoleBadge role={e.role} /></td>
                  <td>
                    {e.isActive ? (
                      <Badge tone="success" dotColor="bg-emerald-500">
                        Aktif
                      </Badge>
                    ) : (
                      <Badge tone="danger" dotColor="bg-rose-500">
                        Nonaktif
                      </Badge>
                    )}
                  </td>
                  <td className="text-right font-medium">{jobCountByEmployee.get(e.id) ?? 0} job</td>
                  <td className="text-right font-semibold text-emerald-700">
                    {(actualById.get(e.id) ?? 0).toLocaleString('id-ID')} pcs
                  </td>
                  <td className="no-print">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openEdit(e)}
                        className="btn-secondary h-8 px-3 text-[13px]"
                      >
                        Edit
                      </button>
                      {e.telegramUserId && !e.telegramAuthorized && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleApproveTelegram(e)}
                          className="btn-primary h-8 px-3 text-[13px]"
                        >
                          Setujui TG
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openResetModal(e)}
                        className="btn-outline h-8 px-3 text-[13px]"
                      >
                        Reset Password
                      </button>
                      {e.id !== user.id ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleToggleActive(e)}
                          className={
                            e.isActive
                              ? 'btn-danger h-8 px-3 text-[13px]'
                              : 'btn-success h-8 px-3 text-[13px]'
                          }
                        >
                          {e.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      ) : (
                        <span className="self-center text-xs italic text-ink-subtle">
                          Akun aktif Anda
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination
          page={page}
          totalItems={employees.length}
          pageSize={DEFAULT_PAGE_SIZE}
          onPageChange={setPage}
        />
      </div>

      <p className="text-[13px] leading-[19.5px] text-ink-subtle">
        Hak akses: <b>Owner/Admin</b> = seluruh data, akun &amp; target · <b>Operator</b> = input
        &amp; lihat data sendiri saja · <b>Viewer</b> = hanya lihat dashboard &amp; laporan. Penegakan
        dilakukan di antarmuka dan Firestore Security Rules (
        <code className="rounded bg-slate-100 px-1 font-mono text-xs">firestore.rules</code>).
      </p>

      {/* Modal buat akun */}
      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Buat Akun Karyawan"
        subtitle="Akun login Firebase Auth per karyawan"
      >
        <div className="space-y-4">
          {error && showCreate && <AlertBox tone="rose">{error}</AlertBox>}
          <div>
            <label className="label" htmlFor="nName">Nama Lengkap *</label>
            <input id="nName" className="input" placeholder="mis. Joko Prasetyo" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="nEmail">Email *</label>
              <input id="nEmail" type="email" className="input" placeholder="joko@homypack.id" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="nUser">Username *</label>
              <input id="nUser" className="input" placeholder="joko" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="nRole">Role / Hak Akses</label>
              <select id="nRole" className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                <option value="operator">Operator Pond</option>
                <option value="viewer">Viewer (hanya lihat)</option>
                <option value="owner">Owner / Admin</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="nPhone">No. HP</label>
              <input id="nPhone" className="input" placeholder="0812-xxxx-xxxx" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-3 rounded-lg border border-line bg-surface-muted p-3">
            <div>
              <label className="label" htmlFor="nTgId">Telegram User ID (opsional)</label>
              <input
                id="nTgId"
                className="input font-mono"
                placeholder="mis. 123456789"
                value={form.telegramUserId}
                onChange={(e) =>
                  setForm({
                    ...form,
                    telegramUserId: e.target.value.replace(/\D/g, ''),
                    telegramAuthorized: e.target.value.replace(/\D/g, '')
                      ? form.telegramAuthorized
                      : false,
                  })
                }
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={form.telegramAuthorized}
                disabled={!form.telegramUserId.trim()}
                onChange={(e) => setForm({ ...form, telegramAuthorized: e.target.checked })}
              />
              Izinkan input produksi lewat Telegram Bot (Whitelist)
            </label>
          </div>
          {mode === 'demo' && (
            <div>
              <label className="label" htmlFor="nPass">Password Awal (mode demo)</label>
              <input id="nPass" className="input" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <p className="label-hint">
                Di mode Firebase password awal ini menjadi password Firebase Auth akun baru.
              </p>
            </div>
          )}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={() => setShowCreate(false)} className="btn-secondary flex-1">
              Batal
            </button>
            <button type="button" onClick={handleCreate} disabled={busy} className="btn-primary flex-1">
              {busy ? 'Membuat…' : 'Buat Akun'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal edit akun */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Edit Akun Karyawan"
        subtitle={editing?.email}
      >
        <div className="space-y-4">
          {error && editing && <AlertBox tone="rose">{error}</AlertBox>}
          <div>
            <label className="label" htmlFor="eName">Nama Lengkap</label>
            <input id="eName" className="input" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="eRole">Role / Hak Akses</label>
              <select id="eRole" className="input" value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value as Role })}>
                <option value="owner">Owner / Admin</option>
                <option value="operator">Operator Pond</option>
                <option value="viewer">Viewer (hanya lihat)</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="ePhone">No. HP</label>
              <input id="ePhone" className="input" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-3 rounded-lg border border-line bg-surface-muted p-3">
            <div>
              <label className="label" htmlFor="eTgId">Telegram User ID (angka dari /start bot)</label>
              <input
                id="eTgId"
                className="input font-mono"
                placeholder="mis. 123456789 (kosongkan untuk memutus)"
                value={editForm.telegramUserId}
                onChange={(e) =>
                  setEditForm({
                    ...editForm,
                    telegramUserId: e.target.value.replace(/\D/g, ''),
                    telegramAuthorized:
                      e.target.value.replace(/\D/g, '') ? editForm.telegramAuthorized : false,
                  })
                }
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={editForm.telegramAuthorized}
                disabled={!editForm.telegramUserId.trim()}
                onChange={(e) => setEditForm({ ...editForm, telegramAuthorized: e.target.checked })}
              />
              Izinkan akun Telegram ini menginput produksi (Whitelist aktif)
            </label>
            {editing?.telegramUserId && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditForm({ ...editForm, telegramUserId: '', telegramAuthorized: false })
                }}
                className="btn-outline h-8 text-xs text-rose-700"
              >
                Lepas Tautan Telegram Saat Ini
              </button>
            )}
          </div>
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={() => setEditing(null)} className="btn-secondary flex-1">
              Batal
            </button>
            <button type="button" onClick={handleSaveEdit} disabled={busy} className="btn-primary flex-1">
              {busy ? 'Menyimpan…' : 'Simpan Perubahan'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal reset password */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => !busy && setResetTarget(null)}
        title="Reset Password Karyawan"
        subtitle={resetTarget ? `${resetTarget.name} · ${resetTarget.email}` : undefined}
        size="md"
      >
        {resetTarget && (
          <div className="space-y-4">
            {resetError && <AlertBox tone="rose">{resetError}</AlertBox>}

            <div className="flex items-center gap-3 rounded-lg border border-line bg-surface-muted p-3">
              <Avatar name={resetTarget.name} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{resetTarget.name}</p>
                <p className="truncate font-mono text-xs text-ink-subtle">{resetTarget.email}</p>
              </div>
              <RoleBadge role={resetTarget.role} />
            </div>

            {mode === 'firebase' ? (
              <AlertBox tone="sky">
                Tautan reset password resmi dari <b>Firebase Authentication</b> akan dikirim ke{' '}
                <b className="font-mono">{resetTarget.email}</b>. Karyawan dapat langsung membuat
                password baru melalui tautan tersebut.
              </AlertBox>
            ) : (
              <div>
                <label className="label" htmlFor="resetDemoPwd">
                  Password Baru (Mode Demo) *
                </label>
                <div className="relative">
                  <input
                    id="resetDemoPwd"
                    type={showResetPwd ? 'text' : 'password'}
                    className="input pr-20"
                    placeholder="Minimal 6 karakter"
                    value={resetDemoPwd}
                    onChange={(e) => setResetDemoPwd(e.target.value)}
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPwd((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"
                  >
                    {showResetPwd ? 'Sembunyi' : 'Lihat'}
                  </button>
                </div>
                <p className="label-hint">
                  Password baru ini langsung aktif untuk login akun demo {resetTarget.name}.
                </p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setResetTarget(null)}
                className="btn-secondary"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmReset}
                className="btn-primary"
              >
                {busy
                  ? 'Memproses…'
                  : mode === 'firebase'
                    ? 'Kirim Email Reset'
                    : 'Simpan Password Baru'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
