# Firmware ESP32: Smart Fishery

Firmware ini membaca suhu, debit, dan kekeruhan, mengatur jadwal pakan, lalu bicara dengan dashboard lewat MQTT. Servo pakan digerakkan oleh **Arduino terpisah** yang disambung kabel serial ke ESP32 (lihat bagian 1b). Jadwal pakan dijalankan oleh ESP32 sendiri, jadi tetap jalan walau dashboard tertutup.

> Status: kode lolos pemeriksaan sintaks dengan stub API Arduino, tetapi **belum pernah dikompilasi dengan core ESP32 asli dan belum dijalankan di perangkat**. Kalau ada error saat compile, kirim pesan errornya dan akan diperbaiki.

## 1. Kabel

Semua GND (ESP32, sensor, servo) harus disatukan.

| Komponen | Kabel | Sambung ke |
|---|---|---|
| DS18B20 | merah | 3V3 |
| | hitam | GND |
| | kuning (data) | GPIO33, lalu pasang resistor 4.7 kΩ antara GPIO33 dan 3V3 |
| FS300A | merah | 5V (VIN) |
| | hitam | GND |
| | kuning (sinyal) | GPIO27, lihat catatan tegangan di bawah |
| SEN0175 (board adapter) | V | 5V |
| | G | GND |
| | A (analog) | pembagi 10 kΩ + 10 kΩ, titik tengahnya ke GPIO34 |
| Servo | merah | 5V |
| | coklat / hitam | GND |
| | oranye / kuning | GPIO18 |

**Pembagi tegangan kekeruhan:** A → resistor 10 kΩ → titik tengah (ke GPIO34) → resistor 10 kΩ → GND. Sensor bisa keluar sampai 4.5 V, padahal pin ESP32 hanya aman sampai 3.3 V. Biarkan `TURB_DIVIDER_RATIO` di `config.h` tetap 2.0.

**Tegangan sinyal FS300A:** ukur kabel kuning dengan multimeter saat sensor menyala dan air diam.
- Terbaca sekitar 5 V: pasang pembagi, kabel kuning → 10 kΩ → GPIO27, dan GPIO27 → 20 kΩ → GND.
- Terbaca sekitar 0 V atau tidak menentu (open collector): sambung langsung, pull-up internal ESP32 sudah aktif di firmware.

**Servo:** disambung ke Arduino, bukan ke ESP32 (bagian 1b). Servo kecil (SG90) cukup dari pin 5V Arduino; servo yang lebih besar pakai sumber 5V terpisah, GND-nya disatukan dengan Arduino dan ESP32. Baris Servo pada tabel di atas hanya berlaku jika `FEEDER_MODE` diubah ke 0.

Nomor pin bisa diubah di `config.h`.

## 1b. Pakan: Arduino disambung ke ESP32

ESP32 memegang jadwal (jam dari internet, diatur dari web) dan mengirim perintah ke Arduino lewat kabel serial. Arduino yang menggerakkan servo dan menutup katup sendiri setelah waktunya habis, jadi katup tetap menutup walau kabel serial lepas atau ESP32 mati di tengah pakan.

| Arduino (Uno/Nano) | Kabel | ESP32 |
|---|---|---|
| pin 10 (RX) | langsung | GPIO17 (TX2) |
| pin 11 (TX) | **lewat pembagi tegangan** | GPIO16 (RX2) |
| GND | langsung (wajib) | GND |
| pin 9 | sinyal servo | |
| 5V, GND | daya servo | |

```
Arduino pin 11 ──[10k]──┬── ESP32 GPIO16
                        │
                      [20k]   (atau dua 10k disambung seri)
                        │
                       GND
```

Pembagi ini wajib karena Arduino mengeluarkan 5 V, sedangkan pin ESP32 maksimum 3.3 V. Jalur sebaliknya (ESP32 ke Arduino) boleh langsung. Kalau papanmu Arduino 3.3 V, pembagi tidak perlu.

**Upload dan uji, tanpa air dan tanpa servo dulu:**
1. Buka `feeder_arduino/feeder_arduino.ino`, pilih board Arduino-mu (Uno atau Nano), upload lewat USB.
2. Buka Serial Monitor Arduino (115200). Harus muncul `Pengendali pakan siap, katup tertutup`.
3. Sambungkan kabel ke ESP32 sesuai tabel, nyalakan ESP32. Dalam 5 detik Serial Monitor Arduino menampilkan `< PING` berulang, dan di dashboard baris **Arduino + servo pakan** berubah menjadi "Arduino merespons".
4. Di halaman Pakan, klik **Beri pakan sekarang**. Serial Monitor Arduino menampilkan `< FEED 3`, dan servo membuka lalu menutup setelah 3 detik.
5. Cabut kabel serial lalu klik lagi: setelah beberapa detik status menjadi "Arduino tidak merespons", tombol pakan nonaktif, dan jadwal yang lewat dicatat sebagai gagal di Catatan terbaru.

