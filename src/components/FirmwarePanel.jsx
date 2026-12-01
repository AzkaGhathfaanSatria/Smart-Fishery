import { useEffect, useState } from 'react'
import Chip from './Chip'
import { useApp } from '../state/useApp'
import { hhmm } from '../lib/format'

function stateChip(ota) {
  switch (ota.state) {
    case 'trial':
      return { tone: 'warn', label: `Masa percobaan ${ota.attempts}/${ota.max}` }
    case 'updating':
      return { tone: 'warn', label: 'Mengunduh update' }
    case 'rollback':
      return { tone: 'bad', label: 'Rollback' }
    default:
      return { tone: 'ok', label: 'VALID' }
  }
}

export default function FirmwarePanel() {
  const { device, live, link, checkOta } = useApp()
  const [sent, setSent] = useState(false)
  const ready = link === 'connected' && live.online
  const ota = device.ota

  // Tanda "perintah terkirim" hilang sendiri
  useEffect(() => {
    if (!sent) return undefined
    const id = setTimeout(() => setSent(false), 4000)
    return () => clearTimeout(id)
  }, [sent])

  function check() {
    if (checkOta()) setSent(true)
  }

  const turbV = live.turbV
  const turbHint =
    turbV == null
      ? 'Belum ada data.'
      : turbV < 0.3
        ? 'Hampir 0 V: sensor tidak dapat daya, GND belum disatukan, atau kabel sinyal tidak tersambung.'
        : turbV < 2.5
          ? 'Di bawah 2.5 V: di luar jangkauan rumus, angka NTU tidak bisa dipercaya.'
          : 'Air jernih seharusnya sekitar 4.1 sampai 4.2 V dan turun saat air keruh.'

  return (
    <div className="firmware">
      {ota ? (
        <ul className="devices">
          <li>
            <div>
              <strong>Versi berjalan v{ota.fw}</strong>
              <span className="muted">
                {ota.board} · {ota.group} · diterima {hhmm(ota.at)}
              </span>
            </div>
            <Chip tone={stateChip(ota).tone}>{stateChip(ota).label}</Chip>
          </li>
          <li>
            <div>
              <strong>Versi sehat terakhir</strong>
              <span className="muted">Tujuan rollback adalah versi di jalur stable server</span>
            </div>
            <span className="num">v{ota.lastGood || ota.fw}</span>
          </li>
          <li>
            <div>
              <strong>Blacklist</strong>
              <span className="muted">Versi yang pernah gagal dan tidak akan dipasang lagi</span>
            </div>
            {ota.blacklisted ? <Chip tone="warn">v{ota.blacklisted}</Chip> : <span className="muted">kosong</span>}
          </li>
          <li>
            <div>
              <strong>Hasil cek update terakhir</strong>
              <span className="muted">{ota.msg || '—'}</span>
            </div>
          </li>
        </ul>
      ) : (
        <p className="muted">
          Belum ada laporan OTA dari ESP32. Laporan muncul setelah firmware dengan Safe OTA menyala dan tersambung ke broker.
        </p>
      )}

      <ul className="devices">
        <li>
          <div>
            <strong>Tegangan sensor kekeruhan</strong>
            <span className="muted">{turbHint}</span>
          </div>
          <span className="num">{turbV != null ? `${turbV.toFixed(2)} V` : '—'}</span>
        </li>
      </ul>

      <div className="firmware-actions">
        <button type="button" className="btn" onClick={check} disabled={!ready}>
          Cek pembaruan sekarang
        </button>
        {sent && <span className="saved">Perintah terkirim ke ESP32.</span>}
        {!ready && <span className="hint">Tersedia saat ESP32 mengirim data.</span>}
      </div>
    </div>
  )
}
