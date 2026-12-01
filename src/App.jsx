import { lazy, Suspense } from 'react'
import { Routes, Route } from 'react-router-dom'
import NavBar from './components/NavBar'
import DashboardPage from './pages/DashboardPage'
import { useApp } from './state/useApp'
import { hhmm } from './lib/format'

// Halaman selain dashboard dimuat saat dibuka, supaya halaman pertama cepat terbuka dari HP
const FeedingPage = lazy(() => import('./pages/FeedingPage'))
const DrainPage = lazy(() => import('./pages/DrainPage'))
const HistoryPage = lazy(() => import('./pages/HistoryPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 44 44" aria-hidden="true">
      <circle cx="22" cy="22" r="20" fill="var(--sea)" stroke="var(--ink)" strokeWidth="2.5" />
      <path
        d="M9 24 Q16 14 25 20 Q31 24 36 18 L36 30 Q31 24 25 28 Q16 34 9 24 Z"
        fill="#fff"
        stroke="var(--ink)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx="17" cy="22" r="1.8" fill="var(--ink)" />
    </svg>
  )
}

function connection(link, online) {
  if (link === 'connected' && online) return { tone: 'ok', label: 'Terhubung' }
  if (link === 'connected') return { tone: 'warn', label: 'Menunggu data ESP32' }
  if (link === 'connecting') return { tone: 'warn', label: 'Menyambung' }
  return { tone: 'bad', label: 'Tidak terhubung' }
}

export default function App() {
  const { live, link } = useApp()
  const conn = connection(link, live.online)

  return (
    <div className="shell">
      <header className="masthead">
        <div className="brand">
          <Logo />
          <div>
            <div className="brand-name">Smart Fishery</div>
            <div className="brand-sub">Kolam A1</div>
          </div>
        </div>
        <div className="status">
          <span className="live" role="status">
            <span className={`live-dot is-${conn.tone}`} aria-hidden="true" />
            {conn.label}
          </span>
          <time className="clock">{hhmm(live.now)}</time>
        </div>
      </header>

      <NavBar />

      <main>
        <Suspense fallback={<p className="muted page">Memuat halaman…</p>}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/pakan" element={<FeedingPage />} />
            <Route path="/pembuangan" element={<DrainPage />} />
            <Route path="/riwayat" element={<HistoryPage />} />
            <Route path="/pengaturan" element={<SettingsPage />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  )
}
