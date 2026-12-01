# Smart Fishery

Dashboard web dan firmware ESP32 untuk memantau dan mengendalikan satu kolam ikan: suhu, kekeruhan, debit pembuangan, dan pakan otomatis. Perangkat dan dashboard bicara lewat MQTT. Firmware bisa diperbarui lewat Wi-Fi (Push OTA, Pull OTA, dan Safe OTA dengan rollback otomatis).

```
ESP32 ──MQTT──> broker ──WebSocket──> dashboard (React + Vite)
  ▲                                       │
  └──── cmd/feed, cmd/ota, config ◄───────┘
  └──── pull OTA: manifest + .bin dari server (laptop / GitHub Pages)
```

## Menjalankan dashboard

```bash
npm install
cp .env.example .env     # lalu isi VITE_TOPIC_PREFIX dengan awalan acakmu
npm run dev
```

Buat awalan acak (harus sama dengan `TOPIC_PREFIX` di firmware):

```bash
node -e "console.log('smartfishery/'+require('crypto').randomBytes(6).toString('hex'))"
```

Broker bawaan `broker.hivemq.com` adalah broker **publik**. Siapa pun yang tahu awalan topic bisa membaca data dan menekan pakan, jadi jangan pakai awalan yang mudah ditebak dan jangan commit `.env`.

Perintah lain: `npm run build`, `npm run lint`.

## Uji tanpa perangkat

Dua perintah ini cukup untuk menguji seluruh dashboard tanpa ESP32 dan tanpa internet:

```bash
npm run broker                       # terminal 1: broker MQTT lokal
npm run sim                          # terminal 2: ESP32 palsu, skenario demo
```

Lalu di dashboard buka **Pengaturan**: alamat broker `localhost`, port `8883`, awalan topic `smartfishery/lokal`.

Opsi simulator (`npm run sim -- <opsi>`):

| Opsi | Nilai | Fungsi |
|---|---|---|
| `--scenario` | `demo` (bergilir), `normal`, `hot`, `cold`, `turbid`, `drain`, `notemp`, `noturb`, `offline` | Kondisi sensor. `offline` menghentikan data mendadak sehingga Last Will terbit |
| `--ota` | `uptodate`, `update`, `rollback`, `blacklisted` | Hasil saat tombol "Cek pembaruan sekarang" ditekan |
| `--fw` | mis. `1.1.0` | Versi awal yang dilaporkan |
| `--feeder` | `on`, `off` | `off` meniru Arduino pakan yang tidak merespons: pakan gagal dan tombol pakan mati |
| `--prefix` | awalan topic | Bawaan: `VITE_TOPIC_PREFIX` dari `.env`, lalu `smartfishery/lokal` |
| `--broker` | `mqtt://host:1883` | Bawaan: broker lokal |

Simulator menjawab perintah pakan manual, menjalankan jadwal pakan dari `config`, dan meniru urutan Safe OTA (mengunduh, reboot, masa percobaan, VALID atau rollback).

## Halaman

- **Ringkasan**: gelas air (warna mengikuti kekeruhan), grafik 24 jam, ringkasan pakan dan pembuangan, catatan terbaru, status perangkat.
- **Pakan**: jadwal sampai 6 slot, lama servo, pakan manual, pelacak 7 hari.
- **Pembuangan**: deteksi kejadian pembuangan dari debit, grafik dan tabel.
- **Riwayat**: rata-rata per jam, filter tanggal, ekspor CSV.
- **Pengaturan**: ambang, kalibrasi, koneksi MQTT, **status firmware dan OTA**, daftar perangkat keras.

Catatan: deteksi pembuangan dan riwayat dihitung di browser dan disimpan di `localStorage`, jadi hanya tercatat saat dashboard terbuka.

## Firmware dan OTA

Lihat [`firmware/README.md`](firmware/README.md) untuk kabel, upload pertama, kalibrasi, dan langkah OTA. Ringkasnya:

| Mode | Pertemuan | Cara |
|---|---|---|
| Push OTA | 1 | Arduino IDE, port jaringan `iot-<GROUP_ID>`, dengan password |
| Pull OTA | 2 | ESP32 mengecek manifest di server, memeriksa versi (hanya naik), ukuran, dan MD5 |
| Safe OTA | 3 | Firmware baru masuk masa percobaan; lolos health check = VALID, gagal atau crash = rollback ke `stable` dan masuk blacklist |

Dashboard menampilkan versi, status masa percobaan, blacklist, dan hasil cek update terakhir, serta punya tombol untuk memicu cek update.

`tools/publish_fw.py` (dari modul praktikum) menyalin `.bin` ke folder server, menghitung MD5 dan ukuran, lalu menulis manifest.

## Kontrak MQTT

`<prefix>` = awalan topic.

| Topic | Arah | Isi |
|---|---|---|
| `<prefix>/telemetry` | ESP32 → web | `{"temp":28.3,"turbidity":24,"turbV":4.12,"flow":0.0,"feeder":1}` tiap 1 detik. `temp` atau `turbidity` dihilangkan jika sensor tidak terbaca. `feeder` 1/0 = Arduino pakan merespons atau tidak |
| `<prefix>/event/feed` | ESP32 → web | `{"source":"auto","slot":"07:00"}` atau `{"source":"manual"}`, dikirim setelah Arduino menjawab OK. Jika gagal: tambah `"ok":false,"reason":"feeder"` (Arduino tidak menjawab) atau `"busy"` |
| `<prefix>/status` | ESP32 → web | Retained `{"online":true,"fw":"1.0.0"}`. Last Will mengubahnya menjadi `{"online":false}` |
| `<prefix>/ota` | ESP32 → web | Retained: `fw`, `state` (`valid`/`trial`/`updating`/`rollback`), `pending`, `attempts`, `max`, `blacklisted`, `lastGood`, `msg` |
| `<prefix>/cmd/feed` | web → ESP32 | `{"seconds":3}` |
| `<prefix>/cmd/ota` | web → ESP32 | `{"action":"check"}` |
| `<prefix>/config` | web → ESP32 | Retained: jadwal pakan dan kalibrasi |

## Struktur

```
src/            dashboard (pages, components, state/AppProvider.jsx, lib/)
firmware/       sketch ESP32 (smart_fishery/), sketch uji sederhana (uji_sensor_web/), pengendali pakan Arduino (feeder_arduino/), platformio.ini
tools/          broker.mjs, sim.mjs, publish_fw.py
```
