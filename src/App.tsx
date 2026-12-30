import { Navigate, Route, Routes } from 'react-router-dom'
import { useApp } from './engine/AppContext'
import { FeedbackProvider } from './components/FeedbackPopup'
import Layout from './components/Layout'
import Login from './pages/Login'
import OperatorDashboard from './pages/OperatorDashboard'
import OwnerDashboard from './pages/OwnerDashboard'
import InputProduksi from './pages/InputProduksi'
import Riwayat from './pages/Riwayat'
import LaporanKinerja from './pages/LaporanKinerja'
import ManajemenAkun from './pages/ManajemenAkun'
import PengaturanTarget from './pages/PengaturanTarget'
import CustomerLuar from './pages/CustomerLuar'
import HargaJasaCustomer from './pages/HargaJasaCustomer'
import BillingWhatsApp from './pages/BillingWhatsApp'
import PublicInvoice from './pages/PublicInvoice'
import type { Role } from './engine/types'

const ROLE_HOME: Record<Role, string> = {
  owner: '/kpi',
  operator: '/dashboard',
  viewer: '/kpi',
}

/**
 * Proteksi halaman berdasarkan sesi login + role.
 * Penegakan sesungguhnya berada di Firestore Security Rules;
 * guard ini adalah lapisan pertama di frontend.
 */
function Protected({
  children,
  roles,
}: {
  children: React.ReactNode
  roles?: Role[]
}) {
  const { user, loading } = useApp()

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="text-center">
          <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-line border-t-brand-600" />
          <p className="mt-3 text-sm font-medium text-ink-subtle">Memuat HOMYPACK ERP…</p>
        </div>
      </div>
    )
  }

  if (!user) return <Navigate to="/login" replace />
  if (roles && !roles.includes(user.role)) return <Navigate to={ROLE_HOME[user.role]} replace />
  return <>{children}</>
}

export default function App() {
  const { user, loading } = useApp()

  return (
    <FeedbackProvider>
      <Routes>
      <Route
        path="/login"
        element={
          loading ? (
            <div className="flex min-h-screen items-center justify-center bg-canvas">
              <div className="h-9 w-9 animate-spin rounded-full border-4 border-line border-t-brand-600" />
            </div>
          ) : user ? (
            <Navigate to={ROLE_HOME[user.role]} replace />
          ) : (
            <Login />
          )
        }
      />

      <Route path="/invoice/:invoiceId" element={<PublicInvoice />} />

      <Route
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      >
        <Route path="/kpi" element={<Protected roles={['owner', 'viewer']}><OwnerDashboard /></Protected>} />
        <Route path="/dashboard" element={<OperatorDashboard />} />
        <Route path="/input" element={<Protected roles={['owner', 'operator']}><InputProduksi /></Protected>} />
        <Route path="/riwayat" element={<Riwayat />} />
        <Route path="/laporan" element={<Protected roles={['owner', 'viewer']}><LaporanKinerja /></Protected>} />
        <Route path="/akun" element={<Protected roles={['owner']}><ManajemenAkun /></Protected>} />
        <Route path="/target" element={<Protected roles={['owner']}><PengaturanTarget /></Protected>} />
        <Route path="/customers" element={<Protected roles={['owner', 'viewer']}><CustomerLuar /></Protected>} />
        <Route path="/harga-jasa" element={<Protected roles={['owner', 'viewer']}><HargaJasaCustomer /></Protected>} />
        <Route path="/billing" element={<Protected roles={['owner', 'viewer']}><BillingWhatsApp /></Protected>} />
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </FeedbackProvider>
  )
}
