const pad = (n) => String(n).padStart(2, '0')

export function hhmm(d) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function dateKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function dayShort(d) {
  return d.toLocaleDateString('id-ID', { weekday: 'short' })
}

export function dateShort(d) {
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })
}

export function dateFull(d) {
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

// "2 j 05 m" / "12 m" / "40 d"
export function countdown(ms) {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  if (h > 0) return `${h} j ${pad(m)} m`
  if (m > 0) return `${m} m`
  return `${total} d`
}

export function duration(seconds) {
  const s = Math.round(seconds)
  if (s < 60) return `${s} dtk`
  const m = Math.floor(s / 60)
  const rest = s % 60
  return rest ? `${m} mnt ${rest} dtk` : `${m} mnt`
}

export function minutesOfDay(hhmmStr) {
  const [h, m] = hhmmStr.split(':').map(Number)
  return h * 60 + m
}

// Jadwal pakan berikutnya dari sekarang (hari ini, atau besok jika semua sudah lewat)
export function nextFeeding(times, now) {
  if (!times.length) return null
  const sorted = [...times].sort()
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const today = sorted.find((t) => minutesOfDay(t) > nowMin)
  const at = new Date(now)
  at.setSeconds(0, 0)
  if (today) {
    const [h, m] = today.split(':').map(Number)
    at.setHours(h, m)
    return { time: today, at, tomorrow: false }
  }
  const [h, m] = sorted[0].split(':').map(Number)
  at.setDate(at.getDate() + 1)
  at.setHours(h, m)
  return { time: sorted[0], at, tomorrow: true }
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}
