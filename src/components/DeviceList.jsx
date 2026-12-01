import Chip from './Chip'
import { devices } from '../data/defaults'
import { useApp } from '../state/useApp'

// Status tiap perangkat dibaca dari data yang benar-benar masuk
function statusFor(key, { link, live }) {
  const waiting = { tone: 'neutral', label: 'Menunggu data' }
  const sensor = (value, okLabel) => {
    if (!live.lastSeen) return waiting
    if (!live.online) return { tone: 'warn', label: 'Data lama' }
    return value != null ? { tone: 'ok', label: okLabel } : { tone: 'bad', label: 'Tidak terbaca' }
  }
  switch (key) {
    case 'esp':
      if (link !== 'connected') return { tone: 'bad', label: 'Broker tidak tersambung' }
      if (!live.lastSeen) return waiting
      return live.online ? { tone: 'ok', label: 'Mengirim data' } : { tone: 'warn', label: 'Tidak mengirim' }
    case 'temp':
      return sensor(live.temp, 'Terbaca')
    case 'flow':
      return sensor(live.flow, 'Terbaca')
    case 'turb':
      return sensor(live.turbidity, 'Terbaca, belum dikalibrasi')
    case 'servo':
      if (!live.lastSeen) return waiting
      if (!live.online) return { tone: 'warn', label: 'Data lama' }
      if (live.feeder === true) return { tone: 'ok', label: 'Arduino merespons' }
      if (live.feeder === false) return { tone: 'bad', label: 'Arduino tidak merespons' }
      return { tone: 'neutral', label: 'Belum dilaporkan' }
    default:
      return { tone: 'neutral', label: 'Akan dipasang' }
  }
}

export default function DeviceList() {
  const app = useApp()
  return (
    <ul className="devices">
      {devices.map((d) => {
        const s = statusFor(d.key, app)
        return (
          <li key={d.key}>
            <div>
              <strong>{d.name}</strong>
              <span className="muted">{d.role}</span>
            </div>
            <Chip tone={s.tone}>{s.label}</Chip>
          </li>
        )
      })}
    </ul>
  )
}
