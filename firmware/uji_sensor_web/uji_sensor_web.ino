/*
  Smart Fishery: sketch UJI (sensor + web + pakan lewat Arduino Uno)

  Versi sederhana dari sketch tes 3 sensor, ditambah:
    - kirim data ke dashboard web lewat MQTT (topic sama dengan firmware lengkap)
    - perintah "Beri pakan sekarang" dari web diteruskan ke Arduino Uno lewat kabel serial
    - pembacaan kekeruhan yang benar untuk ESP32 (atenuasi 11 dB, pembagi tegangan)
  Belum ada: jadwal pakan otomatis dan OTA. Keduanya ada di firmware lengkap
  (firmware/smart_fishery) yang dipakai setelah tahap uji ini beres.

  Library (Library Manager): PubSubClient, OneWire, DallasTemperature.
  Board: ESP32 Dev Module. Serial Monitor: 115200.

  Kabel:
    DS18B20  data GPIO33 (+ resistor 4.7k ke 3V3), merah 3V3, hitam GND
    SEN0175  V ke 5V, G ke GND, pin A ke GPIO34 LEWAT pembagi 10k + 10k (titik tengah ke GPIO34)
    FS300A   sinyal GPIO27, merah 5V, hitam GND (boleh belum dipasang)
    Arduino Uno: GPIO17 -> D10, D11 -> pembagi 10k/20k -> GPIO16, GND bersama
*/

#include <WiFi.h>
#include <PubSubClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// ============ ISI BAGIAN INI DULU ============
const char* WIFI_SSID = "ISI_NAMA_WIFI";    // harus 2.4 GHz
const char* WIFI_PASS = "ISI_PASSWORD_WIFI";
const char* MQTT_HOST = "broker.hivemq.com";  // broker PUBLIK
const uint16_t MQTT_PORT = 1883;
// Awalan topic: acak dan unik, sama persis dengan "Awalan topic" di Pengaturan dashboard.
// Buat dengan: node -e "console.log('smartfishery/'+require('crypto').randomBytes(6).toString('hex'))"
const char* TOPIC_PREFIX = "smartfishery/GANTI-DENGAN-AWALAN-ACAKMU";

// ============ PIN ============
#define TURBIDITY_PIN 34  // Sensor kekeruhan (analog, ADC1)
#define FLOW_PIN 27       // FS300A
#define TEMP_PIN 33       // DS18B20
#define FEEDER_RX 16      // ESP32 RX2 <- TX Arduino (lewat pembagi tegangan)
#define FEEDER_TX 17      // ESP32 TX2 -> RX Arduino

// ============ KALIBRASI ============
const float FLOW_CALIBRATION = 5.5;   // Hz per L/menit (FS300A G3/4")
const float TURB_DIVIDER_RATIO = 2.0; // dua resistor sama = 2.0. Tanpa pembagi = 1.0
const float TURB_V_DISCONNECTED = 0.3;  // di bawah ini dianggap sensor tidak dapat daya / tidak tersambung

// 1 = Arduino pakan terpasang. 0 = belum terpasang (dashboard akan menandainya tidak merespons)
#define FEEDER_ENABLED 1
#define FEEDER_BAUD 9600
const uint32_t FEEDER_TIMEOUT_MS = 12000;

// ---------- objek ----------
WiFiClient net;
PubSubClient mqtt(net);
OneWire oneWire(TEMP_PIN);
DallasTemperature sensors(&oneWire);

String tTelemetry, tFeedEvent, tCmdFeed, tStatus;

// ---------- debit ----------
volatile uint32_t pulseCount = 0;
portMUX_TYPE pulseMux = portMUX_INITIALIZER_UNLOCKED;
float totalLiters = 0.0;

void IRAM_ATTR pulseCounter() {
  portENTER_CRITICAL_ISR(&pulseMux);
  pulseCount++;
  portEXIT_CRITICAL_ISR(&pulseMux);
}

uint32_t takePulses() {
  portENTER_CRITICAL(&pulseMux);
  uint32_t p = pulseCount;
  pulseCount = 0;
  portEXIT_CRITICAL(&pulseMux);
  return p;
}

// ---------- kekeruhan ----------
float lastTurbV = 0;  // tegangan sensor sebenarnya (sudah dikali pembagi)
int lastTurbADC = 0;

