import { useMemo, useState } from 'react'
import Chip from '../components/Chip'
import { useApp } from '../state/useApp'
import { dateKey, dateFull, hhmm } from '../lib/format'

export default function HistoryPage() {
  const { log, settings } = useApp()

  const today = dateKey(new Date())
  const minKey = log.length ? dateKey(log[log.length - 1].timestamp) : today
  const maxKey = log.length ? dateKey(log[0].timestamp) : today
  const [fromDate, setFromDate] = useState(minKey)
  const [toDate, setToDate] = useState(maxKey)
  const [onlyAlerts, setOnlyAlerts] = useState(false)

  const isAlert = (r) =>
    (r.temp != null && (r.temp < settings.tempMin || r.temp > settings.tempMax)) ||
    (r.turbidity != null && r.turbidity >= settings.turbidityMax)

  const filtered = useMemo(() => {
    const from = new Date(`${fromDate}T00:00:00`)
    const to = new Date(`${toDate}T23:59:59`)
    return log.filter((r) => r.timestamp >= from && r.timestamp <= to && (!onlyAlerts || isAlert(r)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [log, fromDate, toDate, onlyAlerts, settings])

  function exportCsv() {
    const header = 'Tanggal,Waktu,Suhu (C),Kekeruhan (NTU),Debit tertinggi (L/menit),Pembuangan\n'
    const rows = filtered
      .map((r) =>
        [dateFull(r.timestamp), hhmm(r.timestamp), r.temp ?? '', r.turbidity ?? '', r.flow, r.draining ? 'ya' : 'tidak'].join(','),
      )
      .join('\n')
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `smart-fishery-${fromDate}_${toDate}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="page">
      <header className="page-head">
        <h1>Riwayat data</h1>
        <p>Rata-rata suhu dan kekeruhan serta debit tertinggi tiap jam, disimpan di browser ini selama 3 hari.</p>
      </header>

      <section className="filters">
        <label className="field">
          <span>Dari tanggal</span>
          <input
            type="date"
            className="input"
            value={fromDate}
            min={minKey}
            max={maxKey}
            onChange={(e) => setFromDate(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Sampai tanggal</span>
          <input
            type="date"
            className="input"
            value={toDate}
            min={minKey}
            max={maxKey}
            onChange={(e) => setToDate(e.target.value)}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={onlyAlerts} onChange={(e) => setOnlyAlerts(e.target.checked)} />
          Hanya yang di luar batas
        </label>
        <button type="button" className="btn btn-primary" onClick={exportCsv} disabled={filtered.length === 0}>
          Unduh CSV
        </button>
      </section>

      <section>
        <h2 className="section-title">{filtered.length} baris</h2>
        {log.length === 0 ? (
          <div className="empty-chart">Belum ada riwayat. Data tiap jam akan muncul setelah ESP32 mengirim pembacaan.</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Jam</th>
                  <th>Suhu</th>
                  <th>Kekeruhan</th>
                  <th>Debit tertinggi</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.timestamp.getTime()} className={isAlert(r) ? 'row-alert' : ''}>
                    <td>{dateFull(r.timestamp)}</td>
                    <td className="num">{hhmm(r.timestamp)}</td>
                    <td className="num">{r.temp != null ? `${r.temp.toFixed(1)} °C` : '—'}</td>
                    <td className="num">{r.turbidity != null ? `${r.turbidity} NTU` : '—'}</td>
                    <td className="num">{r.flow.toFixed(1)} L/menit</td>
                    <td>
                      {isAlert(r) ? (
                        <Chip tone="warn">Perlu dicek</Chip>
                      ) : r.draining ? (
                        <Chip tone="neutral">Membuang</Chip>
                      ) : (
                        <Chip tone="ok">Normal</Chip>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length === 0 && <p className="muted pad">Tidak ada data pada rentang ini. Coba perlebar tanggalnya.</p>}
          </div>
        )}
      </section>
    </div>
  )
}
