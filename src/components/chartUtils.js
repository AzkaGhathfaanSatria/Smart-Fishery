// Bantuan bersama untuk grafik recharts

// Titik sumbu waktu tiap beberapa jam, tepat di menit 00
export function timeTicks(series, everyHours = 4) {
  return series
    .filter((p) => {
      const d = new Date(p.ts)
      return d.getMinutes() === 0 && d.getHours() % everyHours === 0
    })
    .map((p) => p.ts)
}

export const tooltipStyle = {
  background: '#fff',
  border: '1.5px solid var(--ink)',
  borderRadius: 12,
  fontFamily: 'var(--f-body)',
  fontSize: 13,
}
