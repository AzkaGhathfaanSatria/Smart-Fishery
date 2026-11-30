import { waterColor } from './waterColor'
import { clamp } from '../lib/format'

// Gelas ukur sebagai "sampel air" kolam:
//  - warna air mengikuti kekeruhan
//  - cakram hitam-putih di dalam air makin samar saat air makin keruh
//  - skala di kanan menunjukkan suhu, dengan pita zona dari pengaturan
const T_MIN = 20
const T_MAX = 36
const Y_TOP = 40
const Y_BOTTOM = 330

const yFor = (v) => Y_BOTTOM - ((clamp(v, T_MIN, T_MAX) - T_MIN) / (T_MAX - T_MIN)) * (Y_BOTTOM - Y_TOP)

export default function Beaker({ temp, turbidity, settings, empty = false }) {
  const water = waterColor(turbidity)
  const discOpacity = clamp(1 - turbidity / 70, 0.1, 1)
  const ticks = [20, 24, 28, 32, 36]

  return (
    <svg
      className={`beaker${empty ? ' is-empty' : ''}`}
      viewBox="0 0 250 370"
      role="img"
      aria-label={
        empty
          ? 'Sampel air: menunggu data dari sensor'
          : `Sampel air: suhu ${temp.toFixed(1)} derajat Celsius, kekeruhan ${Math.round(turbidity)} NTU`
      }
    >
      <defs>
        <clipPath id="glass-inner">
          <path d="M62 32 L62 320 Q62 338 80 338 L160 338 Q178 338 178 320 L178 32 Z" />
        </clipPath>
        <linearGradient id="shine" x1="0" x2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="0.35" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>

      <g clipPath="url(#glass-inner)">
        <rect x="62" y="96" width="116" height="250" fill={water} style={{ transition: 'fill 1.2s' }} />
        <g className="beaker-wave">
          <path
            d="M0 96 Q15 88 30 96 T60 96 T90 96 T120 96 T150 96 T180 96 T210 96 T240 96 T270 96 V110 H0 Z"
            fill={water}
            style={{ transition: 'fill 1.2s' }}
          />
        </g>
        <g opacity={discOpacity} style={{ transition: 'opacity 1.2s' }}>
          <circle cx="120" cy="262" r="30" fill="#fff" />
          <path d="M120 262 V232 A30 30 0 0 1 150 262 Z" fill="#12303a" />
          <path d="M120 262 V292 A30 30 0 0 1 90 262 Z" fill="#12303a" />
        </g>
        <circle className="bubble b1" cx="88" cy="320" r="3" fill="#fff" fillOpacity="0.7" />
        <circle className="bubble b2" cx="140" cy="326" r="2.2" fill="#fff" fillOpacity="0.7" />
        <circle className="bubble b3" cx="112" cy="330" r="2.6" fill="#fff" fillOpacity="0.7" />
        <rect x="62" y="32" width="116" height="310" fill="url(#shine)" />
      </g>

      <path
        d="M62 32 L62 320 Q62 338 80 338 L160 338 Q178 338 178 320 L178 32"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M54 32 H62 M178 32 H186" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" />

      {/* Skala suhu */}
      <g>
        <rect x="200" y={Y_TOP} width="9" height={Y_BOTTOM - Y_TOP} rx="4.5" fill="#F2C7BD" />
        <rect
          x="200"
          y={yFor(settings.tempMax + 1)}
          width="9"
          height={yFor(settings.tempMin - 1) - yFor(settings.tempMax + 1)}
          fill="#F4DC95"
        />
        <rect
          x="200"
          y={yFor(settings.tempMax)}
          width="9"
          height={yFor(settings.tempMin) - yFor(settings.tempMax)}
          fill="#8FCFA9"
        />
        {ticks.map((t) => (
          <g key={t}>
            <line x1="209" x2="215" y1={yFor(t)} y2={yFor(t)} stroke="var(--ink-2)" strokeWidth="1.5" />
            <text x="219" y={yFor(t) + 4} fontSize="12" fill="var(--ink-2)">
              {t}
            </text>
          </g>
        ))}
        <g style={{ transform: `translateY(${yFor(temp)}px)`, transition: 'transform 1s ease' }}>
          <polygon points="188,-8 200,0 188,8" fill="var(--ink)" />
          <circle cx="204.5" cy="0" r="7" fill="#fff" stroke="var(--ink)" strokeWidth="2.5" />
        </g>
      </g>
    </svg>
  )
}
