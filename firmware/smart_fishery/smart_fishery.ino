/*
  Smart Fishery: firmware ESP32 (dengan Safe OTA)
  Sensor  : DS18B20 (suhu), FS300A (debit), SEN0175 (kekeruhan, analog)
  Aktuator: servo katup pakan di Arduino (FEEDER_MODE 1, lewat kabel serial) atau langsung
            di ESP32 (FEEDER_MODE 0), aerator opsional
  Terhubung ke dashboard web lewat MQTT.

  OTA (praktikum Pertemuan 1-3, digabung ke proyek):
    Push OTA : ArduinoOTA, upload dari Arduino IDE lewat port jaringan "iot-<GROUP_ID>"
    Pull OTA : ESP mengecek manifest di SERVER_BASE, memeriksa versi, ukuran, dan MD5
    Safe OTA : firmware baru masuk masa percobaan (TRIAL). Lolos health check = VALID.
               Gagal health check atau crash lebih dari MAX_TRIAL_BOOTS kali = ROLLBACK
               ke versi "stable" dari server, dan versi yang gagal masuk blacklist.

  Topic (awalan = TOPIC_PREFIX di config.h):
    <prefix>/telemetry   publish  {"temp":28.3,"turbidity":24,"turbV":4.12,"flow":0.0,"feeder":1}
    <prefix>/event/feed  publish  {"source":"auto","slot":"07:00"} | {"source":"manual"}
                                  gagal: ... ,"ok":false,"reason":"feeder"|"busy"
    <prefix>/status      publish  retained {"online":true,"fw":"1.0.0"}; "online":false lewat Last Will
    <prefix>/ota         publish  retained status OTA (versi, TRIAL/VALID, blacklist, hasil cek)
    <prefix>/cmd/feed    subscribe {"seconds":3}
    <prefix>/cmd/ota     subscribe {"action":"check"}  (cek update sekarang)
    <prefix>/config      subscribe jadwal pakan dan kalibrasi (retained)

  Serial Monitor (115200): 'u' cek update, 's' status OTA, 'f' tes pakan sekarang.

  Library: PubSubClient, ArduinoJson (v7), OneWire, DallasTemperature, ESP32Servo
*/

#include "config.h"
#include "root_ca.h"

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Update.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#if FEEDER_MODE == 0
#include <ESP32Servo.h>
#endif
#include <Preferences.h>
#include <Wire.h>
#include <time.h>
#if ENABLE_PUSH_OTA
#include <ArduinoOTA.h>
#endif

#include "wifi_setup.h"  // WiFi fleksibel: banyak jaringan, diubah lewat USB dari web

// ---- Versi firmware: NAIKKAN di setiap biner baru, harus sama dengan versi di manifest ----
const char* FW_VERSION = "1.1.1";

// Harus didefinisikan sebelum fungsi mana pun: Arduino IDE membuat deklarasi fungsi otomatis di atas file.
struct SemVer {
  int major = 0, minor = 0, patch = 0;
};

struct FwInfo {
  String version;
  String url;
  String md5;
  size_t size = 0;
};

// ---- Injeksi kesalahan untuk uji Safe OTA (KEMBALIKAN ke 0 setelah uji) ----
//  0 = normal
//  1 = health check gagal (seolah sensor tidak menjawab)
//  2 = crash saat boot masa percobaan (menulis ke alamat 0)
#define FAULT_MODE 0

// ---------- objek ----------
WiFiClient net;                 // koneksi MQTT
PubSubClient mqtt(net);
WiFiClient otaClient;           // koneksi HTTP untuk pull OTA
WiFiClientSecure secureClient;  // koneksi HTTPS untuk pull OTA
OneWire oneWire(PIN_ONEWIRE);
DallasTemperature ds(&oneWire);
#if FEEDER_MODE == 0
Servo servo;
#endif
Preferences prefs;     // pengaturan pakan dan kalibrasi
Preferences otaPrefs;  // status Safe OTA

String tTelemetry, tFeedEvent, tCmdFeed, tCmdOta, tConfig, tStatus, tOta;

// ---------- pengaturan (disimpan di flash, diubah dari web) ----------
struct Settings {
  bool autoOn;
  uint8_t count;
  uint16_t mins[6];  // menit sejak 00:00
  uint8_t servoSec;
  float pulsesPerLiter;
};

Settings cfg = {true, 3, {7 * 60, 12 * 60, 17 * 60, 0, 0, 0}, 3, DEFAULT_PULSES_PER_LITER};

void loadSettings() {
  Settings s;
  if (prefs.getBytesLength("cfg") == sizeof(Settings)) {
    prefs.getBytes("cfg", &s, sizeof(Settings));
    if (s.count <= 6 && s.servoSec >= 1 && s.servoSec <= 10 && s.pulsesPerLiter > 10) cfg = s;
  }
}

void saveSettings() { prefs.putBytes("cfg", &cfg, sizeof(Settings)); }

// ---------- pakan: status dan kondisi aman (safe state) ----------
bool feeding = false;
uint32_t feedEndMs = 0;

#if FEEDER_MODE == 1
HardwareSerial& FeederSerial = Serial2;  // kabel serial ke Arduino pengendali pakan
bool feederOnline = false;               // Arduino menjawab PING dalam FEEDER_TIMEOUT_MS
uint32_t feederLastPong = 0;
uint32_t feederLastPing = 0;
String feederLine;
bool feedPending = false;                // perintah FEED terkirim, menunggu "OK" dari Arduino
uint32_t feedPendingDeadline = 0;
char feedPendingSource[8] = "";
char feedPendingSlot[8] = "";
#endif

