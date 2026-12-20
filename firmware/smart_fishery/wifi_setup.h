#pragma once
/*
  WiFi fleksibel untuk Smart Fishery.

  - Menyimpan sampai 5 jaringan di flash (Preferences). Saat menyala atau saat putus,
    alat memindai (tanpa memblokir loop) dan memilih jaringan tersimpan dengan sinyal terkuat.
  - Jaringan diubah lewat USB dari halaman Pengaturan web (lihat handleSerial() di smart_fishery.ino).
  - Jaringan yang berulang kali gagal (misal password salah) dilewati sementara, jadi alat
    tidak terjebak di satu jaringan.
  - Opsional: secrets.h (di-.gitignore) boleh mendefinisikan WIFI_SSID / WIFI_PASS sebagai
    jaringan cadangan. Jangan taruh password di config.h yang di-commit.
*/

#include <WiFi.h>
#include <Preferences.h>

#if __has_include("secrets.h")
#include "secrets.h"
#endif
#ifndef WIFI_SSID
#define WIFI_SSID ""
#define WIFI_PASS ""
#endif
#define WIFI_MAX_NETS 5

struct WifiNet {
  String ssid;
  String pass;
};

static WifiNet wNets[WIFI_MAX_NETS];
static uint8_t wCount = 0;
static uint8_t wFail[WIFI_MAX_NETS + 1];  // slot terakhir = jaringan cadangan dari secrets.h
static Preferences wPrefs;
static bool wTryNow = false;
static uint8_t wBlind = 0;
static int wTrying = -1;
static String wPrefer;  // jaringan yang baru dipilih pengguna: dicoba lebih dulu selama terlihat

enum WifiState { W_IDLE, W_SCAN, W_TRY };
static WifiState wState = W_IDLE;
static uint32_t wT = 0;

// ---------- penyimpanan ----------
static void wifiLoadNets() {
  wCount = 0;
  wPrefs.begin("wifi", false);
  uint8_t n = wPrefs.getUChar("n", 0);
  if (n > WIFI_MAX_NETS) n = 0;
  for (uint8_t i = 0; i < n; i++) {
    String s = wPrefs.getString(("s" + String(i)).c_str(), "");
    if (s.length() == 0) continue;
    wNets[wCount].ssid = s;
    wNets[wCount].pass = wPrefs.getString(("p" + String(i)).c_str(), "");
    wCount++;
  }
  wPrefs.end();
}

static void wifiSaveNets() {
  wPrefs.begin("wifi", false);
  wPrefs.putUChar("n", wCount);
  for (uint8_t i = 0; i < WIFI_MAX_NETS; i++) {
    String ks = "s" + String(i), kp = "p" + String(i);
    if (i < wCount) {
      wPrefs.putString(ks.c_str(), wNets[i].ssid);
      wPrefs.putString(kp.c_str(), wNets[i].pass);
    } else {
      wPrefs.remove(ks.c_str());
      wPrefs.remove(kp.c_str());
    }
  }
  wPrefs.end();
}

static void wifiAddNet(const String& ssid, const String& pass) {
  for (uint8_t i = 0; i < wCount; i++) {
    if (wNets[i].ssid == ssid) {  // sudah ada: perbarui password
      wNets[i].pass = pass;
      wFail[i] = 0;
      wifiSaveNets();
      return;
    }
  }
  if (wCount == WIFI_MAX_NETS) {  // penuh: buang yang terlama
    for (uint8_t i = 1; i < WIFI_MAX_NETS; i++) {
      wNets[i - 1] = wNets[i];
      wFail[i - 1] = wFail[i];
    }
    wCount--;
  }
  wNets[wCount].ssid = ssid;
  wNets[wCount].pass = pass;
  wFail[wCount] = 0;
  wCount++;
  wifiSaveNets();
}

static bool wifiDelNet(int idx) {
  if (idx < 0 || idx >= wCount) return false;
  for (uint8_t i = idx + 1; i < wCount; i++) {
    wNets[i - 1] = wNets[i];
    wFail[i - 1] = wFail[i];
  }
  wCount--;
  wifiSaveNets();
  return true;
}

