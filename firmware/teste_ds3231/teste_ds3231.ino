#include <Arduino.h>
#include <Wire.h>
#include <time.h>
#include <stdlib.h>

constexpr uint8_t ENDERECO_RTC = 0x68;

bool lerRegistros(uint8_t registro, uint8_t *dados, uint8_t quantidade) {
  Wire.beginTransmission(ENDERECO_RTC);
  Wire.write(registro);
  if (Wire.endTransmission(false) != 0) {
    return false;
  }
  if (Wire.requestFrom(ENDERECO_RTC, quantidade) != quantidade) {
    return false;
  }
  for (uint8_t indice = 0; indice < quantidade; ++indice) {
    dados[indice] = Wire.read();
  }
  return true;
}

uint8_t decimal(uint8_t bcd) {
  return (bcd >> 4) * 10 + (bcd & 0x0F);
}

uint8_t bcd(uint8_t valor) {
  return ((valor / 10) << 4) | (valor % 10);
}

// Comando de bancada: AJUSTAR seguido de segundos Unix em UTC.
void receberAjuste() {
  if (!Serial.available()) {
    return;
  }
  String comando = Serial.readStringUntil('\n');
  comando.trim();
  if (!comando.startsWith("AJUSTAR ")) {
    Serial.println("Comando desconhecido.");
    return;
  }
  char *fim;
  const char *inicio = comando.c_str() + 8;
  const unsigned long segundos = strtoul(inicio, &fim, 10);
  if (fim == inicio || *fim != '\0' ||
      segundos < 1577836800UL || segundos >= 4102444800UL) {
    Serial.println("Horario UTC invalido. Use um instante entre 2020 e 2099.");
    return;
  }
  const time_t instante = segundos;
  struct tm horario;
  gmtime_r(&instante, &horario);
  Wire.beginTransmission(ENDERECO_RTC);
  Wire.write(0x00);
  Wire.write(bcd(horario.tm_sec));
  Wire.write(bcd(horario.tm_min));
  Wire.write(bcd(horario.tm_hour));
  Wire.write(bcd(horario.tm_wday + 1));
  Wire.write(bcd(horario.tm_mday));
  Wire.write(bcd(horario.tm_mon + 1));
  Wire.write(bcd(horario.tm_year - 100));
  if (Wire.endTransmission() != 0) {
    Serial.println("Falha ao ajustar o RTC.");
    return;
  }
  uint8_t status;
  if (!lerRegistros(0x0F, &status, 1)) {
    Serial.println("Hora enviada; falha ao ler OSF.");
    return;
  }
  Wire.beginTransmission(ENDERECO_RTC);
  Wire.write(0x0F);
  Wire.write(status & 0x7F);
  if (Wire.endTransmission() != 0) {
    Serial.println("Hora enviada; falha ao limpar OSF.");
    return;
  }
  Serial.println("Ajuste UTC enviado e OSF limpo. Confira as proximas leituras.");
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("DS3231 | horario UTC | SDA 21 | SCL 22");
  Serial.setTimeout(1000);
  if (!Wire.begin(21, 22, 100000)) {
    Serial.println("Falha ao iniciar I2C.");
    while (true) {
      delay(1000);
    }
  }
  Wire.setTimeOut(100);
  for (uint8_t endereco = 1; endereco < 127; ++endereco) {
    Wire.beginTransmission(endereco);
    if (Wire.endTransmission() == 0) {
      Serial.printf("Dispositivo I2C: 0x%02X\n", endereco);
    }
  }
}

void loop() {
  receberAjuste();
  uint8_t tempo[7];
  uint8_t status;
  if (!lerRegistros(0x00, tempo, sizeof(tempo)) ||
      !lerRegistros(0x0F, &status, 1)) {
    Serial.println("Falha de leitura do DS3231 em 0x68.");
    delay(2000);
    return;
  }

  uint8_t hora;
  if (tempo[2] & 0x40) {
    hora = decimal(tempo[2] & 0x1F) % 12;
    if (tempo[2] & 0x20) {
      hora += 12;
    }
  } else {
    hora = decimal(tempo[2] & 0x3F);
  }
  const uint16_t ano = 2000 + decimal(tempo[6]) +
                       ((tempo[5] & 0x80) ? 100 : 0);
  Serial.printf("%lu ms | RTC: %04u-%02u-%02u %02u:%02u:%02u | OSF: %u\n",
                millis(), ano, decimal(tempo[5] & 0x1F), decimal(tempo[4] & 0x3F),
                hora, decimal(tempo[1] & 0x7F), decimal(tempo[0] & 0x7F),
                (status >> 7) & 1);
  Serial.println("Referencia UTC. OSF=1 indica horario que requer validacao.");
  delay(2000);
}
