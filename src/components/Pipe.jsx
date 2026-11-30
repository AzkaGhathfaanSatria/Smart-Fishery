import { waterColor } from './waterColor'

// Saluran buang dari kolam ke luar. Rotor FS300A berputar lebih cepat saat
// debit naik, dan warna air di pipa mengikuti kekeruhan dari SEN0175.
export default function Pipe({ flow, turbidity, flowing }) {
  const water = waterColor(turbidity)
  const spin = flowing ? Math.max(0.25, 2.2 - flow / 12) : 0
  const dash = flowing ? Math.max(0.3, 2.4 - flow / 10) : 0
  const motion = (s) => ({ animationDuration: `${s || 1}s`, animationPlayState: s ? 'running' : 'paused' })

  return (
    <svg
      className="pipe"
      viewBox="0 16 900 190"
      role="img"
      aria-label={flowing ? `Air mengalir ${flow.toFixed(1)} liter per menit` : 'Tidak ada aliran'}
    >
      {/* Kolam */}
      <rect x="8" y="50" width="170" height="140" rx="18" fill="#DDF0F4" stroke="var(--ink)" strokeWidth="3" />
      <path
        d="M9.5 92 Q31 82 52 92 T96 92 T140 92 T176.5 92 V172 Q176.5 188.5 160 188.5 H26 Q9.5 188.5 9.5 172 Z"
        fill="#9AD3E0"
        opacity="0.9"
      />
      <text x="93" y="142" textAnchor="middle" fontSize="20" fontWeight="700" fill="var(--ink)">
        Kolam A1
      </text>

      {/* Badan pipa */}
      <rect x="170" y="88" width="720" height="52" rx="8" fill="#C9D8DC" stroke="var(--ink)" strokeWidth="3" />
      <rect x="170" y="98" width="720" height="32" fill="#F4FAFB" />
      <rect
        x="170"
        y="98"
        width="720"
        height="32"
        fill={water}
        opacity={flowing ? 0.95 : 0.18}
        style={{ transition: 'opacity 0.8s, fill 1.2s' }}
      />
      <line className="stream" x1="176" x2="886" y1="108" y2="108" style={motion(dash)} opacity={flowing ? 1 : 0} />
      <line className="stream s2" x1="176" x2="886" y1="121" y2="121" style={motion(dash)} opacity={flowing ? 1 : 0} />

      {/* FS300A */}
      <g>
        <rect x="318" y="64" width="84" height="100" rx="14" fill="#fff" stroke="var(--ink)" strokeWidth="3" />
        <g transform="translate(360 114)">
          <g className="rotor" style={motion(spin)}>
            <circle r="3.5" fill="var(--ink)" />
            <path d="M0 0 L0 -26 Q14 -22 10 -8 Z" fill="var(--blue)" />
            <path d="M0 0 L26 0 Q22 14 8 10 Z" fill="var(--blue)" />
            <path d="M0 0 L0 26 Q-14 22 -10 8 Z" fill="var(--blue)" />
            <path d="M0 0 L-26 0 Q-22 -14 -8 -10 Z" fill="var(--blue)" />
          </g>
        </g>
      </g>

      {/* SEN0175 */}
      <g>
        <rect x="598" y="40" width="22" height="60" rx="6" fill="var(--ink)" />
        <rect x="586" y="26" width="46" height="22" rx="8" fill="#fff" stroke="var(--ink)" strokeWidth="3" />
        <circle cx="609" cy="37" r="4" fill={flowing ? 'var(--ok)' : '#9DB2B8'} />
        <rect x="598" y="96" width="22" height="36" rx="4" fill={water} stroke="var(--ink)" strokeWidth="3" />
      </g>

      {/* Tetesan di ujung pipa */}
      <g opacity={flowing ? 1 : 0}>
        <circle className="drop" cx="870" cy="150" r="5" fill={water} />
        <circle className="drop d2" cx="852" cy="150" r="4" fill={water} />
        <circle className="drop d3" cx="878" cy="150" r="3.5" fill={water} />
      </g>
    </svg>
  )
}
