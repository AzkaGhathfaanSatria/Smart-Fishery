/*
  Smart Fishery: pengendali pakan (Arduino Uno / Nano)

  Arduino ini hanya menggerakkan servo katup pakan. Jadwal dan koneksi ke web
  dipegang ESP32; ESP32 mengirim perintah lewat kabel serial (9600 baud, satu
  perintah per baris):

    ESP32 -> Arduino        Arduino -> ESP32
    PING                    PONG                (cek hidup, tiap 5 detik)
    FEED <detik>            OK FEED  lalu  DONE (buka katup, tutup sendiri)
                            BUSY                (katup masih terbuka)
    SAFE                    OK SAFE             (tutup katup sekarang)

  Perintah yang sama juga bisa diketik di Serial Monitor Arduino (115200, pilih "Newline"
  di kotak bawah), misalnya "FEED 3". Ini untuk menguji servo tanpa ESP32.

  Penutupan katup dihitung di Arduino sendiri. Kalau kabel serial lepas atau ESP32
  mati di tengah pakan, katup tetap menutup tepat waktu.

  Kabel (Arduino 5V):
    Arduino pin 10 (RX)  <-  ESP32 GPIO17 (TX2)
    Arduino pin 11 (TX)  ->  pembagi tegangan  ->  ESP32 GPIO16 (RX2)
    Arduino GND          --  ESP32 GND  (WAJIB disatukan)
    Servo: sinyal pin 9, merah 5V, coklat GND
  Pembagi tegangan di jalur pin 11 ke GPIO16: 10k dari pin 11 ke GPIO16, dan 20k (atau
  dua 10k seri) dari GPIO16 ke GND. Tanpa ini, 5V merusak pin ESP32.

  Library: SoftwareSerial dan Servo (bawaan Arduino IDE).
*/

#include <SoftwareSerial.h>
#include <Servo.h>

const uint8_t PIN_RX = 10;
const uint8_t PIN_TX = 11;
const uint8_t PIN_SERVO = 9;

const int SERVO_CLOSED_DEG = 0;  // katup tertutup
const int SERVO_OPEN_DEG = 90;   // katup terbuka
const uint8_t MAX_SECONDS = 10;  // batas keamanan, sama dengan batas di web

SoftwareSerial link(PIN_RX, PIN_TX);
Servo servo;

bool valveOpen = false;
unsigned long closeAt = 0;

// Satu pembaca baris untuk tiap sumber perintah (kabel ke ESP32, dan USB)
struct LineReader {
  char buf[24];
  uint8_t len;
};
LineReader linkRx = {{0}, 0};
LineReader usbRx = {{0}, 0};

void closeValve() {
  servo.write(SERVO_CLOSED_DEG);
  valveOpen = false;
}

// "out" adalah sumber perintah: jawaban dikirim kembali ke sumber yang sama
void handleCommand(const char* cmd, Stream& out) {
  if (&out != &Serial) {  // perintah dari ESP32: catat di Serial Monitor untuk debugging
    Serial.print("< ");
    Serial.println(cmd);
  }

  if (strcmp(cmd, "PING") == 0) {
    out.print("PONG\n");
  } else if (strncmp(cmd, "FEED ", 5) == 0) {
    int sec = atoi(cmd + 5);
    if (sec < 1) sec = 1;
    if (sec > MAX_SECONDS) sec = MAX_SECONDS;
    if (valveOpen) {
      out.print("BUSY\n");
      return;
    }
    servo.write(SERVO_OPEN_DEG);
    valveOpen = true;
    closeAt = millis() + (unsigned long)sec * 1000UL;
    out.print("OK FEED\n");
  } else if (strcmp(cmd, "SAFE") == 0) {
    closeValve();
    out.print("OK SAFE\n");
  }
}

void readLines(Stream& in, LineReader& r) {
  while (in.available()) {
    char c = (char)in.read();
    if (c == '\n') {
      r.buf[r.len] = '\0';
      if (r.len > 0) handleCommand(r.buf, in);
      r.len = 0;
    } else if (c != '\r' && r.len < sizeof(r.buf) - 1) {
      r.buf[r.len++] = c;
    }
  }
}

void setup() {
  Serial.begin(115200);  // untuk melihat perintah masuk dan mengetik perintah uji
  link.begin(9600);
  servo.attach(PIN_SERVO);
  closeValve();
  Serial.println("Pengendali pakan siap, katup tertutup");
}

void loop() {
  readLines(link, linkRx);
  readLines(Serial, usbRx);

  if (valveOpen && (long)(millis() - closeAt) >= 0) {
    closeValve();
    link.print("DONE\n");
    Serial.println("DONE");
  }
}