// Dipanggil saat boot, saat OTA dimulai, dan sebelum rollback. Selama update dan reboot
// program berhenti dan pin bisa mengambang. Aman di sini artinya:
//   - katup pakan TERTUTUP (jangan ada pakan keluar tanpa kendali)
//   - aerator tetap MENYALA (ikan butuh oksigen), kalau dipasang
void enterSafeState() {
  feeding = false;
#if FEEDER_MODE == 1
  // Perintah SAFE hanya dikirim jika sketch Arduino mengenalnya (lihat config.h)
#ifdef FEEDER_SEND_SAFE
  FeederSerial.print("SAFE\n");  // Arduino menutup katup dan membatalkan pakan yang berjalan
#endif
#else
  if (servo.attached()) servo.write(SERVO_CLOSED_DEG);
#endif
#if PIN_AERATOR >= 0
  pinMode(PIN_AERATOR, OUTPUT);
  digitalWrite(PIN_AERATOR, AERATOR_ON_LEVEL);
#endif
}

// ---------- debit (FS300A) ----------
volatile uint32_t pulses = 0;
portMUX_TYPE pulseMux = portMUX_INITIALIZER_UNLOCKED;

void IRAM_ATTR onPulse() {
  portENTER_CRITICAL_ISR(&pulseMux);
  pulses++;
  portEXIT_CRITICAL_ISR(&pulseMux);
}

uint32_t takePulses() {
  portENTER_CRITICAL(&pulseMux);
  uint32_t p = pulses;
  pulses = 0;
  portEXIT_CRITICAL(&pulseMux);
  return p;
}

// ---------- kekeruhan (SEN0175 analog) ----------
// Rumus dari DFRobot untuk sensor kekeruhan analog (tegangan sensor 2.5-4.2 V).
// Angka NTU masih perkiraan sampai dikalibrasi, lihat README.
float lastTurbV = 0;  // tegangan sensor terakhir (sudah dikali pembagi)

// Mengembalikan NTU, atau -1 jika sensor tampak tidak tersambung / tidak dapat daya.
float readTurbidityNTU() {
  uint32_t sum = 0;
  for (int i = 0; i < 16; i++) {
    sum += analogReadMilliVolts(PIN_TURB);
    delayMicroseconds(300);
  }
  float v = (sum / 16.0f) / 1000.0f * TURB_DIVIDER_RATIO + TURB_V_TRIM;
  lastTurbV = v;
  if (v < TURB_V_DISCONNECTED) return -1.0f;
  // Di bawah 2.5 V (mis. daya rendah) rumus di luar jangkauan, tapi angkanya tetap ditampilkan apa adanya.
  float ntu = -1120.4f * v * v + 5742.3f * v - 4352.9f;
  if (ntu < 0) ntu = 0;
  if (ntu > 3000) ntu = 3000;
  return ntu;
}

// ---------- pakan ----------
void publishFeedEvent(const char* source, const char* slot, bool ok, const char* reason) {
  JsonDocument doc;
  doc["source"] = source;
  if (slot && slot[0]) doc["slot"] = slot;
  if (!ok) {
    doc["ok"] = false;
    doc["reason"] = reason;
  }
  char buf[112];
  size_t n = serializeJson(doc, buf, sizeof(buf));
  if (mqtt.connected()) mqtt.publish(tFeedEvent.c_str(), (const uint8_t*)buf, n, false);
}

// 1 = pakan dimulai, 0 = sedang sibuk (coba lagi nanti), -1 = gagal (tidak dicoba ulang)
int8_t startFeed(uint8_t seconds, const char* source, const char* slot) {
#if FEEDER_MODE == 1
  if (feeding || feedPending) return 0;
  if (!feederOnline) {
    Serial.println("[pakan] GAGAL: Arduino pakan tidak merespons");
    publishFeedEvent(source, slot, false, "feeder");
    return -1;
  }
  feedPending = true;
  feedPendingDeadline = millis() + 2000;
  strlcpy(feedPendingSource, source, sizeof(feedPendingSource));
  strlcpy(feedPendingSlot, slot ? slot : "", sizeof(feedPendingSlot));
  feeding = true;
  feedEndMs = millis() + (uint32_t)seconds * 1000UL + 3000UL;  // jaga-jaga jika "DONE" tidak datang
  FeederSerial.printf("FEED %u\n", seconds);
  Serial.printf("[pakan] %s, perintah FEED %u dikirim ke Arduino\n", source, seconds);
#else
  if (feeding) return 0;
  servo.write(SERVO_OPEN_DEG);
  feeding = true;
  feedEndMs = millis() + (uint32_t)seconds * 1000UL;
  publishFeedEvent(source, slot, true, nullptr);
  Serial.printf("[pakan] %s, servo terbuka %u detik\n", source, seconds);
#endif
  return 1;
}

#if FEEDER_MODE == 1
void feederHandleLine(const String& line) {
  if (line != "PONG") Serial.printf("[pakan] dari Arduino: %s\n", line.c_str());
  if (line == "PONG") {
    feederLastPong = millis();
  } else if (line.startsWith("OK FEED")) {
    feederLastPong = millis();
    if (feedPending) {
      feedPending = false;
      publishFeedEvent(feedPendingSource, feedPendingSlot, true, nullptr);
    }
  } else if (line == "BUSY") {
    if (feedPending) {
      feedPending = false;
      feeding = false;
      publishFeedEvent(feedPendingSource, feedPendingSlot, false, "busy");
    }
  } else if (line == "DONE") {
    feeding = false;
    Serial.println("[pakan] Arduino melapor selesai, katup tertutup");
  }
}