// Mengembalikan NTU perkiraan, atau -1 jika sensor tidak tersambung / tidak dapat daya.
float readTurbidity() {
  uint32_t mv = 0;
  uint32_t adc = 0;
  for (int i = 0; i < 16; i++) {
    mv += analogReadMilliVolts(TURBIDITY_PIN);
    adc += analogRead(TURBIDITY_PIN);
    delay(2);
  }
  lastTurbADC = adc / 16;
  lastTurbV = (mv / 16.0f) / 1000.0f * TURB_DIVIDER_RATIO;
  if (lastTurbV < TURB_V_DISCONNECTED) return -1.0f;
  if (lastTurbV < 2.5f) return 3000.0f;  // di luar jangkauan rumus
  float ntu = -1120.4f * lastTurbV * lastTurbV + 5742.3f * lastTurbV - 4352.9f;  // rumus DFRobot, perkiraan
  if (ntu < 0) ntu = 0;
  if (ntu > 3000) ntu = 3000;
  return ntu;
}

// ---------- pakan lewat Arduino Uno ----------
HardwareSerial& FeederSerial = Serial2;
bool feederOnline = false;
uint32_t feederLastPong = 0;
uint32_t feederLastPing = 0;
String feederLine;
bool feedPending = false;
uint32_t feedPendingDeadline = 0;

void publishFeedEvent(bool ok, const char* reason) {
  if (!mqtt.connected()) return;
  String s = "{\"source\":\"manual\"";
  if (!ok) s += String(",\"ok\":false,\"reason\":\"") + reason + "\"";
  s += "}";
  mqtt.publish(tFeedEvent.c_str(), s.c_str());
}

void startFeed(int seconds) {
  if (!feederOnline || feedPending) {
    Serial.println("[pakan] GAGAL: Arduino pakan tidak merespons");
    publishFeedEvent(false, "feeder");
    return;
  }
  feedPending = true;
  feedPendingDeadline = millis() + 2000;
  FeederSerial.printf("FEED %d\n", seconds);
  Serial.printf("[pakan] perintah FEED %d dikirim ke Arduino\n", seconds);
}

void feederHandleLine(const String& line) {
  if (line == "PONG") {
    feederLastPong = millis();
  } else if (line.startsWith("OK FEED")) {
    feederLastPong = millis();
    if (feedPending) {
      feedPending = false;
      publishFeedEvent(true, "");
      Serial.println("[pakan] Arduino menjawab OK, katup terbuka");
    }
  } else if (line == "BUSY") {
    if (feedPending) {
      feedPending = false;
      publishFeedEvent(false, "busy");
    }
  } else if (line == "DONE") {
    Serial.println("[pakan] selesai, katup tertutup");
  }
}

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
#if FEEDER_ENABLED
  if (millis() - feederLastPing >= 5000) {
    feederLastPing = millis();
    FeederSerial.print("PING\n");
  }
  feederOnline = feederLastPong != 0 && millis() - feederLastPong < FEEDER_TIMEOUT_MS;
#else
  feederOnline = false;
#endif
  if (feedPending && (int32_t)(millis() - feedPendingDeadline) >= 0) {
    feedPending = false;
    Serial.println("[pakan] GAGAL: tidak ada jawaban OK dari Arduino");
    publishFeedEvent(false, "feeder");
  }
}

// ---------- Wi-Fi dan MQTT ----------
void ensureWifi() {
  static uint32_t lastTry = 0;
  static bool wasConnected = false;
  bool now = WiFi.status() == WL_CONNECTED;
  if (now && !wasConnected) {
    Serial.print("[wifi] tersambung, IP ");
    Serial.println(WiFi.localIP());
  }
  wasConnected = now;
  if (now || millis() - lastTry < 10000) return;
  lastTry = millis();
  Serial.println("[wifi] menyambung...");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void ensureMqtt() {
  static uint32_t lastTry = 0;
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED || millis() - lastTry < 5000) return;
  lastTry = millis();
  String id = "sf-uji-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.print("[mqtt] menyambung... ");
  // Last Will: broker menerbitkan "offline" sendiri jika ESP32 mati mendadak
  if (mqtt.connect(id.c_str(), nullptr, nullptr, tStatus.c_str(), 1, true, "{\"online\":false}")) {
    Serial.println("tersambung");
    mqtt.subscribe(tCmdFeed.c_str());
    mqtt.publish(tStatus.c_str(), "{\"online\":true,\"fw\":\"uji\"}", true);
  } else {
    Serial.printf("gagal (rc=%d)\n", mqtt.state());
  }
}

