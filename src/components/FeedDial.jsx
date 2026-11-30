import { countdown, minutesOfDay, nextFeeding } from '../lib/format'

// Dial 24 jam: tengah malam di atas, searah jarum jam.
const C = 180
const R_OUT = 142
const R_IN = 112
const R_MID = 127

const angle = (min) => (min / 1440) * Math.PI * 2
const px = (r, min) => C + r * Math.sin(angle(min))
const py = (r, min) => C - r * Math.cos(angle(min))

function sector(fromMin, toMin) {
  const large = toMin - fromMin > 720 ? 1 : 0
  return [
    `M ${px(R_OUT, fromMin)} ${py(R_OUT, fromMin)}`,
    `A ${R_OUT} ${R_OUT} 0 ${large} 1 ${px(R_OUT, toMin)} ${py(R_OUT, toMin)}`,
    `L ${px(R_IN, toMin)} ${py(R_IN, toMin)}`,
    `A ${R_IN} ${R_IN} 0 ${large} 0 ${px(R_IN, fromMin)} ${py(R_IN, fromMin)}`,
    'Z',
  ].join(' ')
}

export default function FeedDial({ times, fedToday, now }) {
  const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60
  const next = nextFeeding(times, now)
  const hours = Array.from({ length: 24 }, (_, h) => h)

  return (
    <svg
      className="dial"
      viewBox="0 0 360 360"
      role="img"
      aria-label={next ? `Jadwal pakan berikutnya pukul ${next.time}` : 'Belum ada jadwal pakan'}
    >
      <path d={sector(0, 360)} fill="#D5DFEE" />
      <path d={sector(1080, 1440)} fill="#D5DFEE" />
      <path d={sector(360, 1080)} fill="#FFE8B0" />
      <circle cx={C} cy={C} r={R_OUT} fill="none" stroke="var(--ink)" strokeWidth="2.5" />
      <circle cx={C} cy={C} r={R_IN} fill="#fff" stroke="var(--ink)" strokeWidth="2.5" />

      {hours.map((h) => (
        <line
          key={h}
          x1={px(R_IN - 2, h * 60)}
          y1={py(R_IN - 2, h * 60)}
          x2={px(R_IN - (h % 6 === 0 ? 14 : 8), h * 60)}
          y2={py(R_IN - (h % 6 === 0 ? 14 : 8), h * 60)}
          stroke="var(--ink-2)"
          strokeWidth={h % 6 === 0 ? 2.5 : 1.5}
        />
      ))}
      {[0, 6, 12, 18].map((h) => (
        <text
          key={h}
          x={px(R_IN - 26, h * 60)}
          y={py(R_IN - 26, h * 60) + 5}
          textAnchor="middle"
          fontSize="14"
          fontWeight="600"
          fill="var(--ink-2)"
        >
          {String(h).padStart(2, '0')}
        </text>
      ))}

      {/* Penanda posisi jam sekarang */}
      <polygon
        points={`${px(R_IN + 1, nowMin)},${py(R_IN + 1, nowMin)} ${px(R_IN - 16, nowMin - 14)},${py(R_IN - 16, nowMin - 14)} ${px(R_IN - 16, nowMin + 14)},${py(R_IN - 16, nowMin + 14)}`}
        fill="var(--ink)"
      />

      {times.map((t) => {
        const m = minutesOfDay(t)
        const done = fedToday.includes(t)
        const isNext = next && !next.tomorrow && next.time === t
        return (
          <g key={t}>
            <circle
              cx={px(R_MID, m)}
              cy={py(R_MID, m)}
              r="12"
              fill={done ? 'var(--amber)' : '#fff'}
              stroke="var(--ink)"
              strokeWidth="2.5"
              strokeDasharray={done ? undefined : '4 3'}
              className={isNext ? 'dial-next' : undefined}
            />
            {done && (
              <path
                d={`M ${px(R_MID, m) - 5} ${py(R_MID, m)} l 4 4 l 7 -8`}
                fill="none"
                stroke="var(--ink)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            <text
              x={px(R_OUT + 24, m)}
              y={py(R_OUT + 24, m) + 5}
              textAnchor="middle"
              fontSize="14"
              fontWeight="700"
              fill="var(--ink)"
            >
              {t}
            </text>
          </g>
        )
      })}

      <text x={C} y={C - 20} textAnchor="middle" fontSize="13" fill="var(--ink-2)">
        {next ? (next.tomorrow ? 'Besok pukul' : 'Pakan berikutnya') : 'Belum ada jadwal'}
      </text>
      <text x={C} y={C + 14} textAnchor="middle" fontSize="38" fontWeight="800" fill="var(--ink)" className="dial-time">
        {next ? next.time : '--:--'}
      </text>
      {next && (
        <text x={C} y={C + 36} textAnchor="middle" fontSize="13" fill="var(--ink-2)">
          dalam {countdown(next.at - now)}
        </text>
      )}
    </svg>
  )
}