// Baca jawaban Arduino dan kirim PING tiap 5 detik
void feederPoll() {
  while (FeederSerial.available()) {
    char c = (char)FeederSerial.read();
    if (c == '\n') {
      feederLine.trim();
      if (feederLine.length()) feederHandleLine(feederLine);
      feederLine = "";
    } else if (c != '\r' && feederLine.length() < 40) {
      feederLine += c;
    }
  }
  if (millis() - feederLastPing >= 5000) {
    feederLastPing = millis();
    FeederSerial.print("PING\n");
  }
  feederOnline = feederLastPong != 0 && millis() - feederLastPong < FEEDER_TIMEOUT_MS;
}
#endif

void feedTick() {
#if FEEDER_MODE == 1
  if (feedPending && (int32_t)(millis() - feedPendingDeadline) >= 0) {
    feedPending = false;
    feeding = false;
    Serial.println("[pakan] GAGAL: tidak ada jawaban OK dari Arduino");
    publishFeedEvent(feedPendingSource, feedPendingSlot, false, "feeder");
  }
  if (feeding && !feedPending && (int32_t)(millis() - feedEndMs) >= 0) feeding = false;
#else
  if (feeding && (int32_t)(millis() - feedEndMs) >= 0) {
    servo.write(SERVO_CLOSED_DEG);
    feeding = false;
  }
#endif
}

// Jadwal dijalankan di ESP32 sendiri, jadi tetap jalan walau dashboard tertutup.
// RTC_DATA_ATTR bertahan melewati restart lunak (mis. reboot setelah OTA), sehingga
// reboot tepat di menit jadwal tidak memberi pakan dua kali.
RTC_DATA_ATTR int lastFeedKey = -1;

void scheduleTick() {
  static uint32_t last = 0;
  if (millis() - last < 1000) return;
  last = millis();
  if (!cfg.autoOn) return;

  time_t now = time(nullptr);
  if (now < 1700000000) return;  // jam belum sinkron NTP
  struct tm t;
  localtime_r(&now, &t);
  uint16_t m = t.tm_hour * 60 + t.tm_min;
  int key = t.tm_yday * 1440 + m;

  for (uint8_t i = 0; i < cfg.count; i++) {
    if (cfg.mins[i] == m && key != lastFeedKey) {
      char slot[6];
      snprintf(slot, sizeof(slot), "%02u:%02u", m / 60, m % 60);
      // Sudah dicoba (berhasil atau gagal) = jangan diulang di menit yang sama
      if (startFeed(cfg.servoSec, "auto", slot) != 0) lastFeedKey = key;
      break;
    }
  }
}

// ============================================================
//  SAFE OTA: status di flash, versi, health check, rollback
// ============================================================
// Disimpan di flash (NVS), bertahan walau reboot atau OTA.
struct OtaState {
  uint32_t magic;
  char pending[16];      // versi yang sedang dalam masa percobaan
  uint8_t attempts;      // jumlah boot percobaan
  char blacklisted[16];  // versi yang pernah gagal: jangan dipasang lagi
  char lastGood[16];     // versi terakhir yang lolos health check
};

const uint32_t STATE_MAGIC = 0x53464F31;  // "SFO1"; ubah jika struktur OtaState berubah
OtaState st;
bool trialBoot = false;
bool versionMismatch = false;
bool healthDeferred = false;       // health check ditunda sampai Wi-Fi tersambung
bool checkRequested = false;       // diminta dari web lewat cmd/ota
const char* otaStateName = "valid";  // valid | trial | updating | rollback
String lastCheckMsg = "Belum pernah cek";
uint32_t lastCheck = 0;

void saveState() { otaPrefs.putBytes("st", &st, sizeof(OtaState)); }

void loadState() {
  otaPrefs.begin("sfota", false);
  OtaState tmp;
  memset(&tmp, 0, sizeof(tmp));
  if (otaPrefs.getBytesLength("st") == sizeof(OtaState)) otaPrefs.getBytes("st", &tmp, sizeof(OtaState));
  if (tmp.magic == STATE_MAGIC) {
    st = tmp;
  } else {  // pertama kali / data dari sketch lain
    memset(&st, 0, sizeof(st));
    st.magic = STATE_MAGIC;
    strlcpy(st.lastGood, FW_VERSION, sizeof(st.lastGood));
    saveState();
  }
}

void printState() {
  Serial.printf("[State] pending='%s' attempts=%u blacklisted='%s' lastGood='%s'\n", st.pending, st.attempts,
                st.blacklisted, st.lastGood);
}

bool parseSemVer(const String& s, SemVer& v) { return sscanf(s.c_str(), "%d.%d.%d", &v.major, &v.minor, &v.patch) == 3; }