void onMessage(char* topic, byte* payload, unsigned int len) {
  if (tCmdFeed != topic) return;
  char buf[64];
  unsigned int n = len < sizeof(buf) - 1 ? len : sizeof(buf) - 1;
  memcpy(buf, payload, n);
  buf[n] = '\0';
  int seconds = 3;  // bawaan jika "seconds" tidak ada
  const char* p = strstr(buf, "\"seconds\"");
  if (p && (p = strchr(p, ':'))) seconds = atoi(p + 1);
  startFeed(constrain(seconds, 1, 10));
}

// ---------- setup dan loop ----------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== Smart Fishery: sketch uji (sensor + web + pakan) ===");

  String prefix = TOPIC_PREFIX;
  tTelemetry = prefix + "/telemetry";
  tFeedEvent = prefix + "/event/feed";
  tCmdFeed = prefix + "/cmd/feed";
  tStatus = prefix + "/status";

  FeederSerial.begin(FEEDER_BAUD, SERIAL_8N1, FEEDER_RX, FEEDER_TX);
  feederLastPing = millis() - 5000;  // PING pertama langsung

  sensors.begin();
  sensors.setWaitForConversion(false);  // jangan memblokir loop menunggu sensor suhu
  sensors.requestTemperatures();

  pinMode(FLOW_PIN, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(FLOW_PIN), pulseCounter, FALLING);
  analogSetPinAttenuation(TURBIDITY_PIN, ADC_11db);  // wajib agar ADC bisa membaca sampai ~3.1 V

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setKeepAlive(30);
  mqtt.setSocketTimeout(5);
  mqtt.setCallback(onMessage);
}

void loop() {
  ensureWifi();
  ensureMqtt();
  mqtt.loop();
  feederPoll();

  static uint32_t lastTime = 0;
  uint32_t nowMs = millis();
  if (nowMs - lastTime < 1000) return;
  float seconds = (nowMs - lastTime) / 1000.0f;
  if (lastTime == 0 || seconds > 5) seconds = 1.0f;  // putaran pertama / jeda lama
  lastTime = nowMs;

  // 1. Debit (FS300A)
  float flowRate = (takePulses() / seconds) / FLOW_CALIBRATION;  // L/menit
  if (flowRate < 0.3f) flowRate = 0;
  totalLiters += (flowRate / 60.0f) * seconds;

  // 2. Suhu (hasil konversi putaran lalu, lalu minta konversi baru)
  float tempC = sensors.getTempCByIndex(0);
  sensors.requestTemperatures();
  bool tempOk = tempC > -55 && tempC < 125 && tempC != 85.0f;  // -127 = lepas, 85 = belum siap

  // 3. Kekeruhan
  float ntu = readTurbidity();

  // --- Serial Monitor ---
  Serial.print("Suhu: ");
  if (tempOk) {
    Serial.print(tempC, 2);
    Serial.print(" C");
  } else {
    Serial.print("ERROR (cek kabel / resistor 4.7k)");
  }
  Serial.printf(" | Debit: %.2f L/min (Total: %.2f L)", flowRate, totalLiters);
  Serial.printf(" | Keruh: ADC=%d, sensor=%.2f V", lastTurbADC, lastTurbV);
  if (ntu < 0) Serial.print(" -> TIDAK TERBACA (sensor tanpa daya / kabel A lepas)");
  else Serial.printf(" -> %.0f NTU (perkiraan)", ntu);
  Serial.printf(" | pakan=%s | mqtt=%s\n", feederOnline ? "ok" : "tidak merespons", mqtt.connected() ? "ok" : "putus");

  // --- Kirim ke dashboard ---
  if (mqtt.connected()) {
    String s = "{";
    if (tempOk) s += "\"temp\":" + String(tempC, 1) + ",";
    if (ntu >= 0) s += "\"turbidity\":" + String(ntu, 0) + ",";
    s += "\"turbV\":" + String(lastTurbV, 2) + ",\"flow\":" + String(flowRate, 1) + ",\"feeder\":" + String(feederOnline ? 1 : 0) + "}";
    mqtt.publish(tTelemetry.c_str(), s.c_str());
  }
}
