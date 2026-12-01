import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import mqttLib from 'mqtt'
import { AppContext } from './AppContext'
import { defaultSettings, defaultFeeding, defaultMqtt } from '../data/defaults'
import { initialDrain, stepDrain } from '../lib/drain'
import { dateKey } from '../lib/format'

/*
  Kontrak MQTT dengan firmware ESP32 (awalan topic diatur di Pengaturan):

    <prefix>/telemetry   ESP32 -> web   {"temp":28.3,"turbidity":24,"flow":0.0}
                         dikirim tiap 1-2 detik. flow dalam L/menit.
    <prefix>/event/feed  ESP32 -> web   {"source":"auto","slot":"07:00"}
                         atau {"source":"manual"} setelah servo bergerak.
    <prefix>/cmd/feed    web -> ESP32   {"seconds":3}  (pakan manual)
    <prefix>/config      web -> ESP32   JSON retained berisi jadwal dan ambang.
    <prefix>/status      ESP32 -> web   retained {"online":true,"fw":"1.0.0"}; Last Will
                         mengubahnya menjadi {"online":false} jika ESP32 mati mendadak.
    <prefix>/ota         ESP32 -> web   retained status Safe OTA: versi, TRIAL/VALID,
                         blacklist, hasil cek update terakhir.
    <prefix>/cmd/ota     web -> ESP32   {"action":"check"} untuk cek update sekarang.

  Deteksi pembuangan dijalankan di sini (lib/drain.js), jadi hanya mencatat
  saat halaman terbuka.
*/

const HOUR = 3600000
const KEEP_MS = 72 * HOUR
const STALE_MS = 15000

function load(key, fallback, revive = (v) => v) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? revive(JSON.parse(raw)) : fallback
  } catch {
    return fallback
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* penyimpanan penuh atau tidak tersedia, abaikan */
  }
}

function useStored(key, initial) {
  const [value, setValue] = useState(() => load(key, initial, (v) => ({ ...initial, ...v })))
  const set = useCallback(
    (updater) => {
      setValue((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater
        save(key, next)
        return next
      })
    },
    [key],
  )
  return [value, set]
}

const reviveEvents = (list) => list.map((e) => ({ ...e, start: new Date(e.start), end: new Date(e.end) }))
const reviveNotes = (list) => list.map((n) => ({ ...n, at: new Date(n.at) }))

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '')
// Nilai di luar rentang fisik dianggap tidak terbaca, supaya data aneh tidak merusak grafik
const inRange = (v, lo, hi) => (v != null && v >= lo && v <= hi ? v : null)

const initialDevice = { online: null, fw: null, ota: null }

function readOta(obj) {
  return {
    fw: str(obj.fw, 16),
    board: str(obj.board, 16),
    group: str(obj.group, 16),
    state: ['valid', 'trial', 'updating', 'rollback'].includes(obj.state) ? obj.state : 'valid',
    pending: str(obj.pending, 16),
    attempts: num(obj.attempts) ?? 0,
    max: num(obj.max) ?? 3,
    blacklisted: str(obj.blacklisted, 16),
    lastGood: str(obj.lastGood, 16),
    msg: str(obj.msg, 120),
    at: new Date(),
  }
}

function bucketize(samples, nowMs) {
  const from = nowMs - 24 * HOUR
  const step = 10 * 60000
  const map = new Map()
  for (const s of samples) {
    if (s.ts < from) continue
    const k = Math.floor(s.ts / step) * step
    const b = map.get(k) || { ts: k, t: [], u: [], f: 0 }
    if (s.temp != null) b.t.push(s.temp)
    if (s.turbidity != null) b.u.push(s.turbidity)
    b.f = Math.max(b.f, s.flow ?? 0)
    map.set(k, b)
  }
  const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null)
  return [...map.values()]
    .sort((a, b) => a.ts - b.ts)
    .map((b) => ({ ts: b.ts, temp: avg(b.t), turbidity: avg(b.u), flow: Math.round(b.f * 10) / 10 }))
}

function hourlyLog(samples, events) {
  const map = new Map()
  for (const s of samples) {
    const k = Math.floor(s.ts / HOUR) * HOUR
    const b = map.get(k) || { ts: k, t: [], u: [], f: 0 }
    if (s.temp != null) b.t.push(s.temp)
    if (s.turbidity != null) b.u.push(s.turbidity)
    b.f = Math.max(b.f, s.flow ?? 0)
    map.set(k, b)
  }
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)
  return [...map.values()]
    .sort((a, b) => b.ts - a.ts)
    .map((b) => ({
      timestamp: new Date(b.ts),
      temp: avg(b.t) == null ? null : Math.round(avg(b.t) * 10) / 10,
      turbidity: avg(b.u) == null ? null : Math.round(avg(b.u)),
      flow: Math.round(b.f * 10) / 10,
      draining: events.some((e) => e.end.getTime() >= b.ts && e.start.getTime() < b.ts + HOUR),
    }))
}