int compareSemVer(const SemVer& a, const SemVer& b) {
  if (a.major != b.major) return a.major - b.major;
  if (a.minor != b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

bool useHttps() { return String(SERVER_BASE).startsWith("https://"); }

WiFiClient& clientFor(const String& url) {
  if (url.startsWith("https://")) return secureClient;
  return otaClient;
}

// Lapor status OTA ke dashboard (retained, jadi langsung tampil saat halaman dibuka)
void publishOta() {
  if (!mqtt.connected()) return;
  JsonDocument d;
  d["fw"] = FW_VERSION;
  d["board"] = "esp32";
  d["group"] = GROUP_ID;
  d["state"] = otaStateName;
  d["pending"] = st.pending;
  d["attempts"] = st.attempts;
  d["max"] = MAX_TRIAL_BOOTS;
  d["blacklisted"] = st.blacklisted;
  d["lastGood"] = st.lastGood;
  d["msg"] = lastCheckMsg;
  char buf[384];
  size_t n = serializeJson(d, buf, sizeof(buf));
  mqtt.publish(tOta.c_str(), (const uint8_t*)buf, n, true);
}

void setCheckMsg(const String& m) {
  lastCheckMsg = m;
  Serial.printf("[OTA] %s\n", m.c_str());
}

// ---------- Wi-Fi, NTP, MQTT ----------
void connectWiFi(uint32_t timeoutMs) {
  wifiSetupBegin();
  Serial.print("[wifi] menyambung");
  uint32_t t0 = millis(), lastDot = 0;
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < timeoutMs) {
    wifiTick();
    handleSerial();
    delay(50);
    if (millis() - lastDot > 500) {
      Serial.print(".");
      lastDot = millis();
    }
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("\n[wifi] tersambung: ");
    Serial.print(WiFi.SSID());
    Serial.print("  ");
    Serial.println(WiFi.localIP());
  } else {
    // Tidak restart: restart berulang saat Wi-Fi mati akan menghabiskan jatah percobaan
    // firmware baru padahal firmware-nya tidak salah.
    Serial.println("\n[wifi] belum tersambung, mencoba terus di latar belakang (ubah jaringan lewat USB dari halaman Pengaturan web)");
  }
}

// ---------- Serial: perintah dari halaman web via USB (Web Serial) ----------
// Protokol: satu baris "SF {json}\n" dari web, dibalas satu baris "SF {json}\n".
// Baris lain (log biasa) diabaikan oleh web. Perintah satu huruf lama tetap jalan di Serial Monitor.
//   {"cmd":"hello"}                      -> info alat, status WiFi, daftar jaringan tersimpan
//   {"cmd":"wifi.scan"}                  -> daftar jaringan terdeteksi (sinkron, beberapa detik)
//   {"cmd":"wifi.add","ssid":"..","pass":".."} -> simpan, lalu langsung coba tersambung
//   {"cmd":"wifi.del","i":0}             -> hapus jaringan tersimpan nomor i
static String serLine;

void serReply(JsonDocument& d) {
  Serial.print("SF ");
  serializeJson(d, Serial);
  Serial.print("\n");
}

void serFillStatus(JsonDocument& d) {
  d["fw"] = FW_VERSION;
  d["connected"] = WiFi.status() == WL_CONNECTED;
  d["ssid"] = WiFi.status() == WL_CONNECTED ? WiFi.SSID() : String("");
  d["ip"] = WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String("");
  d["rssi"] = WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0;
  d["mqtt"] = mqtt.connected();
  JsonArray nets = d["nets"].to<JsonArray>();
  for (uint8_t i = 0; i < wCount; i++) nets.add(wNets[i].ssid);
}

void serCommand(const String& json) {
  JsonDocument in;
  if (deserializeJson(in, json)) {
    JsonDocument e;
    e["ok"] = false;
    e["err"] = "JSON tidak valid";
    serReply(e);
    return;
  }
  String cmd = in["cmd"] | "";
  JsonDocument out;
  out["cmd"] = cmd;
  out["ok"] = true;

  if (cmd == "hello" || cmd == "status") {
    serFillStatus(out);
  } else if (cmd == "wifi.scan") {
    wState = W_IDLE;  // hentikan pemindaian asinkron yang sedang jalan
    WiFi.scanDelete();
    int n = WiFi.scanNetworks();
    JsonArray list = out["list"].to<JsonArray>();
    String seen = "|";
    for (int i = 0; i < n && list.size() < 20; i++) {
      String s = WiFi.SSID(i);
      if (s.length() == 0 || seen.indexOf("|" + s + "|") >= 0) continue;
      seen += s + "|";
      JsonObject o = list.add<JsonObject>();
      o["ssid"] = s;
      o["rssi"] = WiFi.RSSI(i);
      o["open"] = WiFi.encryptionType(i) == WIFI_AUTH_OPEN;
    }
    WiFi.scanDelete();
    wT = 0;  // pindai ulang segera setelah ini jika masih belum tersambung
  } else if (cmd == "wifi.add") {
    String ssid = in["ssid"] | "";
    String pass = in["pass"] | "";
    ssid.trim();
    if (ssid.length() == 0 || ssid.length() > 32 || pass.length() > 63) {
      out["ok"] = false;
      out["err"] = "SSID wajib diisi (maks 32 karakter), password maks 63 karakter";
    } else {
      wifiAddNet(ssid, pass);
      Serial.printf("[wifi] jaringan disimpan: %s\n", ssid.c_str());
      wifiRetryNow(ssid);
      serFillStatus(out);
    }
  } else if (cmd == "wifi.del") {
    if (!wifiDelNet(in["i"] | -1)) {
      out["ok"] = false;
      out["err"] = "Nomor jaringan tidak ada";
    }
    serFillStatus(out);
  } else {
    out["ok"] = false;
    out["err"] = "Perintah tidak dikenal";
  }
  serReply(out);
}

void handleSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      serLine.trim();
      if (serLine.startsWith("SF ")) serCommand(serLine.substring(3));
      serLine = "";
      continue;
    }
    // Perintah satu huruf untuk Serial Monitor (tanpa perlu Enter)
    if (serLine.length() == 0 && (c == 'u' || c == 's' || c == 'f')) {
      if (c == 'u') checkRequested = true;
      if (c == 's') printState();
      if (c == 'f') startFeed(cfg.servoSec, "manual", nullptr);
      continue;
    }
    if (serLine.length() < 400) serLine += c;
    else serLine = "";
  }
}

