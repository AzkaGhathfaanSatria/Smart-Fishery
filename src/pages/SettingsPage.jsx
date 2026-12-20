import { useState } from 'react'
import DeviceList from '../components/DeviceList'
import FirmwarePanel from '../components/FirmwarePanel'
import WifiUsbPanel from '../components/WifiUsbPanel'
import { useApp } from '../state/useApp'
import { defaultSettings, defaultMqtt, weakPrefix } from '../data/defaults'

function NumberField({ label, hint, value, onChange, step = 1, min }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        className="input"
        value={Number.isNaN(value) ? '' : value}
        step={step}
        min={min}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
      {hint && <small className="hint">{hint}</small>}
    </label>
  )
}

export default function SettingsPage() {
  const { settings, setSettings, mqtt, setMqtt } = useApp()
  const [form, setForm] = useState(settings)
  const [conn, setConn] = useState(mqtt)
  const [saved, setSaved] = useState(false)

  const set = (key) => (value) => {
    setForm((f) => ({ ...f, [key]: value }))
    setSaved(false)
  }
  const setC = (key, value) => {
    setConn((c) => ({ ...c, [key]: value }))
    setSaved(false)
  }

  const prefixWarning = weakPrefix(conn.topicPrefix)
  const invalid = Object.values(form).some((v) => Number.isNaN(v)) || form.tempMin >= form.tempMax

  function save(e) {
    e.preventDefault()
    if (invalid) return
    setSettings(form)
    setMqtt(conn)
    setSaved(true)
  }

  function reset() {
    setForm(defaultSettings)
    setConn(defaultMqtt)
    setSaved(false)
  }

  return (
    <form className="page" onSubmit={save}>
      <header className="page-head">
        <h1>Pengaturan</h1>
        <p>Batas peringatan dan cara deteksi pembuangan. Jadwal pakan diatur di halaman Pakan.</p>
      </header>

      <section className="settings-block">
        <div className="settings-intro">
          <h2>Suhu air</h2>
          <p className="muted">Di luar rentang ini, status suhu berubah menjadi waspada.</p>
        </div>
        <div className="settings-fields">
          <NumberField label="Suhu terendah (°C)" value={form.tempMin} step={0.5} onChange={set('tempMin')} />
          <NumberField label="Suhu tertinggi (°C)" value={form.tempMax} step={0.5} onChange={set('tempMax')} />
        </div>
      </section>

      <section className="settings-block">
        <div className="settings-intro">
          <h2>Kekeruhan</h2>
          <p className="muted">
            SEN0175 dibaca sebagai sinyal analog dan belum dikalibrasi, jadi angka NTU masih perkiraan.
          </p>
        </div>
        <div className="settings-fields">
          <NumberField label="Agak keruh mulai (NTU)" value={form.turbidityWarn} onChange={set('turbidityWarn')} />
          <NumberField label="Keruh mulai (NTU)" value={form.turbidityMax} onChange={set('turbidityMax')} />
        </div>
      </section>

      <section className="settings-block">
        <div className="settings-intro">
          <h2>Deteksi pembuangan</h2>
          <p className="muted">Mengatur kapan aliran di pipa dihitung sebagai satu kali pembuangan.</p>
        </div>
        <div className="settings-fields">
          <NumberField
            label="Debit minimum (L/menit)"
            hint="FS300A membaca mulai 1 L/menit."
            value={form.drainMinFlow}
            step={0.5}
            min={1}
            onChange={set('drainMinFlow')}
          />
          <NumberField
            label="Bertahan minimal (detik)"
            hint="Mencegah riak kecil terhitung."
            value={form.drainMinSeconds}
            min={1}
            onChange={set('drainMinSeconds')}
          />
          <NumberField
            label="Volume maksimum per kejadian (L)"
            hint="Lebih dari ini ditandai perlu dicek."
            value={form.drainMaxVolume}
            onChange={set('drainMaxVolume')}
          />
          <NumberField
            label="Kalibrasi debit (pulsa per liter)"
            hint="Perkiraan awal. Takar air asli lalu sesuaikan."
            value={form.flowPulsesPerLiter}
            onChange={set('flowPulsesPerLiter')}
          />
        </div>
      </section>

      <section className="settings-block">
        <div className="settings-intro">
          <h2>Koneksi MQTT</h2>
          <p className="muted">Alamat broker tempat ESP32 mengirim data. Dashboard tersambung ulang otomatis setelah disimpan.</p>
        </div>
        <div className="settings-fields">
          <label className="field field-wide">
            <span>Alamat broker</span>
            <input type="text" className="input" value={conn.broker} onChange={(e) => setC('broker', e.target.value)} />
          </label>
          <label className="field">
            <span>Port (WebSocket)</span>
            <input
              type="number"
              className="input"
              value={conn.port}
              onChange={(e) => setC('port', parseInt(e.target.value, 10))}
            />
          </label>
          <label className="field field-wide">
            <span>Awalan topic</span>
            <input
              type="text"
              className="input"
              value={conn.topicPrefix}
              onChange={(e) => setC('topicPrefix', e.target.value)}
            />
            {prefixWarning && <small className="hint hint-warn">{prefixWarning}</small>}
          </label>
          <div className="field-wide topics">
            <strong>Topic yang dipakai firmware</strong>
            <dl>
              <dt>{conn.topicPrefix}/telemetry</dt>
              <dd>ESP32 kirim {'{"temp":28.3,"turbidity":24,"turbV":4.12,"flow":0.0,"feeder":1}'} tiap 1 detik</dd>
              <dt>{conn.topicPrefix}/event/feed</dt>
              <dd>ESP32 lapor setelah Arduino membuka katup: {'{"source":"auto","slot":"07:00"}'} atau {'{"source":"manual"}'}. Jika gagal ditambah {'"ok":false'}</dd>
              <dt>{conn.topicPrefix}/cmd/feed</dt>
              <dd>Dashboard kirim {'{"seconds":3}'} saat tombol pakan manual ditekan</dd>
              <dt>{conn.topicPrefix}/config</dt>
              <dd>Dashboard kirim jadwal dan ambang (retained) tiap ada perubahan</dd>
              <dt>{conn.topicPrefix}/status</dt>
              <dd>ESP32 kirim {'{"online":true,"fw":"1.0.0"}'} (retained); Last Will mengubahnya jadi offline</dd>
              <dt>{conn.topicPrefix}/ota</dt>
              <dd>ESP32 lapor versi, masa percobaan, blacklist, dan hasil cek update (retained)</dd>
              <dt>{conn.topicPrefix}/cmd/ota</dt>
              <dd>Dashboard kirim {'{"action":"check"}'} saat tombol cek pembaruan ditekan</dd>
            </dl>
          </div>
        </div>
      </section>

      <section className="settings-block">
        <div className="settings-intro">
          <h2>Firmware dan OTA</h2>
          <p className="muted">
            Versi firmware di ESP32, hasil masa percobaan (Safe OTA), dan tombol untuk cek update dari server.
          </p>
        </div>
        <FirmwarePanel />
      </section>

      <section className="settings-block">
        <div className="settings-intro">
          <h2>WiFi alat (via USB)</h2>
          <p className="muted">
            Ganti jaringan WiFi ESP32 langsung dari laptop, walau alat sedang offline. Cocok saat alat dibawa ke tempat baru.
            Butuh Chrome atau Edge.
          </p>
        </div>
        <WifiUsbPanel />
      </section>

      <section className="settings-block">
        <div className="settings-intro">
          <h2>Perangkat keras</h2>
          <p className="muted">Daftar komponen sementara. Status diambil dari data yang masuk.</p>
        </div>
        <DeviceList />
      </section>

      <div className="save-bar">
        <button type="submit" className="btn btn-primary" disabled={invalid}>
          Simpan pengaturan
        </button>
        <button type="button" className="btn-quiet" onClick={reset}>
          Kembalikan ke awal
        </button>
        {invalid && <span className="hint">Periksa isian: semua kolom harus berisi angka dan suhu terendah harus lebih kecil dari tertinggi.</span>}
        {saved && <span className="saved">Tersimpan dan dikirim ke ESP32.</span>}
      </div>
    </form>
  )
}