export default function AppProvider({ children }) {
  const [settings, setSettings] = useStored('sf.settings', defaultSettings)
  const [feeding, setFeeding] = useStored('sf.feeding', defaultFeeding)
  const [mqtt, setMqtt] = useStored('sf.mqtt', defaultMqtt)

  const [samples, setSamples] = useState(() => load('sf.samples', [], (v) => v))
  const [drainEvents, setDrainEvents] = useState(() => load('sf.drain', [], reviveEvents))
  const [notes, setNotes] = useState(() => load('sf.notes', [], reviveNotes))
  const [feedLog, setFeedLog] = useState(() =>
    load('sf.feedlog', { since: dateKey(new Date()), done: [] }, (v) => v),
  )

  const [link, setLink] = useState('connecting') // connecting | connected | offline
  const [servoOpen, setServoOpen] = useState(false)
  const [device, setDevice] = useState(initialDevice)
  const [drain, setDrain] = useState(initialDrain)
  const [live, setLive] = useState({
    now: new Date(),
    temp: null,
    turbidity: null,
    flow: null,
    turbV: null,
    feeder: null, // Arduino pengendali pakan merespons? null = firmware tidak melaporkan
    recent: [],
    lastSeen: null,
    online: false,
  })

  const settingsRef = useRef(settings)
  const feedingRef = useRef(feeding)
  const drainRef = useRef(initialDrain)
  const clientRef = useRef(null)
  const lastMsgRef = useRef(0)
  const lastTurbRef = useRef(null)
  const recentRef = useRef([])
  const accRef = useRef(null)
  const deviceOnlineRef = useRef(null) // null = belum tahu, true/false dari Last Will
  const servoTimerRef = useRef(null) // penutup tanda "servo terbuka", dibatalkan jika pakan gagal
  const otaSeenRef = useRef(load('sf.otaseen', '', (v) => v))

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])
  useEffect(() => {
    feedingRef.current = feeding
  }, [feeding])

  const prefix = mqtt.topicPrefix.replace(/\/+$/, '')

  const addNote = useCallback((note) => {
    setNotes((prev) => {
      const next = [{ id: `${note.kind}-${Date.now()}`, at: new Date(), ...note }, ...prev].slice(0, 60)
      save('sf.notes', next)
      return next
    })
  }, [])

  const markFed = useCallback((slot) => {
    const key = `${dateKey(new Date())} ${slot}`
    setFeedLog((prev) => {
      if (prev.done.includes(key)) return prev
      const cutoff = dateKey(new Date(Date.now() - 8 * 24 * HOUR))
      const next = { ...prev, done: [...prev.done.filter((k) => k.slice(0, 10) >= cutoff), key] }
      save('sf.feedlog', next)
      return next
    })
  }, [])

  const flushMinute = useCallback(() => {
    const a = accRef.current
    if (!a) return
    accRef.current = null
    const mean = (sum, n) => (n ? Math.round((sum / n) * 10) / 10 : null)
    const point = { ts: a.minute * 60000, temp: mean(a.tSum, a.tN), turbidity: mean(a.uSum, a.uN), flow: a.fMax }
    setSamples((prev) => {
      const cutoff = Date.now() - KEEP_MS
      const next = [...prev.filter((s) => s.ts >= cutoff), point]
      save('sf.samples', next)
      return next
    })
  }, [])

  const onTelemetry = useCallback(
    (obj) => {
      const nowD = new Date()
      const nowMs = nowD.getTime()
      const temp = inRange(num(obj.temp), -55, 125) // DS18B20 putus = -127
      const turbidity = inRange(num(obj.turbidity), 0, 5000)
      const flow = inRange(num(obj.flow), 0, 200) // FS300A maksimum 60 L/menit
      const turbV = inRange(num(obj.turbV), 0, 10)
      const feeder = obj.feeder === 1 || obj.feeder === true ? true : obj.feeder === 0 || obj.feeder === false ? false : null
      if (temp == null && turbidity == null && flow == null && turbV == null) return // bukan telemetri
      if (turbidity != null) lastTurbRef.current = turbidity

      if (deviceOnlineRef.current === false) {
        deviceOnlineRef.current = true // ada data masuk berarti ESP32 hidup lagi
        setDevice((d) => ({ ...d, online: true }))
      }

      const dt = lastMsgRef.current ? Math.min(5000, Math.max(200, nowMs - lastMsgRef.current)) : 1000
      lastMsgRef.current = nowMs

      if (flow != null) {
        const { state, finished } = stepDrain(
          drainRef.current,
          { flow, turbidity: lastTurbRef.current ?? 0 },
          settingsRef.current,
          dt,
          nowD,
        )
        drainRef.current = state
        setDrain(state)
        if (finished) {
          setDrainEvents((prev) => {
            const next = [finished, ...prev].filter((e) => e.end.getTime() >= nowMs - KEEP_MS)
            save('sf.drain', next)
            return next
          })
          const secs = Math.max(1, Math.round(finished.durationS))
          addNote({
            kind: 'buang',
            tone: finished.notes.length ? 'warn' : 'ok',
            text: finished.notes.length
              ? `Pembuangan ${Math.round(finished.volumeL)} L selesai. ${finished.notes.join(', ')}`
              : `Pembuangan ${Math.round(finished.volumeL)} L selesai dalam ${secs} detik`,
          })
        }
      }

      // Rata-rata per menit untuk grafik dan riwayat
      const minute = Math.floor(nowMs / 60000)
      if (accRef.current && accRef.current.minute !== minute) flushMinute()
      const a = (accRef.current ||= { minute, tSum: 0, tN: 0, uSum: 0, uN: 0, fMax: 0 })
      if (temp != null) {
        a.tSum += temp
        a.tN += 1
      }
      if (turbidity != null) {
        a.uSum += turbidity
        a.uN += 1
      }
      if (flow != null) a.fMax = Math.max(a.fMax, flow)

      recentRef.current = [...recentRef.current, flow ?? 0].slice(-90)
      setLive({
        now: nowD,
        temp,
        turbidity,
        flow,
        turbV,
        feeder,
        recent: recentRef.current,
        lastSeen: nowD,
        online: true,
      })
    },
    [addNote, flushMinute],
  )

  const onFeedEvent = useCallback(
    (obj) => {
      const secs = feedingRef.current.servoSeconds
      if (obj.ok === false) {
        // Perintah pakan ditolak atau tidak dijawab Arduino: batalkan tanda "servo terbuka"
        clearTimeout(servoTimerRef.current)
        setServoOpen(false)
        const what = obj.source === 'auto' && typeof obj.slot === 'string' ? `Pakan terjadwal ${obj.slot}` : 'Pakan manual'
        const why =
          obj.reason === 'feeder'
            ? 'Arduino pengendali pakan tidak merespons'
            : obj.reason === 'busy'
              ? 'pengendali pakan masih sibuk'
              : 'perintah ditolak perangkat'
        addNote({ kind: 'pakan', tone: 'warn', text: `${what} gagal: ${why}.` })
        return
      }
      if (obj.source === 'auto' && typeof obj.slot === 'string') {
        markFed(obj.slot)
        addNote({ kind: 'pakan', tone: 'ok', text: `Pakan diberikan sesuai jadwal ${obj.slot}, servo terbuka ${secs} detik` })
      } else {
        addNote({ kind: 'pakan', tone: 'ok', text: `Pakan manual diberikan, servo terbuka ${secs} detik` })
      }
      setServoOpen(true)
      clearTimeout(servoTimerRef.current)
      servoTimerRef.current = setTimeout(() => setServoOpen(false), secs * 1000)
    },
    [addNote, markFed],
  )

  const onStatus = useCallback((obj) => {
    const online = obj.online === true
    deviceOnlineRef.current = online
    setDevice((d) => ({ ...d, online, fw: str(obj.fw, 16) || d.fw }))
    if (!online) setLive((l) => ({ ...l, online: false }))
  }, [])

  const onOta = useCallback(
    (obj) => {
      const ota = readOta(obj)
      setDevice((d) => ({ ...d, ota, fw: ota.fw || d.fw }))

      // Catat ke "Catatan terbaru" hanya jika ada perubahan (pesan retained dikirim ulang tiap halaman dibuka)
      const key = `${ota.fw}|${ota.state}|${ota.blacklisted}`
      const prev = otaSeenRef.current
      if (key === prev) return
      otaSeenRef.current = key
      save('sf.otaseen', key)
      if (!prev) return // laporan pertama, belum ada pembanding
      const [pfw, pstate, pblack] = prev.split('|')
      if (ota.blacklisted && ota.blacklisted !== pblack) {
        addNote({
          kind: 'ota',
          tone: 'warn',
          text: `Update v${ota.blacklisted} gagal dan di-rollback ke v${ota.lastGood || 'stable'}. Versi itu masuk blacklist.`,
        })
      } else if (ota.fw !== pfw) {
        addNote({
          kind: 'ota',
          tone: 'ok',
          text: `Firmware ESP32 menjadi v${ota.fw}${ota.state === 'trial' ? ', masa percobaan' : ''}.`,
        })
      } else if (pstate === 'trial' && ota.state === 'valid') {
        addNote({ kind: 'ota', tone: 'ok', text: `Firmware v${ota.fw} lolos health check dan dinyatakan VALID.` })
      }
    },
    [addNote],
  )

  // Koneksi MQTT: dibuat ulang jika broker, port, atau awalan topic berubah
  useEffect(() => {
    const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(mqtt.broker)
    const url = `${local ? 'ws' : 'wss'}://${mqtt.broker}:${mqtt.port}/mqtt`
    const client = mqttLib.connect(url, {
      clientId: `sf-web-${Math.random().toString(16).slice(2, 10)}`,
      reconnectPeriod: 3000,
      connectTimeout: 8000,
      clean: true,
    })
    clientRef.current = client

    client.on('connect', () => {
      setLink('connected')
      client.subscribe([`${prefix}/telemetry`, `${prefix}/event/feed`, `${prefix}/status`, `${prefix}/ota`])
    })
    client.on('reconnect', () => setLink('connecting'))
    client.on('close', () => setLink('offline'))
    client.on('error', () => setLink('offline'))
    client.on('message', (topic, payload) => {
      let obj
      try {
        obj = JSON.parse(payload.toString())
      } catch {
        return // payload bukan JSON, abaikan
      }
      if (!obj || typeof obj !== 'object') return
      if (topic === `${prefix}/telemetry`) onTelemetry(obj)
      else if (topic === `${prefix}/event/feed`) onFeedEvent(obj)
      else if (topic === `${prefix}/status`) onStatus(obj)
      else if (topic === `${prefix}/ota`) onOta(obj)
    })

    return () => {
      client.end(true)
      clientRef.current = null
      deviceOnlineRef.current = null
      setDevice(initialDevice)
    }
  }, [mqtt.broker, mqtt.port, prefix, onTelemetry, onFeedEvent, onStatus, onOta])

  // Jam dan penanda "tidak ada data"
  useEffect(() => {
    const id = setInterval(() => {
      const nowD = new Date()
      setLive((l) => ({
        ...l,
        now: nowD,
        online: l.lastSeen != null && nowD - l.lastSeen < STALE_MS && deviceOnlineRef.current !== false,
      }))
      if (accRef.current && accRef.current.minute !== Math.floor(nowD.getTime() / 60000)) flushMinute()
    }, 1000)
    return () => clearInterval(id)
  }, [flushMinute])

  // Kirim jadwal dan ambang ke ESP32 (retained, supaya diterima saat ESP32 menyala)
  useEffect(() => {
    const c = clientRef.current
    if (link !== 'connected' || !c) return
    c.publish(
      `${prefix}/config`,
      JSON.stringify({
        feed: { auto: feeding.auto, times: feeding.times, servoSeconds: feeding.servoSeconds },
        drain: {
          minFlow: settings.drainMinFlow,
          minSeconds: settings.drainMinSeconds,
          pulsesPerLiter: settings.flowPulsesPerLiter,
        },
        temp: { min: settings.tempMin, max: settings.tempMax },
      }),
      { retain: true },
    )
  }, [link, prefix, feeding, settings])

  const feedNow = useCallback(() => {
    const c = clientRef.current
    if (!c || !c.connected) return false
    const secs = feedingRef.current.servoSeconds
    c.publish(`${prefix}/cmd/feed`, JSON.stringify({ seconds: secs }))
    setServoOpen(true)
    clearTimeout(servoTimerRef.current)
    servoTimerRef.current = setTimeout(() => setServoOpen(false), secs * 1000)
    return true
  }, [prefix])

  const checkOta = useCallback(() => {
    const c = clientRef.current
    if (!c || !c.connected) return false
    c.publish(`${prefix}/cmd/ota`, JSON.stringify({ action: 'check' }))
    return true
  }, [prefix])

  const series = useMemo(() => bucketize(samples, live.now.getTime()), [samples, live.now])
  const log = useMemo(() => hourlyLog(samples, drainEvents), [samples, drainEvents])
  const today = dateKey(live.now)
  const fedToday = useMemo(
    () => feedLog.done.filter((k) => k.startsWith(today)).map((k) => k.slice(11)),
    [feedLog, today],
  )

  const value = {
    settings,
    setSettings,
    feeding,
    setFeeding,
    mqtt,
    setMqtt,
    link,
    live,
    drain,
    drainEvents,
    notes,
    feedLog,
    fedToday,
    servoOpen,
    series,
    log,
    feedNow,
    device,
    checkOta,
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