void syncClock() {
  Serial.print("[NTP] Sinkronisasi jam");
  uint32_t t0 = millis();
  while (time(nullptr) < 1700000000 && millis() - t0 < 15000UL) {
    delay(300);
    Serial.print(".");
  }
  Serial.println(time(nullptr) >= 1700000000 ? " OK" : " GAGAL (HTTPS bisa ditolak)");
}

void ensureMqtt(bool force = false) {
  static uint32_t lastTry = 0;
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  if (!force && millis() - lastTry < 5000) return;
  lastTry = millis();

  String id = "sf-esp-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.print("[mqtt] menyambung... ");
  // Last Will: broker menerbitkan {"online":false} sendiri jika ESP32 mati mendadak
  if (mqtt.connect(id.c_str(), nullptr, nullptr, tStatus.c_str(), 1, true, "{\"online\":false}")) {
    Serial.println("tersambung");
    mqtt.subscribe(tCmdFeed.c_str());
    mqtt.subscribe(tCmdOta.c_str());
    mqtt.subscribe(tConfig.c_str());
    String online = String("{\"online\":true,\"fw\":\"") + FW_VERSION + "\"}";
    mqtt.publish(tStatus.c_str(), online.c_str(), true);
    publishOta();
  } else {
    Serial.printf("gagal (rc=%d)\n", mqtt.state());
  }
}

// ---------- manifest dan instalasi (Pull OTA, Pertemuan 2) ----------
bool fetchManifest(JsonDocument& doc) {
  String url = String(SERVER_BASE) + "/" + GROUP_ID + "/manifest-esp32.json";
  Serial.printf("[Manifest] GET %s\n", url.c_str());
  HTTPClient http;
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  http.setTimeout(10000);
  if (!http.begin(clientFor(url), url)) return false;
  int code = http.GET();
  if (code != HTTP_CODE_OK) {
    setCheckMsg(String("Manifest gagal diambil, HTTP ") + code);
    http.end();
    return false;
  }
  String body = http.getString();
  http.end();
  DeserializationError err = deserializeJson(doc, body);
  if (err) {
    setCheckMsg(String("Manifest rusak: ") + err.c_str());
    return false;
  }
  const char* board = doc["board"] | "";
  if (strcmp(board, "esp32") != 0) {
    setCheckMsg(String("Manifest ditolak: untuk board '") + board + "', perangkat ini esp32");
    return false;
  }
  return true;
}

bool readFw(JsonObjectConst o, FwInfo& fw) {
  if (o.isNull()) return false;
  fw.version = o["version"] | "";
  fw.url = o["url"] | "";
  fw.md5 = o["md5"] | "";
  fw.size = o["size"] | 0;
  return fw.version.length() > 0 && fw.url.length() > 0 && fw.md5.length() == 32 && fw.size > 0;
}

bool installFirmware(const FwInfo& fw) {
  Serial.printf("[OTA] Mengunduh v%s (%u byte)\n", fw.version.c_str(), (unsigned)fw.size);
  enterSafeState();
  otaStateName = "updating";
  setCheckMsg(String("Mengunduh v") + fw.version);
  publishOta();

  HTTPClient http;
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  http.setTimeout(15000);
  if (!http.begin(clientFor(fw.url), fw.url)) return false;
  int code = http.GET();
  if (code != HTTP_CODE_OK) {
    setCheckMsg(String("Unduh gagal, HTTP ") + code);
    http.end();
    return false;
  }
  int len = http.getSize();
  if (len > 0 && (size_t)len != fw.size) {
    setCheckMsg("Ukuran tidak cocok dengan manifest, dibatalkan");
    http.end();
    return false;
  }
  if (!Update.begin(fw.size)) {
    Update.printError(Serial);
    setCheckMsg("Ruang flash tidak cukup (cek skema partisi)");
    http.end();
    return false;
  }
  Update.setMD5(fw.md5.c_str());
  size_t written = Update.writeStream(http.getStream());
  Serial.printf("[OTA] Tertulis %u/%u byte\n", (unsigned)written, (unsigned)fw.size);
  bool ok = Update.end();
  http.end();
  if (!ok) {
    Serial.print("[OTA] Verifikasi gagal: ");
    Update.printError(Serial);
    setCheckMsg("Verifikasi MD5 gagal, program lama tetap jalan");
    return false;
  }
  return true;
}

