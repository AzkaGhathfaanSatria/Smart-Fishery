#pragma once

// ============ ISI BAGIAN INI DULU ============
#define WIFI_SSID "ISI_NAMA_WIFI"
#define WIFI_PASS "ISI_PASSWORD_WIFI"

// Broker MQTT. broker.hivemq.com adalah broker PUBLIK, jadi TOPIC_PREFIX
// harus unik dan sama persis dengan "Awalan topic" di halaman Pengaturan web.
#define MQTT_HOST "broker.hivemq.com"
#define MQTT_PORT 1883
#define TOPIC_PREFIX "smartfishery/azka-a1-7f3k"

// ============ PIN (ESP32 DevKit / expansion board) ============
#define PIN_ONEWIRE 4   // DS18B20 data (butuh resistor 4.7k ke 3V3)
#define PIN_FLOW 27     // FS300A sinyal (lihat README soal tegangan)
#define PIN_TURB 34     // SEN0175 output analog (ADC1, input saja)
#define PIN_SERVO 18    // sinyal servo pakan

// ============ SERVO ============
#define SERVO_CLOSED_DEG 0   // posisi katup pakan tertutup
#define SERVO_OPEN_DEG 90    // posisi katup pakan terbuka

// ============ KEKERUHAN ============
// Pembagi tegangan 10k + 10k membuat ESP32 hanya melihat setengah tegangan
// sensor (sensor bisa keluar sampai 4.5 V, ADC ESP32 hanya aman sampai 3.3 V).
// Pasang pembagi itu, lalu biarkan 2.0. Tanpa pembagi, ubah ke 1.0.
#define TURB_DIVIDER_RATIO 2.0
// Penyesuaian setelah kalibrasi air jernih (volt, boleh negatif). Lihat README.
#define TURB_V_TRIM 0.0

// ============ WAKTU ============
#define TZ_OFFSET_SEC (7 * 3600)  // WIB (UTC+7)

// ============ BAWAAN (bisa diubah dari web, tersimpan di ESP32) ============
#define DEFAULT_PULSES_PER_LITER 330.0  // FS300A: sekitar 5.5 Hz per L/menit
#define TELEMETRY_MS 1000
