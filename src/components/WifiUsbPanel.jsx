import { useCallback, useEffect, useRef, useState } from 'react'
import Chip from './Chip'

const BAUD = 115200
const supported = typeof navigator !== 'undefined' && 'serial' in navigator
const bytes = (s) => new TextEncoder().encode(s).length

function explain(e) {
  if (e?.name === 'NetworkError') {
    return 'Port tidak bisa dibuka. Tutup Serial Monitor Arduino IDE (atau program lain) yang sedang memakai port ini, lalu coba lagi.'
  }
  if (e?.name === 'InvalidStateError') return 'Port sudah terbuka. Cabut kabel USB, colok lagi, lalu coba lagi.'
  return e?.message || 'Terjadi kesalahan.'
}

// Membuka port serial dan membaca per baris. Mengembalikan { send, close }.
async function openSerial(onLine, onClose) {
  const port = await navigator.serial.requestPort()
  await port.open({ baudRate: BAUD })
  try {
    // Cegah papan restart karena sinyal DTR/RTS (tidak semua adaptor mendukung)
    await port.setSignals({ dataTerminalReady: false, requestToSend: false })
  } catch {
    /* abaikan */
  }
  const decoder = new TextDecoderStream()
  const closed = port.readable.pipeTo(decoder.writable).catch(() => {})
  const reader = decoder.readable.getReader()
  const writer = port.writable.getWriter()
  const enc = new TextEncoder()
  let buf = ''
  ;(async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += value
        let i = buf.indexOf('\n')
        while (i >= 0) {
          onLine(buf.slice(0, i).replace(/\r$/, ''))
          buf = buf.slice(i + 1)
          i = buf.indexOf('\n')
        }
        if (buf.length > 4000) buf = ''
      }
    } catch {
      /* kabel dicabut */
    }
    onClose()
  })()
  return {
    send: (text) => writer.write(enc.encode(text)),
    async close() {
      try {
        await reader.cancel()
      } catch {
        /* abaikan */
      }
      await closed
      try {
        writer.releaseLock()
      } catch {
        /* abaikan */
      }
      try {
        await port.close()
      } catch {
        /* abaikan */
      }
    },
  }
}