// ---------- health check (Pertemuan 3) ----------
// Uji fungsi inti Smart Fishery: sensor suhu harus menjawab dengan nilai masuk akal.
bool projectHealthCheck() {
  // DS18B20: tunggu konversi selesai supaya tidak membaca 85 (belum siap) atau -127 (lepas)
  ds.setWaitForConversion(true);
  ds.requestTemperatures();
  float t = ds.getTempCByIndex(0);
  ds.setWaitForConversion(false);
  ds.requestTemperatures();
  if (t == DEVICE_DISCONNECTED_C || t <= 0 || t >= 60 || t == 85.0f) {
    Serial.printf("[Health] GAGAL: suhu DS18B20 tidak masuk akal (%.1f)\n", t);
    return false;
  }
#if HEALTH_REQUIRE_TURB
  float ntu = readTurbidityNTU();
  if (ntu < 0) {
    Serial.printf("[Health] GAGAL: sensor kekeruhan tidak terbaca (%.2f V)\n", lastTurbV);
    return false;
  }
#endif
  return true;
}

bool runHealthCheck() {
  bool ok = true;
  Serial.println("[Health] Menjalankan health check...");

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[Health] GAGAL: Wi-Fi tidak tersambung");
    ok = false;
  }
  uint32_t heap = ESP.getFreeHeap();
  if (heap < MIN_FREE_HEAP) {
    Serial.printf("[Health] GAGAL: heap %u < %u\n", (unsigned)heap, (unsigned)MIN_FREE_HEAP);
    ok = false;
  }
#if HEALTH_I2C_ADDR
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.beginTransmission(HEALTH_I2C_ADDR);
  if (Wire.endTransmission() != 0) {
    Serial.printf("[Health] GAGAL: sensor I2C 0x%02X tidak merespons\n", HEALTH_I2C_ADDR);
    ok = false;
  }
#endif
  if (!projectHealthCheck()) {
    Serial.println("[Health] GAGAL: uji fungsi proyek");
    ok = false;
  }
#if FAULT_MODE == 1
  Serial.println("[FAULT] Injeksi: health check dipaksa gagal");
  ok = false;
#endif
  Serial.println(ok ? "[Health] LULUS" : "[Health] TIDAK LULUS");
  return ok;
}

void confirmFirmware() {
  st.pending[0] = '\0';
  st.attempts = 0;
  strlcpy(st.lastGood, FW_VERSION, sizeof(st.lastGood));
  saveState();
  trialBoot = false;
  otaStateName = "valid";
  setCheckMsg(String("v") + FW_VERSION + " lolos health check (VALID)");
  Serial.printf("[SafeOTA] v%s dikonfirmasi VALID\n", FW_VERSION);
  publishOta();
}

void rollback(const char* reason, const char* badVersion) {
  Serial.printf("[SafeOTA] ROLLBACK v%s: %s\n", badVersion, reason);
  strlcpy(st.blacklisted, badVersion, sizeof(st.blacklisted));
  saveState();  // pending & attempts dibiarkan agar rollback dicoba lagi bila gagal
  enterSafeState();
  otaStateName = "rollback";
  setCheckMsg(String("Rollback v") + badVersion + ": " + reason);
  publishOta();

  JsonDocument doc;
  FwInfo stable;
  if (fetchManifest(doc) && readFw(doc["stable"].as<JsonObjectConst>(), stable)) {
    if (installFirmware(stable)) {
      st.pending[0] = '\0';
      st.attempts = 0;
      strlcpy(st.lastGood, stable.version.c_str(), sizeof(st.lastGood));
      saveState();
      Serial.printf("[SafeOTA] Kembali ke v%s. Reboot...\n", stable.version.c_str());
      delay(500);
      ESP.restart();
    }
  }
  // Tanpa server, rollback tingkat aplikasi tidak bisa berjalan.
  setCheckMsg("Rollback gagal (server/manifest), mencoba lagi 30 detik");
  publishOta();
  enterSafeState();
  delay(30000);
  ESP.restart();
}

// Dipanggil sangat awal saat boot, sebelum kode yang mungkin crash.
void beginBootCheck() {
  if (st.pending[0] != '\0' && strcmp(st.pending, FW_VERSION) == 0) {
    st.attempts++;
    saveState();
    trialBoot = true;
    otaStateName = "trial";
    Serial.printf("[SafeOTA] TRIAL BOOT v%s, percobaan %u/%u\n", FW_VERSION, st.attempts, (unsigned)MAX_TRIAL_BOOTS);
  } else if (st.pending[0] != '\0') {
    // Manifest bilang v'pending', tetapi biner yang berjalan melapor versi lain.
    // Biasanya FW_VERSION lupa dinaikkan. Biner ini tidak bisa dipercaya.
    Serial.printf("[SafeOTA] PERINGATAN: manifest v%s tetapi biner melapor v%s\n", st.pending, FW_VERSION);
    versionMismatch = true;
  }
}

void decideTrial() {
  if (runHealthCheck()) confirmFirmware();
  else rollback("health check gagal", FW_VERSION);
}

void checkForUpdate() {
  JsonDocument doc;
  if (!fetchManifest(doc)) {
    publishOta();
    return;
  }

  FwInfo latest;
  if (!readFw(doc["latest"].as<JsonObjectConst>(), latest)) {
    setCheckMsg("Entri 'latest' di manifest tidak lengkap");
    publishOta();
    return;
  }
  SemVer cur, next;
  if (!parseSemVer(FW_VERSION, cur) || !parseSemVer(latest.version, next)) {
    setCheckMsg("Format versi harus MAJOR.MINOR.PATCH");
    publishOta();
    return;
  }
  Serial.printf("[Versi] Berjalan v%s | Server v%s\n", FW_VERSION, latest.version.c_str());

  if (latest.version == st.blacklisted) {
    setCheckMsg(String("v") + latest.version + " ada di blacklist (pernah gagal), diabaikan");
    publishOta();
    return;
  }
  if (compareSemVer(next, cur) <= 0) {
    setCheckMsg(String("Sudah terbaru (v") + FW_VERSION + ")");
    publishOta();
    return;
  }
  if (installFirmware(latest)) {
    strlcpy(st.pending, latest.version.c_str(), sizeof(st.pending));
    st.attempts = 0;
    saveState();
    setCheckMsg(String("v") + latest.version + " terpasang, reboot ke masa percobaan");
    publishOta();
    delay(500);
    ESP.restart();
  }
  otaStateName = trialBoot ? "trial" : "valid";
  publishOta();
}

