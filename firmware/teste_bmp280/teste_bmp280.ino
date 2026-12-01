#include <Arduino.h>
#include <Wire.h>

constexpr int PINO_SDA = 21;
constexpr int PINO_SCL = 22;
constexpr uint8_t REGISTRO_IDENTIFICACAO = 0xD0;

void verificarSensor(uint8_t endereco) {
  Wire.beginTransmission(endereco);
  const uint8_t resposta = Wire.endTransmission();
  if (resposta != 0) {
    Serial.printf("Endereco 0x%02X: erro I2C %u\n", endereco, resposta);
    return;
  }

  Wire.beginTransmission(endereco);
  Wire.write(REGISTRO_IDENTIFICACAO);
  if (Wire.endTransmission(false) != 0) {
    Serial.println("Falha ao selecionar o registro de identificacao.");
    return;
  }

  if (Wire.requestFrom(endereco, static_cast<uint8_t>(1)) != 1) {
    Serial.println("Falha ao ler a identificacao.");
    return;
  }

  const uint8_t identificacao = Wire.read();
  Serial.printf("Endereco 0x%02X | ID 0x%02X", endereco, identificacao);
  switch (identificacao) {
    case 0x58:
      Serial.println(" | BMP280");
      break;
    case 0x60:
      Serial.println(" | BME280");
      break;
    default:
      Serial.println(" | Identificacao inesperada");
      break;
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("Teste de identificacao BMP280/BME280 | SDA 21 | SCL 22");
  if (!Wire.begin(PINO_SDA, PINO_SCL, 100000)) {
    Serial.println("Falha ao iniciar o barramento I2C.");
    while (true) {
      delay(1000);
    }
  }
  Wire.setTimeOut(100);
}

void loop() {
  verificarSensor(0x76);
  verificarSensor(0x77);
  Serial.println();
  delay(2000);
}
