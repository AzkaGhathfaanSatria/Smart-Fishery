// Nilai awal pengaturan. Sesuaikan dengan hasil uji di kolam sebenarnya.

export const defaultSettings = {
  tempMin: 25, // °C
  tempMax: 32, // °C
  turbidityWarn: 40, // NTU (estimasi, sensor analog belum dikalibrasi)
  turbidityMax: 50, // NTU
  drainMinFlow: 1, // L/menit — batas bawah FS300A
  drainMinSeconds: 10, // detik debit harus bertahan sebelum dianggap pembuangan
  drainMaxVolume: 500, // L per kejadian
  flowPulsesPerLiter: 330, // perkiraan awal, kalibrasi dengan menakar air asli
}

export const defaultFeeding = {
  auto: true,
  times: ['07:00', '12:00', '17:00'],
  servoSeconds: 3, // lama servo membuka katup pakan
}

// Broker publik: siapa pun yang tahu awalan topic bisa membaca data dan menekan pakan.
// Isi VITE_TOPIC_PREFIX di file .env (tidak ikut di-commit), lihat .env.example.
export const PLACEHOLDER_PREFIX = 'smartfishery/ganti-dengan-awalan-acakmu'
// Awalan yang pernah tertulis di repo publik, jadi dianggap bocor
const LEAKED_PREFIXES = ['smartfishery/azka-a1-7f3k']

export const defaultMqtt = {
  broker: 'broker.hivemq.com',
  port: 8884,
  topicPrefix: import.meta.env.VITE_TOPIC_PREFIX || PLACEHOLDER_PREFIX,
}

export function weakPrefix(prefix) {
  const p = prefix.replace(/\/+$/, '')
  if (p === PLACEHOLDER_PREFIX) return 'Awalan topic masih bawaan. Ganti dengan awalan acak milikmu.'
  if (LEAKED_PREFIXES.includes(p)) return 'Awalan ini pernah tertulis di repo publik. Ganti dengan awalan acak yang baru.'
  if (p.length < 20) return 'Awalan terlalu pendek dan mudah ditebak. Pakai minimal 20 karakter acak.'
  return ''
}

export const devices = [
  { key: 'esp', name: 'ESP32 + expansion board', role: 'Pengendali dan WiFi' },
  { key: 'temp', name: 'DS18B20 waterproof', role: 'Suhu air' },
  { key: 'flow', name: 'Water flow FS300A G3/4', role: 'Debit 1–60 L/menit' },
  { key: 'turb', name: 'Turbidity SEN0175', role: 'Kekeruhan, output analog (belum dikonfirmasi)' },
  { key: 'servo', name: 'Arduino + servo pakan', role: 'Terhubung ke ESP32 lewat kabel serial' },
]

export function tempStatus(value, s) {
  if (value < s.tempMin - 1 || value > s.tempMax + 1) return { tone: 'bad', label: 'Di luar batas' }
  if (value < s.tempMin || value > s.tempMax) return { tone: 'warn', label: 'Waspada' }
  return { tone: 'ok', label: 'Ideal' }
}

export function turbidityStatus(value, s) {
  if (value >= s.turbidityMax) return { tone: 'bad', label: 'Keruh' }
  if (value >= s.turbidityWarn) return { tone: 'warn', label: 'Agak keruh' }
  return { tone: 'ok', label: 'Jernih' }
}