// ---------- Push OTA (Pertemuan 1) ----------
#if ENABLE_PUSH_OTA
bool pushOtaReady = false;

void setupPushOta() {
  String host = String("iot-") + GROUP_ID;
  ArduinoOTA.setHostname(host.c_str());
  ArduinoOTA.setPassword(OTA_PASSWORD);

  ArduinoOTA.onStart([]() {
    enterSafeState();
    // Upload dari laptop adalah pilihan pengembang: batalkan masa percobaan yang tertunda
    st.pending[0] = '\0';
    st.attempts = 0;
    saveState();
    Serial.printf("[PushOTA] Mulai menerima %s\n", ArduinoOTA.getCommand() == U_FLASH ? "firmware" : "filesystem");
  });
  ArduinoOTA.onEnd([]() { Serial.println("\n[PushOTA] Transfer selesai. Reboot..."); });
  ArduinoOTA.onProgress([](unsigned int progress, unsigned int total) {
    if (total > 0) Serial.printf("[PushOTA] Progres: %u%%\r", (progress * 100U) / total);
  });
  ArduinoOTA.onError([](ota_error_t error) {
    Serial.printf("\n[PushOTA] Error[%u]: ", (unsigned)error);
    switch (error) {
      case OTA_AUTH_ERROR: Serial.println("password OTA salah"); break;
      case OTA_BEGIN_ERROR: Serial.println("ruang flash tidak cukup / partisi tanpa OTA"); break;
      case OTA_CONNECT_ERROR: Serial.println("gagal koneksi ke PC"); break;
      case OTA_RECEIVE_ERROR: Serial.println("data terputus di tengah transfer"); break;
      case OTA_END_ERROR: Serial.println("verifikasi akhir gagal"); break;
      default: Serial.println("tidak dikenal"); break;
    }
  });
  ArduinoOTA.begin();
  Serial.printf("[PushOTA] Siap. Hostname: %s (port jaringan di Arduino IDE)\n", host.c_str());
}
#endif

// ---------- MQTT: pesan masuk ----------
void applyConfig(JsonDocument& doc) {
  JsonObject f = doc["feed"];
  if (!f.isNull()) {
    cfg.autoOn = f["auto"] | cfg.autoOn;
    int sec = f["servoSeconds"] | (int)cfg.servoSec;
    cfg.servoSec = constrain(sec, 1, 10);
    JsonArray a = f["times"];
    if (!a.isNull()) {
      uint8_t n = 0;
      for (JsonVariant v : a) {
        if (n >= 6) break;
        const char* s = v.as<const char*>();
        int h, mm;
        if (s && sscanf(s, "%d:%d", &h, &mm) == 2 && h >= 0 && h < 24 && mm >= 0 && mm < 60) {
          cfg.mins[n++] = h * 60 + mm;
        }
      }
      cfg.count = n;
    }
  }
  JsonObject d = doc["drain"];
  if (!d.isNull()) {
    float p = d["pulsesPerLiter"] | cfg.pulsesPerLiter;
    if (p > 10 && p < 5000) cfg.pulsesPerLiter = p;
  }
  saveSettings();
  Serial.printf("[config] auto=%d jadwal=%u servo=%us ppl=%.0f\n", cfg.autoOn, cfg.count, cfg.servoSec, cfg.pulsesPerLiter);
}

void onMessage(char* topic, byte* payload, unsigned int len) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, len)) return;  // bukan JSON, abaikan

  if (tCmdFeed == topic) {
    int sec = doc["seconds"] | (int)cfg.servoSec;
    startFeed(constrain(sec, 1, 10), "manual", nullptr);
  } else if (tCmdOta == topic) {
    // Cek update memakai HTTP yang memblokir: jangan dijalankan di dalam callback
    if (strcmp(doc["action"] | "", "check") == 0) checkRequested = true;
  } else if (tConfig == topic) {
    applyConfig(doc);
  }
}