Protokol (satu perintah per baris, 9600 baud): `PING`→`PONG`, `FEED <detik>`→`OK FEED` lalu `DONE`, `BUSY` jika katup masih terbuka, `SAFE`→`OK SAFE`. Sudut servo diatur di `feeder_arduino.ino`; di mode ini `SERVO_*_DEG` di `config.h` tidak dipakai. Biarkan 9600 baud: SoftwareSerial yang lebih cepat bentrok dengan library Servo.

Kalau Arduino terpasang tetapi dashboard tetap menandainya tidak merespons, jalankan `tes_serial_esp32/tes_serial_esp32.ino` di ESP32 (Arduino tetap berisi `feeder_arduino.ino`). Sketch ini menguji dua arah kabel serial secara terpisah: `< PING` di Serial Monitor Arduino berarti arah ESP32 ke Arduino beres, dan `terima: "PONG"` di Serial Monitor ESP32 berarti arah Arduino ke ESP32 (lewat pembagi tegangan) beres.

## 1c. Tahap uji: sketch sederhana

Sebelum memakai firmware lengkap, uji sensor, web, dan pakan dengan `uji_sensor_web/uji_sensor_web.ino`. Isinya satu file tanpa OTA dan tanpa jadwal pakan, jadi lebih mudah dicari masalahnya. Library yang dibutuhkan hanya PubSubClient, OneWire, dan DallasTemperature.

- Isi `WIFI_SSID`, `WIFI_PASS`, dan `TOPIC_PREFIX` di bagian atas.
- Serial Monitor mencetak ADC dan tegangan sensor kekeruhan dengan keterangan "TIDAK TERBACA" jika sensor tidak dapat daya.
- Tombol **Beri pakan sekarang** di web diteruskan ke Arduino Uno. Jika Arduino belum terpasang, ubah `FEEDER_ENABLED` ke 0; dashboard akan menandai Arduino tidak merespons.
- Jadwal pakan otomatis dan OTA belum ada di sketch ini. Keduanya ada di firmware lengkap (`smart_fishery/`).

## 2. Siapkan dan upload

1. Arduino IDE, lalu pasang board **esp32 by Espressif Systems** lewat Boards Manager.
2. Library Manager, pasang: **PubSubClient**, **ArduinoJson** (versi 7 ke atas), **OneWire**, **DallasTemperature**, **ESP32Servo**. Core esp32 versi 3.x.
3. Buka `smart_fishery/smart_fishery.ino`.
4. Isi `config.h`: `WIFI_SSID`, `WIFI_PASS`, `TOPIC_PREFIX`, `GROUP_ID`, `OTA_PASSWORD`, dan `SERVER_BASE`.
5. Board: **ESP32 Dev Module**. **Partition Scheme: Default 4MB with spiffs.** Jangan pilih "Huge APP (No OTA)", karena OTA pasti gagal. Pilih port, klik Upload.
6. Serial Monitor 115200. Setiap detik muncul satu baris suhu, kekeruhan, debit, dan status MQTT.

Pengguna PlatformIO: `platformio.ini` sudah disiapkan.

## 3. Sambungkan ke dashboard

Buka halaman **Pengaturan** di dashboard dan pastikan **Awalan topic** sama persis dengan `TOPIC_PREFIX` di `config.h`, lalu klik Simpan. Pojok kanan atas akan berubah menjadi "Terhubung" begitu data masuk, dan semua perangkat di Pengaturan berstatus hijau.

Broker bawaan (`broker.hivemq.com`) adalah **broker publik**. Siapa pun yang tahu awalan topic-mu bisa membaca data dan menekan pakan. Jangan pakai awalan yang mudah ditebak.

## 4. Kalibrasi

**Debit (FS300A).** Alirkan tepat 10 liter air (ember takar) lewat sensor. Dashboard mencatat satu kejadian pembuangan dengan volumenya. Rumus: `pulsa per liter baru = pulsa lama × (volume di dashboard ÷ volume sebenarnya)`. Isi di Pengaturan, kolom "Kalibrasi debit". Nilai itu otomatis dikirim dan disimpan di ESP32.

