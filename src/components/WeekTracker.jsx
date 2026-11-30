import { dateKey, dayShort, minutesOfDay } from '../lib/format'

function Mark({ state }) {
  if (state === 'done') {
    return (
      <span className="mark mark-done" title="Terlaksana">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8.5 L6.5 11.5 L12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="sr-only">Terlaksana</span>
      </span>
    )
  }
  if (state === 'missed') {
    return (
      <span className="mark mark-missed" title="Tidak tercatat">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.5 4.5 L11.5 11.5 M11.5 4.5 L4.5 11.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
        <span className="sr-only">Tidak tercatat</span>
      </span>
    )
  }
  return (
    <span className="mark mark-later" title="Belum ada data">
      <span className="sr-only">Belum ada data</span>
    </span>
  )
}

const GRACE_MIN = 15 // beri waktu sebelum jadwal hari ini dianggap terlewat

export default function WeekTracker({ times, feedLog, now }) {
  const sorted = [...times].sort()
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const todayKey = dateKey(now)
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now)
    d.setDate(d.getDate() - (6 - i))
    return { date: d, key: dateKey(d), daysAgo: 6 - i }
  })

  const stateFor = (day, t) => {
    if (feedLog.done.includes(`${day.key} ${t}`)) return 'done'
    if (day.key < feedLog.since) return 'none' // sebelum dashboard mulai mencatat
    if (day.key === todayKey) return minutesOfDay(t) + GRACE_MIN <= nowMin ? 'missed' : 'none'
    return 'missed'
  }

  let done = 0
  let total = 0
  const cols = days.map((day) =>
    sorted.map((t) => {
      const s = stateFor(day, t)
      if (s !== 'none') {
        total += 1
        if (s === 'done') done += 1
      }
      return s
    }),
  )

  return (
    <div>
      <div className="week" style={{ gridTemplateColumns: `64px repeat(7, minmax(0, 1fr))` }}>
        <span />
        {days.map((d) => (
          <span key={d.key} className={`week-day${d.daysAgo === 0 ? ' week-today' : ''}`}>
            {d.daysAgo === 0 ? 'Hari ini' : dayShort(d.date)}
          </span>
        ))}
        {sorted.map((t, row) => (
          <div className="week-row" key={t}>
            <span className="week-time">{t}</span>
            {cols.map((col, c) => (
              <span key={days[c].key} className={`week-cell${days[c].daysAgo === 0 ? ' week-today' : ''}`}>
                <Mark state={col[row]} />
              </span>
            ))}
          </div>
        ))}
      </div>
      <p className="week-summary">
        {total > 0
          ? `${done} dari ${total} pemberian pakan tercatat sejak dashboard mulai mencatat.`
          : 'Belum ada catatan. Pakan yang dilaporkan ESP32 akan muncul di sini.'}
      </p>
    </div>
  )
}
