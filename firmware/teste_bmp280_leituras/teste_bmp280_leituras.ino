#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_BMP280.h>
#include <math.h>

constexpr uint8_t ENDERECO_SENSOR = 0x76;
Adafruit_BMP280 sensor;
bool sensorPronto = false;

// Confere a transferencia antes de solicitar os valores compensados.
bool dadosDisponiveis() {
  Wire.beginTransmission(ENDERECO_SENSOR);
  Wire.write(0xF7);  // Inicio dos seis bytes de pressao e temperatura.
  if (Wire.endTransmission(false) != 0) {
    return false;
  }
  if (Wire.requestFrom(ENDERECO_SENSOR, static_cast<uint8_t>(6)) != 6) {
    return false;
  }
  uint8_t dados[6];
  for (uint8_t indice = 0; indice < 6; ++indice) {
    dados[indice] = Wire.read();
  }
  // 0x80000 indica uma medicao desabilitada ou ainda indisponivel.
  const uint32_t pressaoBruta =
      (uint32_t(dados[0]) << 12) | (uint32_t(dados[1]) << 4) | (dados[2] >> 4);
  const uint32_t temperaturaBruta =
      (uint32_t(dados[3]) << 12) | (uint32_t(dados[4]) << 4) | (dados[5] >> 4);
  return pressaoBruta != 0x80000 && temperaturaBruta != 0x80000;
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("BMP280 | temperatura e pressao local | SDA 21 | SCL 22");
  if (!Wire.begin(21, 22, 100000)) {
    Serial.println("Falha ao iniciar I2C.");
    return;
  }
  Wire.setTimeOut(100);
  if (!sensor.begin(ENDERECO_SENSOR, 0x58)) {
    Serial.println("Falha ao iniciar BMP280. Confira a montagem com USB desligado.");
    return;
  }
  sensor.setSampling(Adafruit_BMP280::MODE_NORMAL,
                     Adafruit_BMP280::SAMPLING_X2,
                     Adafruit_BMP280::SAMPLING_X4,
                     Adafruit_BMP280::FILTER_OFF,
                     Adafruit_BMP280::STANDBY_MS_1000);
  delay(100);
  sensorPronto = true;
}

void loop() {
  if (!sensorPronto) {
    Serial.println("Teste interrompido: falha na inicializacao. Reinicie apos conferir.");
    delay(2000);
    return;
  }
  if (!dadosDisponiveis()) {
    Serial.println("Leitura invalida: falha I2C ou dados indisponiveis.");
    delay(2000);
    return;
  }
  const float temperatura = sensor.readTemperature();
  const float pressaoHpa = sensor.readPressure() / 100.0F;
  if (!isfinite(temperatura) || !isfinite(pressaoHpa) ||
      temperatura < -40.0F || temperatura > 85.0F ||
      pressaoHpa < 300.0F || pressaoHpa > 1100.0F) {
    Serial.println("Leitura invalida: valor fora da faixa do BMP280.");
  } else {
    Serial.printf("%lu ms | Temperatura: %.2f C | Pressao local: %.2f hPa\n",
                  millis(), temperatura, pressaoHpa);
  }
  delay(2000);
}