**Kekeruhan (SEN0175).** Celupkan sensor ke air yang jernih, lihat tegangan di Serial Monitor (angka dalam kurung). Untuk air jernih seharusnya sekitar 4.1–4.2 V. Kalau berbeda, isi `TURB_V_TRIM` dengan selisihnya (misalnya terbaca 3.9 V berarti `+0.3`), upload ulang. Angka NTU tetap perkiraan; patokan di dashboard (40 dan 50 NTU) sebaiknya disesuaikan dari pengamatan air kolammu sendiri.

Kalau SEN0175-mu ternyata bukan analog (output digital saja), beri tahu, bagian pembacaannya perlu diganti.

**Servo.** Atur `SERVO_CLOSED_DEG` dan `SERVO_OPEN_DEG` di `feeder_arduino.ino` sampai katup pakan menutup dan membuka dengan benar (di `config.h` jika `FEEDER_MODE` 0). Lama terbuka diatur dari halaman Pakan.

## 5. Uji tanpa sensor

Pakai simulator di folder utama proyek (`npm run broker` dan `npm run sim`, lihat README utama). Untuk uji ke broker publik dengan `mosquitto_pub`, ganti `<prefix>` dengan awalan milikmu:

```
mosquitto_pub -h broker.hivemq.com -t "<prefix>/telemetry" -m '{"temp":28.4,"turbidity":24,"flow":0}'
mosquitto_pub -h broker.hivemq.com -t "<prefix>/cmd/feed" -m '{"seconds":3}'
```

## 6. OTA (praktikum Pertemuan 1 sampai 3)

Firmware ini sudah menggabungkan kode `P1_PushOTA`, `P2_PullOTA`, dan `P3_SafeOTA` ke Smart Fishery. Konstanta `FW_VERSION` dan `FAULT_MODE` ada di bagian atas `smart_fishery.ino`; data kelompok di `config.h`.

**Safe state** (`enterSafeState()`): ESP32 mengirim `SAFE` ke Arduino sehingga katup pakan ditutup dan pakan yang berjalan dibatalkan, dan aerator (jika dipasang di `PIN_AERATOR`) tetap menyala. Dipanggil saat boot, saat OTA dimulai, dan sebelum rollback. Karena penutupan katup dihitung di Arduino, reboot ESP32 tidak membuat katup terbuka. Kalau servo dipasang langsung ke ESP32 (`FEEDER_MODE 0`), beri resistor pull-down 10 kΩ ke GND di pin sinyalnya.

**Health check** (`projectHealthCheck()`): suhu DS18B20 harus terbaca dan masuk akal (0 sampai 60 °C, bukan -127 atau 85). Di atas itu ada pemeriksaan Wi-Fi dan sisa memori, serta I2C jika `HEALTH_I2C_ADDR` diisi. Sensor kekeruhan baru wajib terbaca jika `HEALTH_REQUIRE_TURB` diubah ke 1; biarkan 0 sampai sensornya beres.

Perbedaan dari kode praktikum: Wi-Fi yang belum tersambung saat boot **tidak** membuat ESP32 restart (restart berulang akan menghabiskan jatah percobaan firmware yang sebenarnya baik); health check ditunda sampai Wi-Fi tersambung.

**Pull OTA otomatis dimatikan secara bawaan** (`ENABLE_PULL_OTA 0` di `config.h`) supaya ESP32 tidak tertahan mengecek server yang belum jalan. Ubah ke `1` saat mulai menguji Pull OTA dan server sudah menyala. Tombol **Cek pembaruan sekarang** di web tetap berfungsi di kedua kondisi.

### Urutan uji dan checkpoint

Ganti `kel01` dengan GROUP_ID-mu. Export biner lewat Sketch → Export Compiled Binary; file yang dipakai adalah `smart_fishery.ino.bin` (bukan `merged`, `bootloader`, atau `partitions`).

```
cd tools
python publish_fw.py --root ../server_root --base-url http://IP_LAPTOP:8000 \
  --group kel01 --board esp32 --version 1.0.0 --channel both \
  --bin ../firmware/smart_fishery/build/esp32.esp32.esp32/smart_fishery.ino.bin
python -m http.server 8000 --directory ../server_root
```

