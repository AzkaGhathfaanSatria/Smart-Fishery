#!/usr/bin/env node
// Simulator ESP32: mengirim data palsu dengan kontrak MQTT yang sama persis seperti firmware.
// Dipakai untuk menguji dashboard tanpa perangkat.
//
//   npm run broker                 (terminal 1, broker lokal)
//   npm run sim                    (terminal 2, skenario demo bergilir)
//   npm run sim -- --scenario drain --ota rollback
//
// Opsi:
//   --broker mqtt://localhost:1883   (HiveMQ publik: mqtt://broker.hivemq.com:1883)
//   --prefix smartfishery/xxxx       (default: VITE_TOPIC_PREFIX dari .env, lalu "smartfishery/lokal")
//   --scenario demo|normal|hot|cold|turbid|drain|notemp|noturb|offline
//   --ota uptodate|update|rollback|blacklisted   hasil saat tombol "Cek pembaruan" ditekan
//   --fw 1.1.0                        versi firmware awal yang dilaporkan
//   --feeder on|off                   Arduino pengendali pakan merespons atau tidak. "off" membuat
//                                     pakan gagal (ok:false) dan tombol pakan di web dinonaktifkan
//
// Skenario:
//   demo     bergilir: normal -> pembuangan -> keruh -> panas (tiap beberapa detik)
//   notemp   sensor suhu putus (suhu hilang dari telemetri)
//   noturb   sensor kekeruhan tidak dapat daya (turbidity hilang, turbV mendekati 0)
//   offline  data berhenti mendadak setelah 15 detik; Last Will menandai ESP32 offline
import { readFileSync, existsSync } from 'node:fs'
import mqtt from 'mqtt'

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

function envPrefix() {
  if (!existsSync('.env')) return null
  const m = readFileSync('.env', 'utf8').match(/^VITE_TOPIC_PREFIX=(.+)$/m)
  return m ? m[1].trim() : null
}

const broker = arg('broker', 'mqtt://localhost:1883')
const prefix = arg('prefix', envPrefix() || 'smartfishery/lokal').replace(/\/+$/, '')
const scenario = arg('scenario', 'demo')
const otaMode = arg('ota', 'uptodate')
const feederOn = arg('feeder', 'on') !== 'off'
let fw = arg('fw', '1.0.0')

const T = {
  telemetry: `${prefix}/telemetry`,
  feed: `${prefix}/event/feed`,
  status: `${prefix}/status`,
  ota: `${prefix}/ota`,
  cmdFeed: `${prefix}/cmd/feed`,
  cmdOta: `${prefix}/cmd/ota`,
  config: `${prefix}/config`,
}

const client = mqtt.connect(broker, {
  clientId: `sf-sim-${Math.random().toString(16).slice(2, 8)}`,
  will: { topic: T.status, payload: JSON.stringify({ online: false }), retain: true, qos: 1 },
  reconnectPeriod: 3000,
})

let paused = false // true saat "reboot" simulasi
const ota = { state: 'valid', pending: '', attempts: 0, blacklisted: '', lastGood: fw, msg: 'Belum pernah cek' }
const feedCfg = { auto: true, times: [], servoSeconds: 3 }
let lastFeedKey = ''

const j = (o) => JSON.stringify(o)
const log = (...a) => console.log(new Date().toLocaleTimeString('id-ID'), ...a)

function publishOta() {
  client.publish(T.ota, j({ fw, board: 'esp32', group: 'sim', max: 3, ...ota }), { retain: true })
}
function publishStatus(online) {
  client.publish(T.status, j(online ? { online: true, fw } : { online: false }), { retain: true })
}

client.on('connect', () => {
  log(`tersambung ke ${broker}`)
  log(`prefix: ${prefix} | skenario: ${scenario} | OTA saat dicek: ${otaMode}`)
  client.subscribe([T.cmdFeed, T.cmdOta, T.config])
  publishStatus(true)
  publishOta()
})
client.on('error', (e) => log('error:', e.message))

// ---------- skenario sensor ----------
const phases = [
  { name: 'normal', secs: 20 },
  { name: 'drain', secs: 30 },
  { name: 'normal', secs: 10 },
  { name: 'turbid', secs: 25 },
  { name: 'hot', secs: 20 },
]
const demoTotal = phases.reduce((s, p) => s + p.secs, 0)

function currentScenario(t) {
  if (scenario !== 'demo') return scenario
  let x = t % demoTotal
  for (const p of phases) {
    if (x < p.secs) return p.name
    x -= p.secs
  }
  return 'normal'
}

const wobble = (t, amp, period) => amp * Math.sin((2 * Math.PI * t) / period)
let t0 = Date.now() / 1000
let lastPhase = ''

