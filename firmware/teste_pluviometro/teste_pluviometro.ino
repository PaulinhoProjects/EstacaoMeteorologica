#include <Arduino.h>

// Pinagem preliminar: fio verde do pluviometro no GPIO26. O contato fecha
// entre o fio vermelho (3V3) e o verde, entao o pino sobe para HIGH no pulso.
// Pull-down interno mantem o pino em LOW com o contato aberto.
constexpr uint8_t PINO_PLUVIOMETRO = 26;
constexpr uint32_t DEBOUNCE_US = 250000;  // 250 ms, ignora repiques do contato
constexpr float MM_POR_PULSO = 0.25f;     // anuncio do vendedor, nao validado

portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t pulsos = 0;
volatile uint32_t ultimoPulso_us = 0;
volatile uint32_t ultimoPulso_ms = 0;
volatile uint32_t repiquesIgnorados = 0;

void IRAM_ATTR isrPluviometro() {
  const uint32_t agora = micros();
  portENTER_CRITICAL_ISR(&mux);
  if ((agora - ultimoPulso_us) >= DEBOUNCE_US) {
    pulsos++;
    ultimoPulso_us = agora;
    ultimoPulso_ms = millis();
  } else {
    repiquesIgnorados++;
  }
  portEXIT_CRITICAL_ISR(&mux);
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("Teste pluviometro | GPIO26 | contato 0->1 | debounce 250 ms");
  pinMode(PINO_PLUVIOMETRO, INPUT_PULLDOWN);
  attachInterrupt(digitalPinToInterrupt(PINO_PLUVIOMETRO), isrPluviometro, RISING);
}

void loop() {
  static uint32_t ultimaSaida_ms = 0;
  static uint32_t pulsosAnteriores = 0;
  if (millis() - ultimaSaida_ms < 1000) return;
  ultimaSaida_ms = millis();

  uint32_t total, ignorados, instante;
  portENTER_CRITICAL(&mux);
  total = pulsos;
  ignorados = repiquesIgnorados;
  instante = ultimoPulso_ms;
  portEXIT_CRITICAL(&mux);

  const bool novo = total != pulsosAnteriores;
  pulsosAnteriores = total;
  Serial.printf("t=%lu ms | nivel=%d | pulsos=%lu | repiques ignorados=%lu | chuva=%.2f mm%s",
                static_cast<unsigned long>(millis()), digitalRead(PINO_PLUVIOMETRO),
                static_cast<unsigned long>(total), static_cast<unsigned long>(ignorados),
                total * MM_POR_PULSO, novo ? " | NOVO PULSO" : "");
  if (novo) Serial.printf(" em t=%lu ms", static_cast<unsigned long>(instante));
  Serial.println();
}
