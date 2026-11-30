// Garis kecil debit beberapa menit terakhir
export default function FlowSpark({ values, max = 30 }) {
  const w = 200
  const h = 52
  const top = Math.max(max, ...values, 1)
  const pts = values.map((v, i) => {
    const x = values.length > 1 ? (i / (values.length - 1)) * w : 0
    const y = h - 3 - (v / top) * (h - 8)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const line = pts.join(' ')
  const area = pts.length ? `0,${h} ${line} ${w},${h}` : ''

  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2={w} y1={h - 1} y2={h - 1} stroke="var(--line-strong)" strokeWidth="1" />
      {pts.length > 1 && (
        <>
          <polygon points={area} fill="#3566D6" fillOpacity="0.18" />
          <polyline
            points={line}
            fill="none"
            stroke="#3566D6"
            strokeWidth="2"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </>
      )}
    </svg>
  )
}
