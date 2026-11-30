import Pipe from '../components/Pipe'
import DrainChart from '../components/DrainChart'
import Chip from '../components/Chip'
import { useApp } from '../state/useApp'
import { turbidityStatus } from '../data/defaults'
import { dateShort, duration, hhmm } from '../lib/format'

const MAX_FLOW = 60 // batas atas FS300A

export default function DrainPage() {
  const { live, settings, drain, drainEvents, series } = useApp()

  const flow = live.flow ?? 0
  const draining = drain.phase === 'draining'
  const detecting = drain.phase === 'detecting'
  const flowing = live.online && flow >= settings.drainMinFlow
  const turbValue = live.turbidity ?? 0
  const turb = live.turbidity != null ? turbidityStatus(live.turbidity, settings) : { tone: 'neutral', label: 'Menunggu data' }

  const dayAgo = live.now.getTime() - 24 * 3600 * 1000
  const events24 = drainEvents.filter((e) => e.end.getTime() >= dayAgo)
  const volume24 = events24.reduce((s, e) => s + e.volumeL, 0)
  const peak24 = events24.reduce((m, e) => Math.max(m, e.peakFlow), 0)
  const flagged24 = events24.filter((e) => e.notes.length).length

  const title = draining
    ? 'Sedang membuang air'
    : detecting
      ? 'Ada aliran, sedang dipastikan'
      : live.lastSeen
        ? 'Tidak ada pembuangan'
        : 'Menunggu data aliran'
  const current = drain.current

  return (
    <div className="page">
      <header className="page-head">
        <h1>{title}</h1>
        <p>
          {draining && current
            ? `Sudah ${Math.round(current.volumeL)} liter keluar sejak ${hhmm(current.startedAt)}.`
            : `Pembuangan dianggap terjadi jika debit mencapai ${settings.drainMinFlow} L/menit dan bertahan ${settings.drainMinSeconds} detik. Pencatatan hanya berjalan selama halaman ini terbuka.`}
        </p>
      </header>

      <section className="pipe-stage">
        <Pipe flow={flow} turbidity={turbValue} flowing={flowing} />
        <div className="pipe-readouts">
          <div>
            <span className="muted">Kolam</span>
            <strong>Sumber air</strong>
          </div>
          <div>
            <span className="muted">Debit (FS300A)</span>
            <strong className="num">{live.flow != null ? `${live.flow.toFixed(1)} L/menit` : '—'}</strong>
          </div>
          <div>
            <span className="muted">Kekeruhan (SEN0175)</span>
            <strong className="num">
              {live.turbidity != null ? `${Math.round(live.turbidity)} NTU` : '—'} <Chip tone={turb.tone}>{turb.label}</Chip>
            </strong>
          </div>
          <div>
            <span className="muted">Saluran</span>
            <strong>Buang ke luar</strong>
          </div>
        </div>

        <div className="scale" aria-hidden="true">
          <div className="scale-fill" style={{ width: `${Math.min(100, (flow / MAX_FLOW) * 100)}%` }} />
          <span className="scale-mark" style={{ left: `${(settings.drainMinFlow / MAX_FLOW) * 100}%` }} />
        </div>
        <div className="scale-labels">
          <span>0</span>
          <span>Ambang {settings.drainMinFlow} L/menit</span>
          <span>{MAX_FLOW} L/menit</span>
        </div>
      </section>

      <section className="stats">
        <div>
          <span className="muted">Kejadian 24 jam</span>
          <strong>{events24.length}</strong>
        </div>
        <div>
          <span className="muted">Total air terbuang</span>
          <strong>
            {Math.round(volume24)} <small>L</small>
          </strong>
        </div>
        <div>
          <span className="muted">Debit tertinggi</span>
          <strong>
            {peak24.toFixed(1)} <small>L/menit</small>
          </strong>
        </div>
        <div>
          <span className="muted">Perlu dicek</span>
          <strong className={flagged24 ? 'text-warn' : ''}>{flagged24}</strong>
        </div>
      </section>

      <section>
        <h2 className="section-title">Debit 24 jam terakhir</h2>
        {series.length >= 2 ? (
          <>
            <p className="muted chart-note">Area berwarna menandai pembuangan yang terdeteksi. Merah berarti perlu dicek.</p>
            <DrainChart series={series} events={drainEvents} />
          </>
        ) : (
          <div className="empty-chart">Grafik muncul setelah beberapa menit data masuk.</div>
        )}
      </section>

      <section>
        <h2 className="section-title">Kejadian pembuangan</h2>
        {drainEvents.length === 0 ? (
          <div className="empty-chart">Belum ada pembuangan terdeteksi. Kejadian akan tercatat otomatis di sini.</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Mulai</th>
                  <th>Lama</th>
                  <th>Volume</th>
                  <th>Debit tertinggi</th>
                  <th>Kekeruhan rata-rata</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {drainEvents.map((e) => (
                  <tr key={e.id} className={e.notes.length ? 'row-alert' : ''}>
                    <td>
                      {dateShort(e.start)}, {hhmm(e.start)}
                    </td>
                    <td className="num">{duration(e.durationS)}</td>
                    <td className="num">{Math.round(e.volumeL)} L</td>
                    <td className="num">{e.peakFlow.toFixed(1)} L/menit</td>
                    <td className="num">{Math.round(e.avgTurbidity)} NTU</td>
                    <td>{e.notes.length ? <Chip tone="warn">{e.notes.join(', ')}</Chip> : <Chip tone="ok">Normal</Chip>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
