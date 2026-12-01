import { lazy, Suspense } from 'react'
import { Link } from 'react-router-dom'
import Beaker from '../components/Beaker'
import FlowSpark from '../components/FlowSpark'
import Notes from '../components/Notes'
import DeviceList from '../components/DeviceList'
import Chip from '../components/Chip'
import { useApp } from '../state/useApp'
import { tempStatus, turbidityStatus } from '../data/defaults'
import { countdown, nextFeeding } from '../lib/format'

// Recharts besar, jadi grafik dimuat terpisah agar angka suhu dan kekeruhan tampil lebih dulu
const TrendChart = lazy(() => import('../components/TrendChart'))

function statusChip(value, stale, status, receiving) {
  if (value == null) {
    // ESP32 sedang mengirim data tetapi sensor ini kosong: sensor atau kabelnya bermasalah
    return receiving ? { tone: 'bad', label: 'Tidak terbaca' } : { tone: 'neutral', label: 'Menunggu data' }
  }
  if (stale) return { tone: 'warn', label: 'Data lama' }
  return status
}

export default function DashboardPage() {
  const { live, settings, feeding, drain, drainEvents, notes, series, servoOpen, fedToday } = useApp()

  const stale = Boolean(live.lastSeen) && !live.online
  const receiving = live.online
  const temp = statusChip(live.temp, stale, live.temp != null ? tempStatus(live.temp, settings) : null, receiving)
  const turb = statusChip(
    live.turbidity,
    stale,
    live.turbidity != null ? turbidityStatus(live.turbidity, settings) : null,
    receiving,
  )

  const temps = series.map((p) => p.temp).filter((v) => v != null)
  const next = nextFeeding(feeding.times, live.now)
  const dayAgo = live.now.getTime() - 24 * 3600 * 1000
  const events24 = drainEvents.filter((e) => e.end.getTime() >= dayAgo)
  const volume24 = events24.reduce((sum, e) => sum + e.volumeL, 0)
  const draining = drain.phase === 'draining'
  const detecting = drain.phase === 'detecting'

  return (
    <div className="page">
      <section className="hero">
        <div className="hero-glass">
          <Beaker
            temp={live.temp ?? 28}
            turbidity={live.turbidity ?? 0}
            settings={settings}
            empty={live.temp == null && live.turbidity == null}
          />
        </div>
        <div className="hero-body">
          <h1 className="hero-title">Air Kolam A1 sekarang</h1>
          <div className="readings">
            <div className="reading">
              <span className="reading-name">Suhu</span>
              <span className="reading-value">
                {live.temp != null ? live.temp.toFixed(1) : '—'}
                <small>°C</small>
              </span>
              <Chip tone={temp.tone}>{temp.label}</Chip>
            </div>
            <div className="reading">
              <span className="reading-name">Kekeruhan</span>
              <span className="reading-value">
                {live.turbidity != null ? Math.round(live.turbidity) : '—'}
                <small>NTU</small>
              </span>
              <Chip tone={turb.tone}>{turb.label}</Chip>
            </div>
          </div>
          <p className="hero-note">
            {temps.length
              ? `Dalam 24 jam terakhir suhu bergerak antara ${Math.min(...temps).toFixed(1)} dan ${Math.max(...temps).toFixed(1)} °C. Rentang ideal yang Anda atur adalah ${settings.tempMin} sampai ${settings.tempMax} °C.`
              : 'Belum ada data. Grafik akan terisi setelah ESP32 mulai mengirim pembacaan.'}
          </p>
          {series.length >= 2 ? (
            <Suspense fallback={<div className="empty-chart">Memuat grafik…</div>}>
              <TrendChart series={series} settings={settings} />
            </Suspense>
          ) : (
            <div className="empty-chart">Grafik 24 jam muncul setelah beberapa menit data masuk.</div>
          )}
        </div>
      </section>

      <section className="duo">
        <Link to="/pakan" className="strip strip-feed">
          <div className="strip-head">
            <h2>Pakan otomatis</h2>
            <Chip tone={feeding.auto ? 'ok' : 'neutral'}>{feeding.auto ? 'Aktif' : 'Dimatikan'}</Chip>
          </div>
          <p className="strip-big">
            {next ? next.time : '--:--'}
            <span>{next ? (next.tomorrow ? 'besok' : `dalam ${countdown(next.at - live.now)}`) : 'belum ada jadwal'}</span>
          </p>
          <ul className="strip-times" aria-label="Jadwal pakan">
            {feeding.times.map((t) => (
              <li key={t} className={fedToday.includes(t) ? 'is-done' : ''}>
                {t}
              </li>
            ))}
          </ul>
          <p className="strip-foot">
            {servoOpen
              ? 'Servo sedang terbuka, pakan keluar.'
              : `Servo terbuka ${feeding.servoSeconds} detik setiap kali beri pakan.`}
          </p>
        </Link>

        <Link to="/pembuangan" className="strip strip-drain">
          <div className="strip-head">
            <h2>Pembuangan air</h2>
            <Chip tone={draining ? 'warn' : detecting ? 'neutral' : live.flow == null ? 'neutral' : 'ok'}>
              {draining ? 'Sedang membuang' : detecting ? 'Mengecek aliran' : live.flow == null ? 'Menunggu data' : 'Tenang'}
            </Chip>
          </div>
          <p className="strip-big">
            {live.flow != null ? live.flow.toFixed(1) : '—'}
            <span>liter per menit</span>
          </p>
          <FlowSpark values={live.recent} />
          <p className="strip-foot">
            24 jam terakhir: {events24.length} kali buang, total {Math.round(volume24)} L.
          </p>
        </Link>
      </section>

      <section className="cols">
        <div>
          <h2 className="section-title">Catatan terbaru</h2>
          <Notes notes={notes} limit={7} />
        </div>
        <div>
          <h2 className="section-title">Perangkat</h2>
          <DeviceList />
        </div>
      </section>
    </div>
  )
}
