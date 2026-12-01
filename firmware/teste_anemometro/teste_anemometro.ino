#include <Arduino.h>

// Pinagem preliminar: fio vermelho do anemometro no GPIO25 e fio verde em 3V3.
// O contato magnetico fecha entre o 3V3 e o pino. Pull-down interno mantem
// LOW com o contato aberto. Sem formula de velocidade: apenas pulsos e Hz.
constexpr uint8_t PINO_ANEMOMETRO = 25;
constexpr uint32_t DEBOUNCE_US = 3000;  // 3 ms, valor do exemplo do fabricante
constexpr uint32_t JANELA_MS = 1000;

portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t pulsos = 0;
volatile uint32_t ultimoPulso_us = 0;
volatile uint32_t repiquesIgnorados = 0;

void IRAM_ATTR isrAnemometro() {
  const uint32_t agora = micros();
  portENTER_CRITICAL_ISR(&mux);
  if ((agora - ultimoPulso_us) >= DEBOUNCE_US) {
    pulsos++;
    ultimoPulso_us = agora;
  } else {
    repiquesIgnorados++;
  }
  portEXIT_CRITICAL_ISR(&mux);
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("Teste anemometro | GPIO25 | contato 0->1 | debounce 3 ms");
  pinMode(PINO_ANEMOMETRO, INPUT_PULLDOWN);
  attachInterrupt(digitalPinToInterrupt(PINO_ANEMOMETRO), isrAnemometro, RISING);
}

void loop() {
  static uint32_t ultimaSaida_ms = 0;
  static uint32_t pulsosAnteriores = 0;
  if (millis() - ultimaSaida_ms < JANELA_MS) return;
  const uint32_t decorrido_ms = millis() - ultimaSaida_ms;
  ultimaSaida_ms = millis();

  uint32_t total, ignorados;
  portENTER_CRITICAL(&mux);
  total = pulsos;
  ignorados = repiquesIgnorados;
  portEXIT_CRITICAL(&mux);

  const uint32_t naJanela = total - pulsosAnteriores;
  pulsosAnteriores = total;
  Serial.printf("t=%lu ms | nivel=%d | pulsos na janela=%lu | frequencia=%.1f Hz | total=%lu | repiques ignorados=%lu\n",
                static_cast<unsigned long>(millis()), digitalRead(PINO_ANEMOMETRO),
                static_cast<unsigned long>(naJanela),
                naJanela * 1000.0f / decorrido_ms,
                static_cast<unsigned long>(total), static_cast<unsigned long>(ignorados));
}
