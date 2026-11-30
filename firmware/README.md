# Firmware ESP32: Smart Fishery

Firmware ini membaca suhu, debit, dan kekeruhan, menggerakkan servo pakan sesuai jadwal, lalu bicara dengan dashboard lewat MQTT. Jadwal pakan dijalankan oleh ESP32 sendiri, jadi tetap jalan walau dashboard tertutup.

> Status: kode sudah ditinjau tetapi **belum pernah dikompilasi atau dijalankan di ESP32 asli**. Kalau ada error saat compile, kirim pesan errornya dan akan diperbaiki.

## 1. Kabel

Semua GND (ESP32, sensor, servo) harus disatukan.

| Komponen | Kabel | Sambung ke |
|---|---|---|
| DS18B20 | merah | 3V3 |
| | hitam | GND |
| | kuning (data) | GPIO4, lalu pasang resistor 4.7 kΩ antara GPIO4 dan 3V3 |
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

**Servo:** servo kecil (SG90) cukup dari pin 5V USB. Servo yang lebih besar (MG996R dan sejenisnya) pakai sumber 5V terpisah, GND-nya disatukan dengan ESP32.

Nomor pin bisa diubah di `config.h`.

## 2. Siapkan dan upload

1. Arduino IDE, lalu pasang board **esp32 by Espressif Systems** lewat Boards Manager.
2. Library Manager, pasang: **PubSubClient**, **ArduinoJson** (versi 7 ke atas), **OneWire**, **DallasTemperature**, **ESP32Servo**.
3. Buka `smart_fishery/smart_fishery.ino`.
4. Isi `config.h`: `WIFI_SSID`, `WIFI_PASS`, dan `TOPIC_PREFIX`.
5. Board: **ESP32 Dev Module**, pilih port, klik Upload.
6. Serial Monitor 115200. Setiap detik muncul satu baris suhu, kekeruhan, debit, dan status MQTT.

Pengguna PlatformIO: `platformio.ini` sudah disiapkan.

## 3. Sambungkan ke dashboard

Buka halaman **Pengaturan** di dashboard dan pastikan **Awalan topic** sama persis dengan `TOPIC_PREFIX` di `config.h`, lalu klik Simpan. Pojok kanan atas akan berubah menjadi "Terhubung" begitu data masuk, dan semua perangkat di Pengaturan berstatus hijau.

Broker bawaan (`broker.hivemq.com`) adalah **broker publik**. Siapa pun yang tahu awalan topic-mu bisa membaca data dan menekan pakan. Jangan pakai awalan yang mudah ditebak.

## 4. Kalibrasi

**Debit (FS300A).** Alirkan tepat 10 liter air (ember takar) lewat sensor. Dashboard mencatat satu kejadian pembuangan dengan volumenya. Rumus: `pulsa per liter baru = pulsa lama × (volume di dashboard ÷ volume sebenarnya)`. Isi di Pengaturan, kolom "Kalibrasi debit". Nilai itu otomatis dikirim dan disimpan di ESP32.

**Kekeruhan (SEN0175).** Celupkan sensor ke air yang jernih, lihat tegangan di Serial Monitor (angka dalam kurung). Untuk air jernih seharusnya sekitar 4.1–4.2 V. Kalau berbeda, isi `TURB_V_TRIM` dengan selisihnya (misalnya terbaca 3.9 V berarti `+0.3`), upload ulang. Angka NTU tetap perkiraan; patokan di dashboard (40 dan 50 NTU) sebaiknya disesuaikan dari pengamatan air kolammu sendiri.

Kalau SEN0175-mu ternyata bukan analog (output digital saja), beri tahu, bagian pembacaannya perlu diganti.

**Servo.** Atur `SERVO_CLOSED_DEG` dan `SERVO_OPEN_DEG` di `config.h` sampai katup pakan menutup dan membuka dengan benar. Lama terbuka diatur dari halaman Pakan.

## 5. Uji tanpa sensor

Dengan `mosquitto_pub` (ganti awalan topic dengan milikmu):

```
# data palsu masuk ke dashboard
mosquitto_pub -h broker.hivemq.com -t "smartfishery/azka-a1-7f3k/telemetry" -m '{"temp":28.4,"turbidity":24,"flow":0}'

# pembuangan palsu: kirim ini tiap detik selama ±15 detik
mosquitto_pub -h broker.hivemq.com -t "smartfishery/azka-a1-7f3k/telemetry" -m '{"temp":28.4,"turbidity":58,"flow":17.5}'

# perintah pakan manual ke ESP32
mosquitto_pub -h broker.hivemq.com -t "smartfishery/azka-a1-7f3k/cmd/feed" -m '{"seconds":3}'
```

## 6. Kalau tidak jalan

| Gejala | Periksa |
|---|---|
| Dashboard "Tidak terhubung" | Internet komputer atau HP, alamat broker dan port 8884 di Pengaturan |
| "Menunggu data ESP32" | Awalan topic harus sama persis di firmware dan dashboard; lihat Serial Monitor apakah `mqtt=ok` |
| Serial: `mqtt=putus` | WiFi belum tersambung, atau jaringan memblokir port 1883 |
| Suhu "tidak terbaca" | Resistor 4.7 kΩ belum terpasang, atau kabel data tertukar |
| Debit selalu 0 | Cek sinyal FS300A dengan multimeter saat air mengalir; aliran di bawah 1 L/menit memang tidak terbaca |
| Pakan otomatis tidak jalan | Jam ESP32 belum sinkron (butuh internet untuk NTP); jadwal baru dikirim setelah dashboard dibuka sekali |
