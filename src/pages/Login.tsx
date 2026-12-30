import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import { ROLE_LABEL } from '../engine/types'
import { AlertBox, Avatar } from '../components/ui'

function GoogleLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.15 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.02c-.25-.73-.39-1.52-.39-2.32s.14-1.59.39-2.32V6.24H1.03C.37 7.56 0 9.04 0 10.61s.37 3.05 1.03 4.37l4-3.14v2.18Z"
        transform="translate(0 1.09)"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.85 1.03 7.1l4 3.14C6.01 6.94 8.76 4.75 12 4.75Z"
      />
    </svg>
  )
}

export default function Login() {
  const {
    login,
    loginWithGoogle,
    registerWithEmail,
    loginAsDemo,
    requestPasswordReset,
    employees,
    mode,
  } = useApp()
  const navigate = useNavigate()

  const [view, setView] = useState<'login' | 'register' | 'reset'>('login')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')

  // Form daftar akun
  const [regName, setRegName] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regUsername, setRegUsername] = useState('')
  const [regUsernameTouched, setRegUsernameTouched] = useState(false)
  const [regPhone, setRegPhone] = useState('')
  const [regPassword, setRegPassword] = useState('')

  // Reset password
  const [resetEmail, setResetEmail] = useState('')
  const [resetSuccess, setResetSuccess] = useState('')

  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  const goAfterLogin = (role: string) => {
    navigate(role === 'operator' ? '/dashboard' : '/kpi', { replace: true })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const emp = await login(identifier, password)
      goAfterLogin(emp.role)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const emp = await registerWithEmail({
        name: regName,
        email: regEmail,
        username: regUsername,
        phone: regPhone,
        password: regPassword,
      })
      goAfterLogin(emp.role)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mendaftar. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  const handleGoogleAuth = async () => {
    setError('')
    setBusy(true)
    try {
      const emp = await loginWithGoogle()
      goAfterLogin(emp.role)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk dengan Google.')
    } finally {
      setBusy(false)
    }
  }

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setResetSuccess('')
    setBusy(true)
    try {
      const msg = await requestPasswordReset(resetEmail)
      setResetSuccess(msg)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim email reset password.')
    } finally {
      setBusy(false)
    }
  }

  const openResetView = () => {
    setError('')
    setResetSuccess('')
    setResetEmail(identifier.includes('@') ? identifier.trim() : '')
    setView('reset')
  }

  const switchAuthTab = (next: 'login' | 'register') => {
    setError('')
    setResetSuccess('')
    setView(next)
  }

  const quickLogin = (id: string, role: string) => {
    loginAsDemo(id)
    goAfterLogin(role)
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-8">
      <div className="w-full max-w-[400px] space-y-5">
        <div className="ui-surface ui-enter p-7">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-lg font-semibold text-white">
              H
            </div>
            <div>
              <p className="text-lg font-semibold leading-6 text-ink">HOMYPACK ERP</p>
              <p className="text-[13px] text-ink-subtle">Modul KPI Produksi Mesin Pond</p>
            </div>
          </div>

          {view !== 'reset' && (
            <div className="mt-5 grid grid-cols-2 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => switchAuthTab('login')}
                className={`h-8 rounded-md text-[13px] font-medium transition ${
                  view === 'login'
                    ? 'bg-surface text-ink shadow-surface'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Masuk
              </button>
              <button
                type="button"
                onClick={() => switchAuthTab('register')}
                className={`h-8 rounded-md text-[13px] font-medium transition ${
                  view === 'register'
                    ? 'bg-surface text-ink shadow-surface'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Daftar Akun
              </button>
            </div>
          )}

          {view === 'login' && (
            <>
              <div className="mt-4">
                <h1 className="text-lg font-semibold leading-7 text-ink">Login Karyawan</h1>
                <p className="mt-1 text-[13px] leading-[19.5px] text-ink-subtle">
                  Masuk dengan akun Anda agar seluruh pekerjaan pond tercatat atas nama Anda.
                </p>
              </div>

              <div className="mt-4">
                <AlertBox tone={mode === 'firebase' ? 'emerald' : 'amber'}>
                  <span className="inline-flex items-center gap-2 text-[13px] font-medium">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        mode === 'firebase' ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    {mode === 'firebase'
                      ? 'Terhubung ke Firebase (Auth + Firestore).'
                      : 'Mode Demo — data tersimpan lokal di browser ini.'}
                  </span>
                </AlertBox>
              </div>

              <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                {error && <AlertBox tone="rose">{error}</AlertBox>}

                <div>
                  <label className="label" htmlFor="identifier">
                    Email atau Username
                  </label>
                  <input
                    id="identifier"
                    className="input"
                    placeholder="mis. andi@homypack.id atau andi"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    autoComplete="username"
                    required
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="label !mb-0" htmlFor="password">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={openResetView}
                      className="text-xs font-medium text-brand-700 hover:underline"
                    >
                      Lupa password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      className="input pr-20"
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"
                    >
                      {showPassword ? 'Sembunyi' : 'Lihat'}
                    </button>
                  </div>
                </div>

                <button type="submit" disabled={busy} className="btn-primary h-10 w-full">
                  {busy ? 'Memeriksa akun…' : 'Masuk ke HOMYPACK ERP'}
                </button>
              </form>

              <div className="my-4 flex items-center gap-3">
                <span className="h-px flex-1 bg-line" />
                <span className="text-xs text-ink-subtle">atau</span>
                <span className="h-px flex-1 bg-line" />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleAuth}
                className="btn-secondary h-10 w-full border border-line"
              >
                <GoogleLogo />
                Masuk dengan Google
              </button>
            </>
          )}

          {view === 'register' && (
            <>
              <div className="mt-4">
                <h1 className="text-lg font-semibold leading-7 text-ink">Daftar Akun Baru</h1>
                <p className="mt-1 text-[13px] leading-[19.5px] text-ink-subtle">
                  Akun baru langsung aktif sebagai Operator Pond untuk mencatat hasil kerja.
                </p>
              </div>

              <form onSubmit={handleRegisterSubmit} className="mt-4 space-y-3.5">
                {error && <AlertBox tone="rose">{error}</AlertBox>}

                <div>
                  <label className="label" htmlFor="reg-name">
                    Nama Lengkap *
                  </label>
                  <input
                    id="reg-name"
                    className="input"
                    placeholder="mis. Joko Prasetyo"
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    autoComplete="name"
                    required
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="reg-email">
                      Email *
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      className="input"
                      placeholder="joko@homypack.id"
                      value={regEmail}
                      onChange={(e) => {
                        const val = e.target.value
                        setRegEmail(val)
                        if (!regUsernameTouched) {
                          setRegUsername(
                            val
                              .split('@')[0]
                              .replace(/[^a-z0-9._-]/gi, '')
                              .toLowerCase(),
                          )
                        }
                      }}
                      autoComplete="email"
                      required
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="reg-user">
                      Username *
                    </label>
                    <input
                      id="reg-user"
                      className="input"
                      placeholder="joko"
                      value={regUsername}
                      onChange={(e) => {
                        setRegUsernameTouched(true)
                        setRegUsername(e.target.value)
                      }}
                      autoComplete="username"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="label" htmlFor="reg-phone">
                    No. HP / WhatsApp{' '}
                    <span className="font-normal text-ink-subtle">(opsional)</span>
                  </label>
                  <input
                    id="reg-phone"
                    className="input"
                    placeholder="0812xxxxxxxx"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    autoComplete="tel"
                  />
                </div>

                <div>
                  <label className="label" htmlFor="reg-pass">
                    Password *
                  </label>
                  <div className="relative">
                    <input
                      id="reg-pass"
                      type={showPassword ? 'text' : 'password'}
                      className="input pr-20"
                      placeholder="Minimal 6 karakter"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      autoComplete="new-password"
                      minLength={6}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"
                    >
                      {showPassword ? 'Sembunyi' : 'Lihat'}
                    </button>
                  </div>
                </div>

                <button type="submit" disabled={busy} className="btn-primary h-10 w-full">
                  {busy ? 'Mendaftarkan akun…' : 'Daftar & Masuk'}
                </button>
              </form>

              <div className="my-4 flex items-center gap-3">
                <span className="h-px flex-1 bg-line" />
                <span className="text-xs text-ink-subtle">atau</span>
                <span className="h-px flex-1 bg-line" />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleAuth}
                className="btn-secondary h-10 w-full border border-line"
              >
                <GoogleLogo />
                Daftar dengan Google
              </button>

              <p className="mt-3 text-xs leading-relaxed text-ink-subtle">
                Pendaftaran mandiri mendapatkan role <b>Operator</b>. Owner dapat mengubah hak
                akses di Manajemen Akun.
              </p>
            </>
          )}

          {view === 'reset' && (
            <>
              <div className="mt-5 border-t border-line pt-5">
                <h1 className="text-lg font-semibold leading-7 text-ink">Reset Password</h1>
                <p className="mt-1 text-[13px] leading-[19.5px] text-ink-subtle">
                  {mode === 'firebase'
                    ? 'Masukkan email akun Anda untuk menerima tautan reset password dari Firebase.'
                    : 'Pada Mode Demo, hubungi Owner/Admin untuk menyetel ulang password di menu Manajemen Akun.'}
                </p>
              </div>

              <form onSubmit={handleResetSubmit} className="mt-5 space-y-4">
                {error && <AlertBox tone="rose">{error}</AlertBox>}
                {resetSuccess && <AlertBox tone="emerald">{resetSuccess}</AlertBox>}

                <div>
                  <label className="label" htmlFor="reset-email">
                    Email Akun
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    className="input"
                    placeholder="nama@homypack.id"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    autoComplete="email"
                    required
                    autoFocus
                  />
                  <p className="label-hint">
                    Pastikan email sesuai dengan akun yang terdaftar di HOMYPACK ERP.
                  </p>
                </div>

                <div className="space-y-2 pt-1">
                  <button type="submit" disabled={busy} className="btn-primary h-10 w-full">
                    {busy ? 'Mengirim tautan…' : 'Kirim Tautan Reset Password'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError('')
                      setResetSuccess('')
                      setView('login')
                    }}
                    className="btn-secondary h-10 w-full"
                  >
                    Kembali ke Login
                  </button>
                </div>
              </form>
            </>
          )}
        </div>

        {mode === 'demo' && view === 'login' && (
          <div className="ui-surface p-5">
            <p className="text-xs font-medium text-ink-muted">
              Akun Demo — Klik untuk masuk cepat
            </p>
            <div className="mt-3 space-y-2">
              {employees
                .filter((e) => e.isActive)
                .map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => quickLogin(e.id, e.role)}
                    className="flex w-full items-center gap-3 rounded-lg bg-surface-muted px-3 py-2 text-left transition duration-100 hover:bg-brand-50"
                  >
                    <Avatar name={e.name} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">
                        {e.name}
                      </span>
                      <span className="block truncate text-xs text-ink-subtle">
                        {e.email} · {ROLE_LABEL[e.role]}
                      </span>
                    </span>
                  </button>
                ))}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-ink-subtle">
              Password demo — Owner: <b>owner123</b> · Operator: <b>operator123</b> · Viewer:{' '}
              <b>viewer123</b>.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
