#include <Arduino.h>
#include <DHT.h>

// Pinagem preliminar: DATA no GPIO4, 3V3 e GND. Pull-up externo de 10 kOhm
// entre DATA e 3V3, pois o sensor do kit nao traz pull-up.
constexpr uint8_t PINO_DHT = 4;
constexpr uint8_t TIPO_DHT = DHT22;
constexpr uint32_t INTERVALO_MS = 2500;  // DHT22: no minimo 2 s entre leituras

DHT dht(PINO_DHT, TIPO_DHT);
uint32_t leituras = 0;
uint32_t falhas = 0;

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("Teste DHT22 | DATA GPIO4 | leitura a cada 2,5 s");
  dht.begin();
}

void loop() {
  delay(INTERVALO_MS);
  const float umidade = dht.readHumidity();
  const float temperatura = dht.readTemperature();
  leituras++;
  if (isnan(umidade) || isnan(temperatura)) {
    falhas++;
    Serial.printf("FALHA na leitura | leituras=%lu falhas=%lu | t=%lu ms\n",
                  static_cast<unsigned long>(leituras),
                  static_cast<unsigned long>(falhas),
                  static_cast<unsigned long>(millis()));
    return;
  }
  Serial.printf("Temp=%.1f C | Umid=%.1f %% | leituras=%lu falhas=%lu | t=%lu ms\n",
                temperatura, umidade,
                static_cast<unsigned long>(leituras),
                static_cast<unsigned long>(falhas),
                static_cast<unsigned long>(millis()));
}