// Cari jaringan dikenal: kembalikan indeks (WIFI_MAX_NETS = cadangan secrets.h), -1 jika tidak dikenal
static int wifiLookup(const String& ssid, String& pass) {
  for (uint8_t i = 0; i < wCount; i++) {
    if (wNets[i].ssid == ssid) {
      pass = wNets[i].pass;
      return i;
    }
  }
  if (strlen(WIFI_SSID) > 0 && ssid == WIFI_SSID) {
    pass = WIFI_PASS;
    return WIFI_MAX_NETS;
  }
  return -1;
}

// ---------- API untuk sketch utama ----------
static void wifiSetupBegin() {
  memset(wFail, 0, sizeof(wFail));
  wifiLoadNets();
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  Serial.printf("[wifi] %u jaringan tersimpan%s\n", wCount, strlen(WIFI_SSID) ? " (+1 cadangan secrets.h)" : "");
}

// Minta alat mencoba jaringan sekarang (dipakai setelah jaringan baru disimpan)
static void wifiRetryNow(const String& prefer = "") {
  wPrefer = prefer;
  memset(wFail, 0, sizeof(wFail));
  wTryNow = true;
  if (WiFi.status() == WL_CONNECTED) WiFi.disconnect();
}

// Panggil terus-menerus dari loop(). Tidak memblokir.
static void wifiTick() {
  uint32_t now = millis();

  if (WiFi.status() == WL_CONNECTED) {
    if (wTrying >= 0) {
      wFail[wTrying] = 0;
      wTrying = -1;
    }
    wState = W_IDLE;
    return;
  }

  switch (wState) {
    case W_IDLE:
      if (wTryNow || wT == 0 || now - wT > 15000UL) {
        wTryNow = false;
        wT = now;
        WiFi.scanNetworks(true);  // asinkron
        wState = W_SCAN;
      }
      break;

    case W_SCAN: {
      int n = WiFi.scanComplete();
      if (n == WIFI_SCAN_RUNNING) {
        if (now - wT > 15000UL) wState = W_IDLE;
        break;
      }
      if (n < 0) {
        wState = W_IDLE;
        wT = now;
        break;
      }
      int bestIdx = -1, bestRssi = -1000, bestScore = -3000;
      String bestSsid, bestPass;
      for (int i = 0; i < n; i++) {
        String s = WiFi.SSID(i), p;
        int idx = wifiLookup(s, p);
        if (idx < 0 || wFail[idx] >= 2) continue;  // lewati yang berulang kali gagal
        int score = WiFi.RSSI(i) + (wPrefer.length() && s == wPrefer ? 1000 : 0);
        if (score > bestScore) {
          bestIdx = idx;
          bestScore = score;
          bestRssi = WiFi.RSSI(i);
          bestSsid = s;
          bestPass = p;
        }
      }
      WiFi.scanDelete();
      if (bestIdx >= 0) {
        Serial.printf("[wifi] mencoba %s (%d dBm)\n", bestSsid.c_str(), bestRssi);
        WiFi.begin(bestSsid.c_str(), bestPass.c_str());
        wTrying = bestIdx;
        wState = W_TRY;
      } else if (wCount > 0) {  // SSID tersembunyi atau sinyal lemah: coba langsung bergiliran
        uint8_t k = wBlind++ % wCount;
        if (wFail[k] >= 2) memset(wFail, 0, sizeof(wFail));  // semua gagal: beri kesempatan baru
        Serial.printf("[wifi] mencoba langsung %s\n", wNets[k].ssid.c_str());
        WiFi.begin(wNets[k].ssid.c_str(), wNets[k].pass.c_str());
        wTrying = k;
        wState = W_TRY;
      } else {
        wState = W_IDLE;
      }
      wT = now;
      break;
    }

    case W_TRY:
      if (now - wT > 12000UL) {
        if (wTrying >= 0 && wFail[wTrying] < 255) wFail[wTrying]++;
        wTrying = -1;
        WiFi.disconnect();
        wState = W_IDLE;
        wT = now;
      }
      break;
  }
}
