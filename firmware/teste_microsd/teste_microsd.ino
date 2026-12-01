#include <Arduino.h>
#include <SPI.h>
#include <SD.h>
#include <esp_system.h>

constexpr int PINO_CS = 13;
constexpr int PINO_CLK = 18;
constexpr int PINO_MISO = 19;
constexpr int PINO_MOSI = 23;
constexpr char CONTEUDO[] =
    "Estacao meteorologica\n"
    "Teste MicroSD SPI\n"
    "Escrita e leitura de bancada\n";

char caminho[20];
const char *resultado = "Teste pendente.";

void testarCartao() {
  SPI.begin(PINO_CLK, PINO_MISO, PINO_MOSI, PINO_CS);
  if (!SD.begin(PINO_CS, SPI, 1000000, "/sd", 5, false)) {
    resultado = "FALHA: montagem do cartao. Confira cartao, formato e conexoes.";
    return;
  }
  if (SD.cardType() == CARD_NONE) {
    resultado = "FALHA: cartao ausente.";
    return;
  }
  Serial.printf("Cartao: %llu MiB | Volume: %llu MiB | Usado: %llu MiB\n",
                SD.cardSize() / (1024ULL * 1024),
                SD.totalBytes() / (1024ULL * 1024),
                SD.usedBytes() / (1024ULL * 1024));

  // Nome 8.3 novo a cada inicializacao. Se existir, interrompe a escrita.
  snprintf(caminho, sizeof(caminho), "/T%07lX.TXT",
           static_cast<unsigned long>(esp_random() & 0x0FFFFFFF));
  if (SD.exists(caminho)) {
    resultado = "FALHA: nome ja existente. Reinicie para gerar outro nome.";
    return;
  }
  File arquivo = SD.open(caminho, FILE_WRITE);
  if (!arquivo) {
    resultado = "FALHA: criacao do arquivo.";
    return;
  }
  const size_t tamanho = sizeof(CONTEUDO) - 1;
  const size_t gravados = arquivo.write(
      reinterpret_cast<const uint8_t *>(CONTEUDO), tamanho);
  arquivo.close();
  if (gravados != tamanho) {
    resultado = "FALHA: escrita incompleta.";
    return;
  }

  // Desmonta e monta para conferir tambem a persistencia no cartao.
  SD.end();
  if (!SD.begin(PINO_CS, SPI, 1000000, "/sd", 5, false)) {
    resultado = "FALHA: remontagem apos a escrita.";
    return;
  }
  arquivo = SD.open(caminho, FILE_READ);
  if (!arquivo) {
    resultado = "FALHA: reabertura do arquivo.";
    return;
  }
  uint8_t recebido[sizeof(CONTEUDO)] = {};
  const size_t tamanhoArquivo = arquivo.size();
  const size_t lidos = arquivo.read(recebido, sizeof(recebido));
  arquivo.close();
  if (tamanhoArquivo != tamanho || lidos != tamanho ||
      memcmp(recebido, CONTEUDO, tamanho) != 0) {
    resultado = "FALHA: conteudo lido diferente do gravado.";
    return;
  }
  Serial.printf("Arquivo: %s | %u bytes conferidos apos remontagem\n",
                caminho, static_cast<unsigned>(lidos));
  resultado = "SUCESSO: escrita, fechamento, remontagem e leitura conferidos.";
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("Teste MicroSD | CS13 CLK18 MISO19 MOSI23 | SPI 1 MHz");
  testarCartao();
  SD.end();
  SPI.end();
}

void loop() {
  Serial.printf("%s Arquivo: %s\n", resultado, caminho);
  delay(5000);
}
