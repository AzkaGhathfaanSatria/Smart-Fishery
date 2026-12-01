import { useState } from 'react'
import FeedDial from '../components/FeedDial'
import WeekTracker from '../components/WeekTracker'
import Toggle from '../components/Toggle'
import Chip from '../components/Chip'
import { useApp } from '../state/useApp'

const MAX_SLOTS = 6

export default function FeedingPage() {
  const { feeding, setFeeding, live, fedToday, servoOpen, feedNow, feedLog, link } = useApp()
  const connected = link === 'connected'
  const feederDown = live.feeder === false // Arduino pengendali pakan tidak menjawab
  const ready = connected && live.online && !feederDown
  const [newTime, setNewTime] = useState('09:00')
  const exists = feeding.times.includes(newTime)
  const full = feeding.times.length >= MAX_SLOTS

  function addTime() {
    if (!newTime || exists || full) return
    setFeeding((f) => ({ ...f, times: [...f.times, newTime].sort() }))
  }

  function removeTime(t) {
    setFeeding((f) => ({ ...f, times: f.times.filter((x) => x !== t) }))
  }

  return (
    <div className="page">
      <header className="page-head">
        <h1>Pakan otomatis</h1>
        <p>Servo membuka katup pakan sesuai jadwal. Anda juga bisa memberi pakan kapan saja.</p>
      </header>

      <section className="feed-layout">
        <div className="feed-dial">
          <FeedDial times={feeding.times} fedToday={fedToday} now={live.now} />
          <p className="dial-legend">
            <span className="swatch swatch-day" /> siang
            <span className="swatch swatch-night" /> malam
          </p>
        </div>

        <div className="feed-controls">
          <div className="row">
            <div>
              <h2>Pakai jadwal otomatis</h2>
              <p className="muted">
                {feeding.auto ? 'Servo akan terbuka sendiri pada jam yang dipilih.' : 'Jadwal ditahan. Pakan hanya keluar jika Anda menekan tombol.'}
              </p>
            </div>
            <Toggle
              checked={feeding.auto}
              onChange={(v) => setFeeding((f) => ({ ...f, auto: v }))}
              label="Pakai jadwal otomatis"
            />
          </div>

          <div className="divider" />

          <div>
            <h2>Jadwal</h2>
            <ul className="slots">
              {feeding.times.map((t) => (
                <li key={t}>
                  <span className="slot-time">{t}</span>
                  {fedToday.includes(t) && <Chip tone="ok">Sudah hari ini</Chip>}
                  <button type="button" className="btn-quiet" onClick={() => removeTime(t)} aria-label={`Hapus jadwal ${t}`}>
                    Hapus
                  </button>
                </li>
              ))}
              {feeding.times.length === 0 && <li className="muted">Belum ada jadwal. Tambahkan satu di bawah.</li>}
            </ul>
            <div className="add-slot">
              <input
                type="time"
                className="input"
                value={newTime}
                onChange={(e) => setNewTime(e.target.value)}
                aria-label="Jam pakan baru"
              />
              <button type="button" className="btn" onClick={addTime} disabled={!newTime || exists || full}>
                Tambah jadwal
              </button>
            </div>
            {exists && <p className="hint">Jam {newTime} sudah ada di jadwal.</p>}
            {full && <p className="hint">Maksimal {MAX_SLOTS} jadwal per hari.</p>}
          </div>

          <div className="divider" />

          <div>
            <div className="row">
              <h2>Lama servo terbuka</h2>
              <span className="big-inline">{feeding.servoSeconds} detik</span>
            </div>
            <input
              type="range"
              className="range"
              min="1"
              max="10"
              step="1"
              value={feeding.servoSeconds}
              onChange={(e) => setFeeding((f) => ({ ...f, servoSeconds: Number(e.target.value) }))}
              aria-label="Lama servo terbuka dalam detik"
            />
            <p className="hint">Makin lama terbuka, makin banyak pakan keluar. Sesuaikan setelah uji dengan pakan asli.</p>
          </div>

          <div className="feed-now">
            <button type="button" className="btn btn-amber btn-lg" onClick={feedNow} disabled={servoOpen || !ready}>
              {servoOpen ? 'Servo sedang terbuka' : 'Beri pakan sekarang'}
            </button>
            {servoOpen && <Chip tone="ok">Pakan keluar</Chip>}
            {!connected && <p className="hint">Belum tersambung ke broker MQTT, perintah belum bisa dikirim.</p>}
            {connected && live.online && feederDown && (
              <p className="hint">
                Arduino pengendali pakan tidak merespons, jadi pakan belum bisa dikirim. Cek kabel serial, GND bersama, dan
                dayanya.
              </p>
            )}
            {connected && !live.online && (
              <p className="hint">ESP32 belum mengirim data, jadi perintah pakan belum dikirim. Cek perangkat dan Wi-Fi-nya.</p>
            )}
          </div>
        </div>
      </section>

      <section>
        <h2 className="section-title">7 hari terakhir</h2>
        <WeekTracker times={feeding.times} feedLog={feedLog} now={live.now} />
      </section>
    </div>
  )
}
