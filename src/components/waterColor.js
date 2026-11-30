// Warna air: jernih kebiruan saat kekeruhan rendah, cokelat keruh saat tinggi.
const CLEAR = [127, 208, 224]
const MURKY = [169, 136, 90]

export function waterColor(turbidity, maxNtu = 120) {
  const t = Math.max(0, Math.min(1, turbidity / maxNtu))
  const c = CLEAR.map((v, i) => Math.round(v + (MURKY[i] - v) * t))
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}
