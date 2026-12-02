/*
  Tes serial dua arah ESP32 <-> Arduino Uno (tanpa Wi-Fi, tanpa sensor)

  ESP32 mengirim "PING" tiap 2 detik ke Arduino, dan mencetak SEMUA yang diterima dari Arduino.
  Arduino harus berisi feeder_arduino.ino (membalas PING dengan PONG).

  Cara membaca:
    Arah 1: ESP32 TX (GPIO17) -> Arduino D10
            Berhasil jika Serial Monitor ARDUINO menampilkan "< PING"
    Arah 2: Arduino D11 -> pembagi tegangan -> ESP32 RX (GPIO16)
            Berhasil jika Serial Monitor ESP32 (sketch ini) menampilkan: terima: "PONG"

  Serial Monitor ESP32: 115200.
*/

#define RX_PIN 16
#define TX_PIN 17
#define BAUD 9600

uint32_t lastPing = 0;
uint32_t sent = 0, gotPong = 0, bytesIn = 0;
String line;

void setup() {
  Serial.begin(115200);
  Serial2.begin(BAUD, SERIAL_8N1, RX_PIN, TX_PIN);
  delay(300);
  Serial.println("\n=== Tes serial ESP32 <-> Arduino ===");
}

void loop() {
  if (millis() - lastPing >= 2000) {
    lastPing = millis();
    Serial2.print("PING\n");
    sent++;
    Serial.printf("[%lu] kirim PING | balasan PONG: %lu dari %lu | byte masuk total: %lu\n", (unsigned long)(millis() / 1000),
                  (unsigned long)gotPong, (unsigned long)sent, (unsigned long)bytesIn);
    if (sent >= 3 && bytesIn == 0) {
      Serial.println("   -> belum ada byte masuk sama sekali dari Arduino (arah 2 putus: D11 -> GPIO16)");
    }
  }

  while (Serial2.available()) {
    char c = (char)Serial2.read();
    bytesIn++;
    if (c == '\n') {
      line.trim();
      Serial.printf("   terima: \"%s\"\n", line.c_str());
      if (line == "PONG") gotPong++;
      line = "";
    } else if (c != '\r' && line.length() < 40) {
      line += c;
    }
  }
}