| Langkah | Ubah | Terbitkan | Hasil di Serial dan dashboard | Checkpoint |
|---|---|---|---|---|
| Upload USB v1.0.0 | | `1.0.0` channel `both` | IP dan hostname `iot-kel01` tampil | C1.1 |
| Push OTA | `FW_VERSION "1.1.0"` | tidak perlu | Port jaringan `iot-kel01` muncul di Arduino IDE | C1.2, C1.3 |
| Pull OTA normal | `FW_VERSION "1.1.0"` | `1.1.0` channel `latest`, klik **Cek pembaruan sekarang** | TRIAL BOOT 1/3, health check LULUS, VALID | C2.2, C3.1 |
| Jadikan cadangan | | biner sama, `--channel stable` | | C3.1 |
| Health check gagal | `FAULT_MODE 1`, `FW_VERSION "1.2.0"` | `1.2.0` `latest` | TIDAK LULUS, ROLLBACK ke 1.1.0, 1.2.0 masuk blacklist | C3.2 |
| Crash berulang | `FAULT_MODE 2`, `FW_VERSION "1.2.1"` | `1.2.1` `latest` | Percobaan 1/3, 2/3, 3/3 crash, rollback pada boot ke-4 | C3.3 |
| Lupa naik versi | `FAULT_MODE 0`, `FW_VERSION "1.2.1"` | `1.2.2` | Peringatan, 1.2.2 di-blacklist, rollback | C2.3, C3.2 |
| Versi benar | `FAULT_MODE 0`, `FW_VERSION "1.3.0"` | `1.3.0` | Update normal, VALID | |
| Sensor dicabut | cabut kabel DS18B20 | versi baru | Health check gagal, rollback; pasang kembali dan terbitkan lagi | C3.4 |

Ketik `s` di Serial Monitor untuk melihat `pending`, `attempts`, `blacklisted`, dan `lastGood`; ketik `u` untuk cek update. Dashboard menampilkan nilai yang sama di Pengaturan → Firmware dan OTA.

**Jangan** menaruh biner dengan `FAULT_MODE` selain 0 di channel `stable`, dan kembalikan `FAULT_MODE` ke 0 sebelum pulang.

Uji password salah (C1.3): ubah versi, upload lewat port jaringan, ketik password yang salah. Serial akan mencetak `Error[0]: password OTA salah`.

### Untuk perangkat yang sudah dipasang di kolam

- Naikkan `CHECK_INTERVAL_MS` menjadi 600000 (10 menit) atau lebih.
- Push OTA tidak bisa dipakai dari luar jaringan; pakai Pull OTA lewat HTTPS (GitHub Pages) dengan `root_ca.h` yang benar. Jangan pakai `setInsecure()`.
- Jika server mati, rollback tingkat aplikasi tidak bisa berjalan; ESP32 mencoba lagi tiap 30 detik dalam keadaan safe state.

## 7. Kalau tidak jalan

| Gejala | Periksa |
|---|---|
| Dashboard "Tidak terhubung" | Internet komputer atau HP, alamat broker dan port 8884 di Pengaturan |
| "Menunggu data ESP32" | Awalan topic harus sama persis di firmware dan dashboard; lihat Serial Monitor apakah `mqtt=ok` |
| Serial: `mqtt=putus` | WiFi belum tersambung, atau jaringan memblokir port 1883 |
| Suhu "tidak terbaca" | Resistor 4.7 kΩ belum terpasang, atau kabel data tertukar |
| Debit selalu 0 | Cek sinyal FS300A dengan multimeter saat air mengalir; aliran di bawah 1 L/menit memang tidak terbaca |
| Pakan otomatis tidak jalan | Jam ESP32 belum sinkron (butuh internet untuk NTP); jadwal baru dikirim setelah dashboard dibuka sekali |
| Sensor kekeruhan "Tidak terbaca" | Lihat tegangannya di Pengaturan → Firmware dan OTA (atau Serial). 0 V: sensor tanpa daya 5 V, GND belum satu, atau kabel A tidak tersambung. 3.3 V terus: pembagi tegangan belum dipasang atau kabel ke pin D |
| Port jaringan `iot-kelXX` tidak muncul | Firewall laptop memblokir mDNS (UDP 5353) dan port 3232; laptop harus satu jaringan dengan ESP32 |
| `Error[1] begin error` saat OTA | Partition Scheme salah (Huge APP); upload ulang lewat USB dengan skema Default 4MB with spiffs |
| Update diunduh terus-menerus | `FW_VERSION` di kode tidak sama dengan versi di manifest |
| Status OTA aneh setelah ganti sketch | Ubah `STATE_MAGIC` di `smart_fishery.ino` atau hapus flash (Tools → Erase All Flash) |
| Dashboard: "Arduino tidak merespons" | Cek GND Arduino dan ESP32 sudah satu; TX Arduino ke RX ESP32 (GPIO16) dan sebaliknya (jangan sejajar TX-TX); `FEEDER_BAUD` dan baud di sketch Arduino sama (9600); sketch `feeder_arduino` sudah di-upload |
| Arduino menerima perintah tapi pesan balasan tidak sampai | Pembagi tegangan di jalur pin 11 ke GPIO16 salah atau kendur |