// ---------- telemetri ----------
void telemetryTick() {
  static uint32_t last = 0;
  uint32_t nowMs = millis();
  if (nowMs - last < TELEMETRY_MS) return;
  uint32_t elapsed = nowMs - last;
  last = nowMs;
  if (elapsed > 5000) elapsed = TELEMETRY_MS;  // lewati putaran pertama / jeda lama

  // Debit: pulsa -> liter -> L/menit
  uint32_t p = takePulses();
  float flow = (p / cfg.pulsesPerLiter) / (elapsed / 60000.0f);
  if (flow < 0.3f) flow = 0;  // di bawah batas baca FS300A, anggap diam

  // Suhu: baca hasil konversi putaran lalu, minta konversi baru
  float temp = ds.getTempCByIndex(0);
  ds.requestTemperatures();
  bool tempOk = temp > -55 && temp < 125 && temp != 85.0f;  // -127 = sensor lepas, 85 = belum siap

  float turb = readTurbidityNTU();  // -1 = sensor tidak tersambung

  JsonDocument doc;
  if (tempOk) doc["temp"] = serialized(String(temp, 1));
  if (turb >= 0) doc["turbidity"] = serialized(String(turb, 0));
  doc["turbV"] = serialized(String(lastTurbV, 2));
  doc["flow"] = serialized(String(flow, 1));
#if FEEDER_MODE == 1
  doc["feeder"] = feederOnline ? 1 : 0;
#endif
  char buf[176];
  size_t n = serializeJson(doc, buf, sizeof(buf));

  if (mqtt.connected()) mqtt.publish(tTelemetry.c_str(), (const uint8_t*)buf, n, false);
  String tempText = tempOk ? String(temp, 1) : String("sensor suhu tidak terbaca");
  String turbText = turb >= 0 ? String(turb, 0) + " NTU" : String("tidak terbaca");
  Serial.printf("suhu=%s | keruh=%s (%.2f V) | debit=%.1f L/mnt | mqtt=%s | v%s\n", tempText.c_str(), turbText.c_str(),
                lastTurbV, flow, mqtt.connected() ? "ok" : "putus", FW_VERSION);
}

// ---------- setup & loop ----------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.printf("\n=== Smart Fishery | %s | esp32 | firmware v%s ===\n", GROUP_ID, FW_VERSION);

  // 1. Katup pakan dan aerator ke kondisi aman paling dulu
#if FEEDER_MODE == 1
  FeederSerial.begin(FEEDER_BAUD, SERIAL_8N1, FEEDER_RX, FEEDER_TX);
  feederLastPing = millis() - 5000;  // PING pertama langsung di putaran loop pertama
#else
  servo.setPeriodHertz(50);
  servo.attach(PIN_SERVO, 500, 2400);
#endif
  enterSafeState();

  // 2. Hitung percobaan paling awal, sebelum kode yang mungkin crash
  loadState();
  beginBootCheck();
  printState();

  prefs.begin("sf", false);
  loadSettings();

  String prefix = TOPIC_PREFIX;
  tTelemetry = prefix + "/telemetry";
  tFeedEvent = prefix + "/event/feed";
  tCmdFeed = prefix + "/cmd/feed";
  tCmdOta = prefix + "/cmd/ota";
  tConfig = prefix + "/config";
  tStatus = prefix + "/status";
  tOta = prefix + "/ota";

  // 3. Sensor
  pinMode(PIN_FLOW, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onPulse, FALLING);
  analogSetPinAttenuation(PIN_TURB, ADC_11db);
  ds.begin();
  ds.setWaitForConversion(false);
  ds.requestTemperatures();

  // 4. Jaringan
  connectWiFi(trialBoot ? 30000 : 20000);
  configTime(TZ_OFFSET_SEC, 0, "pool.ntp.org", "time.google.com");
  if (useHttps() && WiFi.status() == WL_CONNECTED) {
    syncClock();
    secureClient.setCACert(ROOT_CA_PEM);
  }
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(1024);
  mqtt.setKeepAlive(30);
  mqtt.setSocketTimeout(5);
  mqtt.setCallback(onMessage);
  ensureMqtt(true);  // supaya status TRIAL / ROLLBACK terlapor ke dashboard
  delay(800);        // beri waktu konversi suhu pertama

  // 5. Keputusan Safe OTA
  if (versionMismatch) rollback("versi biner tidak sama dengan versi di manifest", st.pending);
  if (trialBoot && st.attempts > MAX_TRIAL_BOOTS) rollback("terlalu banyak crash/reboot saat masa percobaan", FW_VERSION);

#if FAULT_MODE == 2
  if (trialBoot) {
    Serial.println("[FAULT] Injeksi: crash (tulis ke alamat 0)");
    delay(100);
    volatile int* p = nullptr;
    *p = 42;
  }
#endif

  if (trialBoot) {
    if (WiFi.status() == WL_CONNECTED) {
      decideTrial();
    } else {
      healthDeferred = true;
      Serial.println("[SafeOTA] Wi-Fi belum tersambung, health check ditunda sampai tersambung");
    }
  }

  Serial.println("Ketik 'u' cek update, 's' lihat status OTA, 'f' tes pakan.");
  lastCheck = millis();
#if ENABLE_PULL_OTA
  if (WiFi.status() == WL_CONNECTED && !trialBoot) checkForUpdate();
#endif
}

void loop() {
#if ENABLE_PUSH_OTA
  if (!pushOtaReady && WiFi.status() == WL_CONNECTED) {
    setupPushOta();
    pushOtaReady = true;
  }
  if (pushOtaReady) ArduinoOTA.handle();
#endif

  wifiTick();
  ensureMqtt();
  mqtt.loop();
#if FEEDER_MODE == 1
  feederPoll();
#endif
  feedTick();
  scheduleTick();
  telemetryTick();

  if (healthDeferred && WiFi.status() == WL_CONNECTED) {
    healthDeferred = false;
    decideTrial();
  }

  // Jangan mulai update saat servo sedang membuka katup pakan
#if ENABLE_PULL_OTA
  bool due = millis() - lastCheck >= CHECK_INTERVAL_MS;
#else
  bool due = false;
#endif
  if ((due || checkRequested) && !feeding && !healthDeferred && WiFi.status() == WL_CONNECTED) {
    lastCheck = millis();
    checkRequested = false;
    checkForUpdate();
  }

  handleSerial();
}