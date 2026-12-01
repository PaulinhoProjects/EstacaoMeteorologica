#include <Arduino.h>

void setup() {
  Serial.begin(115200);
  Serial.println("Estacao meteorologica | teste serial");
}

void loop() {
  Serial.print("ESP32 ativo | tempo ligado (ms): ");
  Serial.println(millis());
  delay(1000);
}