export default function WifiUsbPanel() {
  const conn = useRef(null)
  const pending = useRef(null)
  const queue = useRef(Promise.resolve())
  const alive = useRef(true)

  const [state, setState] = useState('idle') // idle | connecting | ready
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [scan, setScan] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [ssid, setSsid] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState([])

  const handleLine = useCallback((line) => {
    if (line.startsWith('SF ')) {
      try {
        const msg = JSON.parse(line.slice(3))
        const p = pending.current
        if (p && msg.cmd === p.cmd) p.resolve(msg)
        return
      } catch {
        /* bukan JSON: catat saja */
      }
    }
    setLog((l) => [...l.slice(-39), line])
  }, [])

  const handleClose = useCallback(() => {
    conn.current = null
    if (!alive.current) return
    setState('idle')
    setInfo(null)
    setScan(null)
  }, [])

  // Satu perintah dalam satu waktu, supaya balasan tidak tertukar
  const request = useCallback((payload, timeout = 5000) => {
    const run = () =>
      new Promise((resolve, reject) => {
        const c = conn.current
        if (!c) {
          reject(new Error('USB belum terhubung.'))
          return
        }
        const done = () => {
          clearTimeout(timer)
          pending.current = null
        }
        const timer = setTimeout(() => {
          pending.current = null
          reject(new Error('Alat tidak menjawab.'))
        }, timeout)
        pending.current = {
          cmd: payload.cmd,
          resolve: (m) => {
            done()
            resolve(m)
          },
        }
        c.send(`SF ${JSON.stringify(payload)}\n`).catch((e) => {
          done()
          reject(e)
        })
      })
    const p = queue.current.then(run)
    queue.current = p.catch(() => {})
    return p
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      conn.current?.close()
    }
  }, [])

  async function connect() {
    setError('')
    setNotice('')
    setState('connecting')
    try {
      conn.current = await openSerial(handleLine, handleClose)
    } catch (e) {
      setState('idle')
      if (e?.name !== 'NotFoundError') setError(explain(e)) // NotFoundError = pengguna membatalkan
      return
    }
    // Banyak papan restart saat port dibuka, jadi tanya berulang sampai alat menjawab
    for (let i = 0; i < 12; i++) {
      if (!conn.current) return
      try {
        const m = await request({ cmd: 'hello' }, 1500)
        setInfo(m)
        setState('ready')
        return
      } catch {
        /* coba lagi */
      }
    }
    setError(
      'Alat tidak menjawab. Pastikan firmware terbaru (dengan fitur WiFi USB) sudah di-upload dan port tidak dipakai program lain.',
    )
    await disconnect()
  }

  async function disconnect() {
    const c = conn.current
    conn.current = null
    setState('idle')
    setInfo(null)
    setScan(null)
    if (c) await c.close()
  }

  async function doScan() {
    setError('')
    setScanning(true)
    try {
      const m = await request({ cmd: 'wifi.scan' }, 20000)
      setScan(m.list || [])
    } catch (e) {
      setError(explain(e))
    }
    setScanning(false)
  }

  async function save() {
    const name = ssid.trim()
    if (!name) {
      setError('Isi nama WiFi (SSID).')
      return
    }
    if (bytes(name) > 32 || bytes(pass) > 63) {
      setError('Nama WiFi maksimal 32 byte dan password maksimal 63 byte.')
      return
    }
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const first = await request({ cmd: 'wifi.add', ssid: name, pass }, 6000)
      if (!first.ok) throw new Error(first.err || 'Alat menolak perintah.')
      setInfo(first)
      setNotice(`Tersimpan. Alat mencoba tersambung ke ${name}...`)
      // Tunggu sampai tersambung (maks sekitar 45 detik)
      for (let i = 0; i < 18 && alive.current && conn.current; i++) {
        await new Promise((r) => setTimeout(r, 2500))
        const m = await request({ cmd: 'status' }, 4000)
        setInfo(m)
        if (m.connected) {
          setNotice(
            m.ssid === name
              ? `Tersambung ke ${m.ssid} (${m.ip}).`
              : `WiFi ${name} belum bisa dipakai, alat tersambung ke ${m.ssid}. Periksa password dan pastikan WiFi 2.4 GHz.`,
          )
          setPass('')
          setBusy(false)
          return
        }
      }
      setNotice('')
      setError(`Belum tersambung ke ${name}. Periksa password, pastikan WiFi 2.4 GHz dan sinyalnya cukup, lalu coba lagi.`)
    } catch (e) {
      setNotice('')
      setError(explain(e))
    }
    setBusy(false)
  }

  async function remove(i) {
    setError('')
    try {
      const m = await request({ cmd: 'wifi.del', i }, 5000)
      if (!m.ok) throw new Error(m.err || 'Gagal menghapus.')
      setInfo(m)
    } catch (e) {
      setError(explain(e))
    }
  }

  function onEnter(e) {
    // Panel ini berada di dalam <form> Pengaturan: cegah Enter menyimpan form itu
    if (e.key === 'Enter') {
      e.preventDefault()
      if (!busy) save()
    }
  }

  if (!supported) {
    return (
      <p className="muted">
        Browser ini tidak mendukung Web Serial. Buka dashboard di Chrome atau Edge pada laptop atau PC. Firefox, Safari, dan
        browser HP tidak bisa.
      </p>
    )
  }

  return (
    <div className="firmware">
      {state !== 'ready' ? (
        <>
          <p className="muted">
            1. Colok ESP32 ke laptop dengan kabel USB data. 2. Tutup Serial Monitor Arduino IDE. 3. Klik tombol di bawah dan
            pilih port ESP32 (biasanya CP210x atau CH340). Alat tidak perlu sedang online.
          </p>
          <div className="firmware-actions">
            <button type="button" className="btn" onClick={connect} disabled={state === 'connecting'}>
              {state === 'connecting' ? 'Menghubungkan...' : 'Hubungkan via USB'}
            </button>
          </div>
        </>
      ) : (
        <>
          <ul className="devices">
            <li>
              <div>
                <strong>ESP32 terhubung via USB</strong>
                <span className="muted">Firmware v{info?.fw}</span>
              </div>
              <Chip tone="ok">USB</Chip>
            </li>
            <li>
              <div>
                <strong>WiFi saat ini</strong>
                <span className="muted">
                  {info?.connected ? `${info.ssid} · ${info.ip} · ${info.rssi} dBm` : 'Belum tersambung'}
                </span>
              </div>
              <Chip tone={info?.connected ? 'ok' : 'warn'}>{info?.connected ? 'Tersambung' : 'Offline'}</Chip>
            </li>
            <li>
              <div>
                <strong>Broker MQTT</strong>
                <span className="muted">Dashboard menerima data jika ini tersambung</span>
              </div>
              <Chip tone={info?.mqtt ? 'ok' : 'neutral'}>{info?.mqtt ? 'Tersambung' : 'Belum'}</Chip>
            </li>
          </ul>

          <div className="settings-fields">
            <div className="field field-wide">
              <span>Jaringan tersimpan di alat</span>
              {info?.nets?.length ? (
                <ul className="devices">
                  {info.nets.map((n, i) => (
                    <li key={`${n}-${i}`}>
                      <div>
                        <strong>{n}</strong>
                      </div>
                      <button type="button" className="btn-quiet" onClick={() => remove(i)} disabled={busy}>
                        Hapus
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <small className="hint">Belum ada. Tambahkan di bawah.</small>
              )}
            </div>

            <label className="field field-wide">
              <span>Nama WiFi (SSID)</span>
              <input
                type="text"
                className="input"
                value={ssid}
                maxLength={32}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => setSsid(e.target.value)}
                onKeyDown={onEnter}
              />
              <small className="hint">Harus WiFi 2.4 GHz. Alat menyimpan sampai 5 jaringan dan memilih yang tersedia.</small>
            </label>
            <label className="field field-wide">
              <span>Password</span>
              <input
                type="password"
                className="input"
                value={pass}
                maxLength={63}
                autoComplete="off"
                onChange={(e) => setPass(e.target.value)}
                onKeyDown={onEnter}
              />
              <small className="hint">Kosongkan jika WiFi tanpa password.</small>
            </label>
          </div>

          {scan && (
            <ul className="devices">
              {scan.length === 0 && (
                <li>
                  <span className="muted">Tidak ada jaringan terdeteksi.</span>
                </li>
              )}
              {scan.map((n) => (
                <li key={n.ssid}>
                  <div>
                    <strong>{n.ssid}</strong>
                    <span className="muted">
                      {n.rssi} dBm{n.open ? ' · terbuka' : ''}
                    </span>
                  </div>
                  <button type="button" className="btn-quiet" onClick={() => setSsid(n.ssid)}>
                    Pakai
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="firmware-actions">
            <button type="button" className="btn btn-primary" onClick={save} disabled={busy || scanning}>
              {busy ? 'Menyambungkan...' : 'Simpan dan sambungkan'}
            </button>
            <button type="button" className="btn" onClick={doScan} disabled={busy || scanning}>
              {scanning ? 'Memindai...' : 'Pindai WiFi sekitar alat'}
            </button>
            <button type="button" className="btn-quiet" onClick={disconnect} disabled={busy}>
              Putuskan USB
            </button>
          </div>
        </>
      )}

      {notice && <p className="saved">{notice}</p>}
      {error && <p className="hint hint-warn">{error}</p>}

      {log.length > 0 && (
        <details>
          <summary className="muted">Log alat ({log.length} baris terakhir)</summary>
          <pre className="muted" style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>
            {log.join('\n')}
          </pre>
        </details>
      )}
    </div>
  )
}
