#pragma once

// ============ ISI BAGIAN INI DULU ============
// WiFi tidak lagi ditulis di sini. Atur lewat halaman Pengaturan web (via USB),
// atau buat secrets.h (lihat secrets.h.example) sebagai jaringan cadangan. Harus 2.4 GHz.

// Broker MQTT. broker.hivemq.com adalah broker PUBLIK, jadi TOPIC_PREFIX
// harus unik, acak, dan sama persis dengan "Awalan topic" di halaman Pengaturan web.
// Contoh membuat awalan acak:  node -e "console.log('smartfishery/'+require('crypto').randomBytes(6).toString('hex'))"
#define MQTT_HOST "broker.hivemq.com"
#define MQTT_PORT 1883
#define TOPIC_PREFIX "smartfishery/9bc2fed22044"

// ============ OTA (praktikum Pertemuan 1-3) ============
// ID kelompok dari lembar pembagian dosen. Format kelNN (kel01..kel11).
// Dipakai sebagai hostname push OTA "iot-kelNN" dan folder di server OTA.
#define GROUP_ID "poseidon"

// Push OTA (Pertemuan 1): password per kelompok. 1 = aktif, 0 = nonaktif.
#define ENABLE_PUSH_OTA 1
#define OTA_PASSWORD "12345678"

// Pull OTA (Pertemuan 2-3): alamat server manifest, TANPA garis miring di akhir.
//   Lab lokal : "http://192.168.10.2:8000"
//   HTTPS     : "https://<user>.github.io/<repo>"  (isi juga root_ca.h)
#define SERVER_BASE "http://192.168.1.6:8000"

// 1 = ESP32 mengecek server tiap CHECK_INTERVAL_MS dan sekali saat menyala.
// 0 = tidak mengecek otomatis (tombol "Cek pembaruan sekarang" di web tetap bisa).
// Biarkan 0 selama server OTA belum jalan: tiap pengecekan yang gagal menahan ESP32
// beberapa detik, dan itu bisa mengganggu pakan terjadwal dan koneksi ke Arduino.
#define ENABLE_PULL_OTA 0

// Jeda antar-pengecekan update (ms). 60 detik untuk praktikum;
// untuk alat yang sudah dipasang cukup 600000 (10 menit) atau lebih.
#define CHECK_INTERVAL_MS 60000UL

// ---- Safe OTA (Pertemuan 3) ----
#define MAX_TRIAL_BOOTS 3      // batas crash/reboot di masa percobaan sebelum rollback
#define MIN_FREE_HEAP 12000    // sisa memori minimum (byte) agar dianggap sehat
#define HEALTH_I2C_ADDR 0x00   // alamat modul I2C yang wajib menjawab, 0 = tidak diperiksa
#define I2C_SDA 21
#define I2C_SCL 22
// 1 = health check mewajibkan sensor kekeruhan terbaca. Biarkan 0 sampai
// sensor kekeruhan sudah beres dan dikalibrasi.
#define HEALTH_REQUIRE_TURB 0

// ============ PIN (ESP32 DevKit / expansion board) ============
#define PIN_ONEWIRE 33  // DS18B20 data (butuh resistor 4.7k ke 3V3)
#define PIN_FLOW 27     // FS300A sinyal (lihat README soal tegangan)
#define PIN_TURB 34     // SEN0175 output analog (ADC1, input saja)
#define PIN_SERVO 18    // sinyal servo pakan (hanya dipakai jika FEEDER_MODE 0)
// Aerator (opsional). -1 = belum dipasang. Saat OTA aerator dibiarkan MENYALA,
// karena ikan butuh oksigen. Ubah AERATOR_ON_LEVEL sesuai modul relay-mu.
#define PIN_AERATOR -1
#define AERATOR_ON_LEVEL HIGH

// ============ PAKAN ============
// 1 = servo ada di Arduino terpisah, tersambung kabel serial ke ESP32 (rancangan proyek ini)
//     ESP32 memegang jadwal dan mengirim "FEED <detik>"; Arduino menggerakkan servo.
// 0 = servo langsung ke ESP32 di PIN_SERVO
#define FEEDER_MODE 1
#define FEEDER_RX 16             // ESP32 RX2: sambung ke TX Arduino LEWAT pembagi tegangan (Arduino 5V)
#define FEEDER_TX 17             // ESP32 TX2: sambung ke RX Arduino
#define FEEDER_BAUD 9600         // harus sama dengan feeder_arduino.ino
#define FEEDER_TIMEOUT_MS 12000  // tanpa jawaban PONG selama ini, Arduino dianggap tidak merespons

// Hapus tanda // di bawah HANYA jika sketch Arduino pakan sudah menangani perintah "SAFE"
// (menutup katup). Kalau belum, biarkan nonaktif.
// #define FEEDER_SEND_SAFE

// Sudut servo. Dipakai di mode 0; untuk mode 1 atur di feeder_arduino.ino
#define SERVO_CLOSED_DEG 0   // posisi katup pakan tertutup
#define SERVO_OPEN_DEG 90    // posisi katup pakan terbuka

// ============ KEKERUHAN ============
// Pembagi tegangan 10k + 10k membuat ESP32 hanya melihat setengah tegangan
// sensor (sensor bisa keluar sampai 4.5 V, ADC ESP32 hanya aman sampai 3.3 V).
// Pasang pembagi itu, lalu biarkan 2.0. Tanpa pembagi, ubah ke 1.0.
#define TURB_DIVIDER_RATIO 2.0
// Penyesuaian setelah kalibrasi air jernih (volt, boleh negatif). Lihat README.
#define TURB_V_TRIM 0.0
// Di bawah tegangan ini dianggap sensor tidak tersambung / tidak dapat daya.
#define TURB_V_DISCONNECTED 0.3

// ============ WAKTU ============
#define TZ_OFFSET_SEC (7 * 3600)  // WIB (UTC+7)

// ============ BAWAAN (bisa diubah dari web, tersimpan di ESP32) ============
#define DEFAULT_PULSES_PER_LITER 330.0  // FS300A: sekitar 5.5 Hz per L/menit
#define TELEMETRY_MS 1000