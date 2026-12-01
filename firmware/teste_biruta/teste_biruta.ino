#include <Arduino.h>

// Pinagem preliminar (esquema do manual Ciclus, imagem enviada pelo usuario):
//   anemometro (sem polaridade): vermelho -> 3V3, preto -> GPIO25
//   biruta: verde -> 3V3, amarelo -> GPIO34 (ADC1), malha -> GND
// Tabela do manual: 0K NO, 10K O, 20K SO, 30K S, 40K SE, 50K L, 60K NE, 70K N.
// Este teste apenas mostra o ADC bruto e em mV. Nenhum mapa de direcao e aplicado.
constexpr uint8_t PINO_ANEMOMETRO = 25;
constexpr uint8_t PINO_BIRUTA = 34;
constexpr uint32_t DEBOUNCE_US = 3000;
constexpr uint8_t AMOSTRAS = 16;

portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t pulsos = 0;
volatile uint32_t ultimoPulso_us = 0;

void IRAM_ATTR isrAnemometro() {
  const uint32_t agora = micros();
  portENTER_CRITICAL_ISR(&mux);
  if ((agora - ultimoPulso_us) >= DEBOUNCE_US) {
    pulsos++;
    ultimoPulso_us = agora;
  }
  portEXIT_CRITICAL_ISR(&mux);
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("Teste biruta | amarelo GPIO34 (ADC 12 bits, 11 dB) | anemometro GPIO25");
  pinMode(PINO_ANEMOMETRO, INPUT_PULLDOWN);
  attachInterrupt(digitalPinToInterrupt(PINO_ANEMOMETRO), isrAnemometro, RISING);
  pinMode(PINO_BIRUTA, INPUT);
  analogReadResolution(12);
  analogSetPinAttenuation(PINO_BIRUTA, ADC_11db);
}

void loop() {
  static uint32_t ultimaSaida_ms = 0;
  static uint32_t pulsosAnteriores = 0;
  if (millis() - ultimaSaida_ms < 1000) return;
  ultimaSaida_ms = millis();

  uint32_t soma = 0, somaMv = 0;
  int minimo = 4095, maximo = 0;
  for (uint8_t i = 0; i < AMOSTRAS; i++) {
    const int bruto = analogRead(PINO_BIRUTA);
    soma += bruto;
    somaMv += analogReadMilliVolts(PINO_BIRUTA);
    if (bruto < minimo) minimo = bruto;
    if (bruto > maximo) maximo = bruto;
    delay(5);
  }
  uint32_t total;
  portENTER_CRITICAL(&mux);
  total = pulsos;
  portEXIT_CRITICAL(&mux);
  const uint32_t naJanela = total - pulsosAnteriores;
  pulsosAnteriores = total;

  Serial.printf("t=%lu ms | biruta ADC=%lu (min %d, max %d) | %lu mV | anemometro %lu pulsos/s, total=%lu\n",
                static_cast<unsigned long>(millis()),
                static_cast<unsigned long>(soma / AMOSTRAS), minimo, maximo,
                static_cast<unsigned long>(somaMv / AMOSTRAS),
                static_cast<unsigned long>(naJanela), static_cast<unsigned long>(total));
}