function sample() {
  const t = Date.now() / 1000 - t0
  const sc = currentScenario(t)
  if (sc !== lastPhase) {
    lastPhase = sc
    log(`skenario: ${sc}`)
    if (sc === 'drain') t0 = Date.now() / 1000 - (scenario === 'demo' ? 20 : 0) // mulai pembuangan segera
  }
  const s = { temp: 28.4 + wobble(t, 0.3, 40), turbidity: 22 + wobble(t, 3, 30), turbV: 4.12, flow: 0, feeder: feederOn ? 1 : 0 }
  if (sc === 'hot') s.temp = 33.8 + wobble(t, 0.2, 20)
  if (sc === 'cold') s.temp = 23.2 + wobble(t, 0.2, 20)
  if (sc === 'turbid') Object.assign(s, { turbidity: 58 + wobble(t, 4, 15), turbV: 3.4 })
  if (sc === 'drain') {
    const x = (t - (scenario === 'demo' ? 20 : 5)) % 40
    if (x >= 0 && x < 18) Object.assign(s, { flow: 17.5 + wobble(t, 1.2, 5), turbidity: 48 + wobble(t, 6, 8), turbV: 3.7 })
  }
  if (sc === 'notemp') delete s.temp
  if (sc === 'noturb') {
    delete s.turbidity
    s.turbV = 0.04
  }
  for (const k of ['temp', 'turbidity', 'turbV', 'flow']) if (k in s) s[k] = Math.round(s[k] * 100) / 100
  return s
}

setInterval(() => {
  if (!client.connected || paused) return
  const t = Date.now() / 1000 - t0
  if (scenario === 'offline' && t > 15) {
    if (!offlineDone) {
      offlineDone = true
      log('data berhenti mendadak (menutup soket tanpa DISCONNECT, Last Will akan terbit)')
      client.stream.destroy()
      client.options.reconnectPeriod = 0
    }
    return
  }
  client.publish(T.telemetry, j(sample()))
}, 1000)
let offlineDone = false

// ---------- pakan ----------
function feed(source, slot) {
  const base = slot ? { source, slot } : { source }
  if (!feederOn) {
    log(`pakan ${source}${slot ? ' ' + slot : ''} GAGAL: Arduino tidak merespons`)
    client.publish(T.feed, j({ ...base, ok: false, reason: 'feeder' }))
    return
  }
  log(`pakan ${source}${slot ? ' ' + slot : ''}`)
  client.publish(T.feed, j(base))
}

setInterval(() => {
  if (!feedCfg.auto || paused) return
  const d = new Date()
  const slot = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const key = `${d.toDateString()} ${slot}`
  if (feedCfg.times.includes(slot) && key !== lastFeedKey) {
    lastFeedKey = key
    feed('auto', slot)
  }
}, 1000)

// ---------- OTA (meniru urutan di firmware) ----------
function after(ms, fn) {
  setTimeout(fn, ms)
}

function reboot(newFw, then) {
  paused = true
  publishStatus(false)
  log(`reboot ke v${newFw}...`)
  after(3000, () => {
    fw = newFw
    paused = false
    publishStatus(true)
    then()
  })
}

function checkUpdate() {
  if (otaMode === 'uptodate') {
    ota.msg = `Sudah terbaru (v${fw})`
    return publishOta()
  }
  if (otaMode === 'blacklisted') {
    ota.blacklisted = '1.2.0'
    ota.msg = 'v1.2.0 ada di blacklist (pernah gagal), diabaikan'
    return publishOta()
  }
  const next = otaMode === 'update' ? '1.1.0' : '1.2.0'
  ota.state = 'updating'
  ota.msg = `Mengunduh v${next}`
  publishOta()
  after(3000, () => {
    ota.pending = next
    ota.attempts = 0
    ota.msg = `v${next} terpasang, reboot ke masa percobaan`
    reboot(next, () => {
      ota.state = 'trial'
      ota.attempts = 1
      publishOta()
      after(3000, () => {
        if (otaMode === 'update') {
          Object.assign(ota, { state: 'valid', pending: '', attempts: 0, lastGood: next, msg: `v${next} lolos health check (VALID)` })
          log(`v${next} VALID`)
          publishOta()
        } else {
          Object.assign(ota, { state: 'rollback', blacklisted: next, msg: `Rollback v${next}: health check gagal` })
          log(`health check gagal, rollback dari v${next}`)
          publishOta()
          after(3000, () =>
            reboot(ota.lastGood, () => {
              Object.assign(ota, { state: 'valid', pending: '', attempts: 0 })
              publishOta()
            }),
          )
        }
      })
    })
  })
}

client.on('message', (topic, payload) => {
  let o
  try {
    o = JSON.parse(payload.toString())
  } catch {
    return
  }
  if (topic === T.cmdFeed && !paused) feed('manual')
  else if (topic === T.cmdOta && o.action === 'check') {
    log('perintah cek update dari dashboard')
    checkUpdate()
  } else if (topic === T.config && o.feed) {
    Object.assign(feedCfg, { auto: !!o.feed.auto, times: o.feed.times || [], servoSeconds: o.feed.servoSeconds || 3 })
    log(`config diterima: pakan ${feedCfg.auto ? 'otomatis' : 'manual'} ${feedCfg.times.join(', ')}`)
  }
})

process.on('SIGINT', () => {
  publishStatus(false)
  setTimeout(() => process.exit(0), 200)
})
