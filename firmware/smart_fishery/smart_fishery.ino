/*
  Smart Fishery: firmware ESP32
  Sensor : DS18B20 (suhu), FS300A (debit), SEN0175 (kekeruhan, analog)
  Aktuator: servo katup pakan
  Terhubung ke dashboard web lewat MQTT.

  Topic (awalan = TOPIC_PREFIX di config.h):
    <prefix>/telemetry   publish  {"temp":28.3,"turbidity":24,"flow":0.0}
    <prefix>/event/feed  publish  {"source":"auto","slot":"07:00"} | {"source":"manual"}
    <prefix>/cmd/feed    subscribe {"seconds":3}
    <prefix>/config      subscribe jadwal pakan dan kalibrasi (retained)

  Library: PubSubClient, ArduinoJson (v7), OneWire, DallasTemperature, ESP32Servo
*/

#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <ESP32Servo.h>
#include <Preferences.h>
#include <time.h>
#include "config.h"

// ---------- objek ----------
WiFiClient net;
PubSubClient mqtt(net);
OneWire oneWire(PIN_ONEWIRE);
DallasTemperature ds(&oneWire);
Servo servo;
Preferences prefs;

String tTelemetry, tFeedEvent, tCmdFeed, tConfig;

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
float lastTurbV = 0;  // tegangan sensor terakhir (sudah dikali pembagi), dicetak untuk kalibrasi

float readTurbidityNTU() {
  uint32_t sum = 0;
  for (int i = 0; i < 16; i++) {
    sum += analogReadMilliVolts(PIN_TURB);
    delayMicroseconds(300);
  }
  float v = (sum / 16.0f) / 1000.0f * TURB_DIVIDER_RATIO + TURB_V_TRIM;
  lastTurbV = v;
  if (v < 2.5f) return 3000.0f;
  float ntu = -1120.4f * v * v + 5742.3f * v - 4352.9f;
  if (ntu < 0) ntu = 0;
  if (ntu > 3000) ntu = 3000;
  return ntu;
}

// ---------- pakan (servo) ----------
bool feeding = false;
uint32_t feedEndMs = 0;

bool startFeed(uint8_t seconds, const char* source, const char* slot) {
  if (feeding) return false;
  servo.write(SERVO_OPEN_DEG);
  feeding = true;
  feedEndMs = millis() + (uint32_t)seconds * 1000UL;

  JsonDocument doc;
  doc["source"] = source;
  if (slot) doc["slot"] = slot;
  char buf[96];
  size_t n = serializeJson(doc, buf, sizeof(buf));
  if (mqtt.connected()) mqtt.publish(tFeedEvent.c_str(), (const uint8_t*)buf, n, false);
  Serial.printf("[pakan] %s, servo terbuka %u detik\n", source, seconds);
  return true;
}

void feedTick() {
  if (feeding && (int32_t)(millis() - feedEndMs) >= 0) {
    servo.write(SERVO_CLOSED_DEG);
    feeding = false;
  }
}

// Jadwal dijalankan di ESP32 sendiri, jadi tetap jalan walau dashboard tertutup
int lastFeedKey = -1;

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
      if (startFeed(cfg.servoSec, "auto", slot)) lastFeedKey = key;
      break;
    }
  }
}

// ---------- MQTT ----------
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
  } else if (tConfig == topic) {
    applyConfig(doc);
  }
}

void ensureMqtt() {
  static uint32_t lastTry = 0;
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  if (millis() - lastTry < 5000) return;
  lastTry = millis();

  String id = "sf-esp-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.print("[mqtt] menyambung... ");
  if (mqtt.connect(id.c_str())) {
    Serial.println("tersambung");
    mqtt.subscribe(tCmdFeed.c_str());
    mqtt.subscribe(tConfig.c_str());
  } else {
    Serial.printf("gagal (rc=%d)\n", mqtt.state());
  }
}

void ensureWifi() {
  static uint32_t lastTry = 0;
  if (WiFi.status() == WL_CONNECTED || millis() - lastTry < 10000) return;
  lastTry = millis();
  Serial.println("[wifi] menyambung ulang...");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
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

  float turb = readTurbidityNTU();

  JsonDocument doc;
  if (tempOk) doc["temp"] = serialized(String(temp, 1));
  doc["turbidity"] = serialized(String(turb, 0));
  doc["flow"] = serialized(String(flow, 1));
  char buf[128];
  size_t n = serializeJson(doc, buf, sizeof(buf));

  if (mqtt.connected()) mqtt.publish(tTelemetry.c_str(), (const uint8_t*)buf, n, false);
  String tempText = tempOk ? String(temp, 1) : String("sensor suhu tidak terbaca");
  Serial.printf("suhu=%s | keruh=%.0f NTU (%.2f V) | debit=%.1f L/mnt | mqtt=%s\n", tempText.c_str(), turb, lastTurbV, flow,
                mqtt.connected() ? "ok" : "putus");
}

// ---------- setup & loop ----------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\nSmart Fishery menyala");

  prefs.begin("sf", false);
  loadSettings();

  String prefix = TOPIC_PREFIX;
  tTelemetry = prefix + "/telemetry";
  tFeedEvent = prefix + "/event/feed";
  tCmdFeed = prefix + "/cmd/feed";
  tConfig = prefix + "/config";

  // Servo
  servo.setPeriodHertz(50);
  servo.attach(PIN_SERVO, 500, 2400);
  servo.write(SERVO_CLOSED_DEG);

  // Flow
  pinMode(PIN_FLOW, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onPulse, FALLING);

  // Kekeruhan
  analogSetPinAttenuation(PIN_TURB, ADC_11db);

  // Suhu
  ds.begin();
  ds.setWaitForConversion(false);
  ds.requestTemperatures();

  // WiFi, NTP, MQTT
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) {
    delay(300);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("\n[wifi] tersambung: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("\n[wifi] belum tersambung, mencoba terus");
  }

  configTime(TZ_OFFSET_SEC, 0, "pool.ntp.org", "time.google.com");

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(1024);
  mqtt.setCallback(onMessage);

  delay(800);  // beri waktu konversi suhu pertama
}

void loop() {
  ensureWifi();
  ensureMqtt();
  mqtt.loop();
  feedTick();
  scheduleTick();
  telemetryTick();
}
