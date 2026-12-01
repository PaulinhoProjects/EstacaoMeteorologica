#include <WiFi.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Preferences.h>

// Envio ao servidor: le os registros gravados no cartao (fonte da verdade) e os envia
// em lotes por HTTP POST (JSON) ao endereco configurado no painel. O cursor (arquivo +
// byte) so avanca depois que o servidor responde 2xx e fica salvo na memoria flash,
// entao quedas de energia, de Wi-Fi ou do servidor apenas atrasam o envio: nada se
// perde e o servidor recebe tudo o que ficou pendente. Se um lote for repetido (queda
// logo apos o servidor gravar), o servidor descarta pela chave (estacao, utc).
// Aceita http:// (rede local) e https:// (internet; certificado conferido pelo pacote
// de autoridades embutido, com a data do DS3231). Contrato completo em docs/api-envio.md.

constexpr uint8_t LINHAS_POR_LOTE = 30;
constexpr size_t BYTES_LEITURA = 6144;
constexpr uint32_t ESPERA_EM_DIA_MS = 15000;   // confere registros novos
constexpr uint32_t ESPERA_ERRO_MIN_MS = 30000;
constexpr uint32_t ESPERA_ERRO_MAX_MS = 600000;
constexpr uint8_t COLUNAS = 17;

Config cfg = {"", "", "", "", "", "", 0, false, 0, 0};
portMUX_TYPE muxConfig = portMUX_INITIALIZER_UNLOCKED;
InfoEnvio infoEnvio;
volatile bool pedidoReenvio = false;
volatile bool pedidoLimpezaSd = false;
char idEstacao[16] = "estacao";

Preferences prefEnvio;          // namespace "envio": arq (AAMMDD) e pos (byte)
char bufLote[BYTES_LEITURA + 1];

void definirEstadoEnvio(EstadoEnvio e) {
  portENTER_CRITICAL(&muxConfig);
  infoEnvio.estado = e;
  portEXIT_CRITICAL(&muxConfig);
}

// "V2AAMMDD.CSV" -> AAMMDD; 0 se o nome nao for de um arquivo diario.
uint32_t dataDoNome(const char *nome) {
  if (*nome == '/') nome++;
  if (strlen(nome) != 12 || nome[0] != 'V' || nome[1] != '2' || strcasecmp(nome + 8, ".CSV")) return 0;
  uint32_t v = 0;
  for (int i = 2; i < 8; i++) {
    if (!isdigit(static_cast<unsigned char>(nome[i]))) return 0;
    v = v * 10 + (nome[i] - '0');
  }
  return v;
}

// Menor arquivo diario com data maior que 'depois' (0 = nenhum). Chamar com sdMutex.
uint32_t proximoArquivo(uint32_t depois) {
  File raiz = SD.open("/");
  if (!raiz) return 0;
  uint32_t melhor = 0;
  for (File f = raiz.openNextFile(); f; f = raiz.openNextFile()) {
    const uint32_t d = f.isDirectory() ? 0 : dataDoNome(f.name());
    f.close();
    if (d > depois && (melhor == 0 || d < melhor)) melhor = d;
  }
  raiz.close();
  return melhor;
}

// Apaga os arquivos de registro (*.CSV) da raiz do cartao. Pastas e outros arquivos ficam.
// Junta os nomes antes de apagar (nao remove durante a varredura). -1 = sem cartao.
int apagarRegistrosSd() {
  constexpr uint8_t LOTE = 32;
  int total = 0;
  for (;;) {
    char nomes[LOTE][16];
    uint8_t n = 0;
    xSemaphoreTake(sdMutex, portMAX_DELAY);
    if (!sdPronto) {
      xSemaphoreGive(sdMutex);
      return total ? total : -1;
    }
    File raiz = SD.open("/");
    if (raiz) {
      for (File f = raiz.openNextFile(); f && n < LOTE; f = raiz.openNextFile()) {
        const char *nome = f.name();
        if (*nome == '/') nome++;
        const size_t t = strlen(nome);
        if (!f.isDirectory() && t > 4 && t < sizeof(nomes[0]) && strcasecmp(nome + t - 4, ".CSV") == 0) {
          strlcpy(nomes[n++], nome, sizeof(nomes[0]));
        }
        f.close();
      }
      raiz.close();
    }
    uint8_t apagados = 0;
    for (uint8_t i = 0; i < n; i++) {
      char caminho[20];
      snprintf(caminho, sizeof(caminho), "/%s", nomes[i]);
      if (SD.remove(caminho)) apagados++;
    }
    xSemaphoreGive(sdMutex);
    esp_task_wdt_reset();
    total += apagados;
    if (n < LOTE || apagados == 0) return total;
  }
}

void caminhoDeData(uint32_t aammdd, char *destino, size_t tam) {
  snprintf(destino, tam, "/V2%06lu.CSV", static_cast<unsigned long>(aammdd));
}

// Numero no formato gravado pela coleta (digitos, ponto, sinal). Evita JSON invalido
// se uma linha do cartao estiver corrompida.
bool numeroValido(const char *s) {
  if (!*s) return false;
  for (; *s; s++) {
    if (!isdigit(static_cast<unsigned char>(*s)) && *s != '.' && *s != '-') return false;
  }
  return true;
}

// Converte uma linha CSV em objeto JSON. Retorna false se a linha nao tiver o formato V2.
bool linhaParaJson(char *linha, String &json) {
  static const char *const NOMES[COLUNAS] = {
      "utc", "janela_s", "estado", "bmp_temp_c", "bmp_pressao_hpa", "dht_temp_c",
      "dht_umid_pct", "chuva_pulsos", "chuva_pulsos_desde_boot", "chuva_mm", "anem_pulsos",
      "anem_hz", "vento_kmh", "biruta_adc", "biruta_mv", "biruta_graus", "uptime_s"};
  char *campos[COLUNAS];
  uint8_t n = 0;
  char *p = linha;
  campos[n++] = p;
  for (; *p; p++) {
    if (*p == ',') {
      *p = '\0';
      if (n == COLUNAS) return false;
      campos[n++] = p + 1;
    }
  }
  if (n != COLUNAS || strlen(campos[0]) != 20 || campos[0][19] != 'Z') return false;
  json += "{\"utc\":\"";
  json += campos[0];
  json += '"';
  for (uint8_t i = 1; i < COLUNAS; i++) {
    json += ",\"";
    json += NOMES[i];
    json += "\":";
    if (i == 2) {  // estado em hexadecimal no CSV -> inteiro
      char *fim;
      const long v = strtol(campos[i], &fim, 16);
      if (!*campos[i] || *fim) return false;
      json += v;
    } else if (!*campos[i]) {
      json += "null";  // medicao que falhou
    } else if (numeroValido(campos[i])) {
      json += campos[i];
    } else {
      return false;
    }
  }
  json += '}';
  return true;
}

// Le o proximo lote a partir de (arq, pos). Retorna bytes consumidos (linhas completas)
// e preenche o JSON com ate LINHAS_POR_LOTE registros. -1 = arquivo nao existe,
// -2 = sem cartao, -3 = arquivo menor que o cursor (cartao trocado: recomecar o arquivo).
long lerLote(uint32_t arq, uint32_t pos, String &corpo, uint16_t &qtd) {
  char caminho[20];
  caminhoDeData(arq, caminho, sizeof(caminho));
  xSemaphoreTake(sdMutex, portMAX_DELAY);
  if (!sdPronto) {
    xSemaphoreGive(sdMutex);
    return -2;
  }
  File f = SD.open(caminho, FILE_READ);
  if (!f) {
    xSemaphoreGive(sdMutex);
    return -1;
  }
  if (f.size() < pos) {
    f.close();
    xSemaphoreGive(sdMutex);
    return -3;
  }
  size_t lidos = 0;
  if (f.size() > pos && f.seek(pos)) lidos = f.read(reinterpret_cast<uint8_t *>(bufLote), BYTES_LEITURA);
  f.close();
  xSemaphoreGive(sdMutex);

  bufLote[lidos] = '\0';
  size_t consumido = 0;
  qtd = 0;
  while (qtd < LINHAS_POR_LOTE) {
    char *inicio = bufLote + consumido;
    char *fim = strchr(inicio, '\n');
    if (!fim) break;  // linha incompleta (ainda sendo gravada): fica para o proximo lote
    *fim = '\0';
    consumido = fim - bufLote + 1;
    if (fim > inicio && fim[-1] == '\r') fim[-1] = '\0';
    if (strncmp(inicio, "utc,", 4) == 0 || !*inicio) continue;  // cabecalho ou vazia
    const size_t antes = corpo.length();
    if (qtd) corpo += ',';
    if (linhaParaJson(inicio, corpo)) {
      qtd++;
    } else {
      corpo.remove(antes);  // linha danificada: pula sem travar a fila
      Serial.printf("Envio: linha invalida ignorada em %s\n", caminho);
    }
  }
  return static_cast<long>(consumido);
}

int postar(const String &corpo) {
  char url[URL_MAX + 1], token[TOKEN_MAX + 1];
  portENTER_CRITICAL(&muxConfig);
  memcpy(url, cfg.url, sizeof(url));
  memcpy(token, cfg.token, sizeof(token));
  portEXIT_CRITICAL(&muxConfig);
  const bool seguro = strncmp(url, "https://", 8) == 0;
  WiFiClient cliente;
  NetworkClientSecure clienteSeguro;
  if (seguro) {
    clienteSeguro.useBuiltinCACertBundle();
    clienteSeguro.setHandshakeTimeout(15);
  }
  HTTPClient http;
  http.setConnectTimeout(8000);
  http.setTimeout(15000);
  http.setReuse(false);
  if (!http.begin(seguro ? static_cast<NetworkClient &>(clienteSeguro) : static_cast<NetworkClient &>(cliente), url)) return -100;
  http.addHeader("Content-Type", "application/json");
  if (token[0]) http.addHeader("Authorization", String("Bearer ") + token);
  const int codigo = http.POST(reinterpret_cast<uint8_t *>(const_cast<char *>(corpo.c_str())), corpo.length());
  http.end();
  return codigo;
}

void salvarCursor(uint32_t arq, uint32_t pos) {
  prefEnvio.putUInt("arq", arq);
  prefEnvio.putUInt("pos", pos);
  portENTER_CRITICAL(&muxConfig);
  infoEnvio.arquivo = arq;
  infoEnvio.posicao = pos;
  portEXIT_CRITICAL(&muxConfig);
}

// Espera em fatias de 5 s, dando sinal de vida ao vigia.
void esperarEnvio(uint32_t ms) {
  while (ms) {
    if (pedidoLimpezaSd) return;  // atende a limpeza sem esperar o fim de uma espera longa
    const uint32_t fatia = ms > 5000 ? 5000 : ms;
    vTaskDelay(pdMS_TO_TICKS(fatia));
    esp_task_wdt_reset();
    ms -= fatia;
  }
}

// AAMMDD do dia UTC atual (0 = relogio indisponivel).
uint32_t dataDeHoje() {
  const uint32_t e = epochAtual();
  if (e == 0) return 0;
  int ano, mes, dia;
  dataCivil(static_cast<int32_t>(e / 86400UL), ano, mes, dia);
  return (ano % 100) * 10000UL + mes * 100UL + dia;
}

void tarefaEnvio(void *) {
  esp_task_wdt_add(nullptr);
  uint32_t arq = prefEnvio.getUInt("arq", 0);
  uint32_t pos = prefEnvio.getUInt("pos", 0);
  uint32_t esperaErro = ESPERA_ERRO_MIN_MS;
  // Leituras da flash ficam FORA da secao critica (interrupcoes desligadas): na 30e
  // estavam dentro e travavam o nucleo 0 (Wi-Fi e envio).
  const uint32_t limpoEm = prefEnvio.getUInt("limpo", 0);
  const uint16_t removidos = prefEnvio.getUShort("removidos", 0);
  portENTER_CRITICAL(&muxConfig);
  infoEnvio.arquivo = arq;
  infoEnvio.posicao = pos;
  infoEnvio.limpoEm = limpoEm;
  infoEnvio.removidos = removidos;
  portEXIT_CRITICAL(&muxConfig);
  String corpo;
  corpo.reserve(LINHAS_POR_LOTE * 330 + 128);

  for (;;) {
    esp_task_wdt_reset();
    // Recomeco da coleta: apaga os registros do cartao e zera o cursor. O proximo
    // registro gravado cria um arquivo novo, que sera o primeiro enviado.
    if (pedidoLimpezaSd) {
      const int n = apagarRegistrosSd();
      if (n >= 0) {
        pedidoLimpezaSd = false;
        pedidoReenvio = false;
        arq = 0;
        pos = 0;
        salvarCursor(0, 0);
        const uint32_t agora = epochAtual();
        prefEnvio.putUInt("limpo", agora);
        prefEnvio.putUShort("removidos", static_cast<uint16_t>(n));
        portENTER_CRITICAL(&muxConfig);
        infoEnvio.limpoEm = agora;
        infoEnvio.removidos = static_cast<uint16_t>(n);
        portEXIT_CRITICAL(&muxConfig);
        Serial.printf("Cartao: %d arquivos de registro apagados a pedido do painel\n", n);
      }
    }
    if (pedidoReenvio) {
      pedidoReenvio = false;
      arq = 0;
      pos = 0;
      salvarCursor(0, 0);
    }
    bool temUrl;
    portENTER_CRITICAL(&muxConfig);
    temUrl = cfg.url[0] != '\0';
    portEXIT_CRITICAL(&muxConfig);
    if (!temUrl) {
      definirEstadoEnvio(EstadoEnvio::SemConfig);
      esperarEnvio(5000);
      continue;
    }
    if (!casaConectada()) {
      definirEstadoEnvio(EstadoEnvio::SemWifi);
      esperarEnvio(5000);
      continue;
    }

    if (arq == 0) {  // primeiro envio (ou reenvio): comeca pelo arquivo mais antigo
      xSemaphoreTake(sdMutex, portMAX_DELAY);
      arq = sdPronto ? proximoArquivo(0) : 0;
      xSemaphoreGive(sdMutex);
      pos = 0;
      if (arq == 0) {
        definirEstadoEnvio(EstadoEnvio::EmDia);
        esperarEnvio(ESPERA_EM_DIA_MS);
        continue;
      }
      salvarCursor(arq, pos);
    }

    corpo = "{\"estacao\":\"";
    corpo += idEstacao;
    corpo += "\",\"firmware\":\"" VERSAO_FIRMWARE "\"";
    // Parametros do local, para o servidor calcular a pressao ao nivel do mar.
    int16_t altitude, ajuste;
    portENTER_CRITICAL(&muxConfig);
    altitude = cfg.altitude;
    ajuste = cfg.ajustePressao;
    portEXIT_CRITICAL(&muxConfig);
    char local[80];
    snprintf(local, sizeof(local), ",\"altitude_m\":%d,\"pressao_ajuste_hpa\":%.1f,\"leituras\":[", altitude, ajuste / 10.0F);
    corpo += local;
    uint16_t qtd = 0;
    const long consumido = lerLote(arq, pos, corpo, qtd);
    if (consumido == -2) {
      definirEstadoEnvio(EstadoEnvio::SemCartao);
      esperarEnvio(ESPERA_EM_DIA_MS);
      continue;
    }
    if (consumido == -3) {
      pos = 0;
      salvarCursor(arq, pos);
      continue;
    }
    if (consumido <= 0) {
      // Nada novo neste arquivo (ou ele sumiu): passa ao proximo, se ja existir. Se o
      // arquivo e o de hoje, nao ha proximo: evita varrer o cartao a cada 15 s.
      const uint32_t hoje = dataDeHoje();
      if (consumido == 0 && hoje && arq >= hoje) {
        definirEstadoEnvio(EstadoEnvio::EmDia);
        esperarEnvio(ESPERA_EM_DIA_MS);
        continue;
      }
      xSemaphoreTake(sdMutex, portMAX_DELAY);
      const uint32_t prox = sdPronto ? proximoArquivo(arq) : 0;
      xSemaphoreGive(sdMutex);
      if (prox) {
        arq = prox;
        pos = 0;
        salvarCursor(arq, pos);
        continue;
      }
      definirEstadoEnvio(EstadoEnvio::EmDia);
      esperarEnvio(ESPERA_EM_DIA_MS);
      continue;
    }
    if (qtd == 0) {  // so cabecalho ou linhas danificadas: avanca sem enviar
      pos += consumido;
      salvarCursor(arq, pos);
      continue;
    }
    corpo += "]}";

    definirEstadoEnvio(EstadoEnvio::Enviando);
    const int codigo = postar(corpo);
    if (codigo >= 200 && codigo < 300) {
      pos += consumido;
      salvarCursor(arq, pos);
      esperaErro = ESPERA_ERRO_MIN_MS;
      const uint32_t agora = epochAtual();
      portENTER_CRITICAL(&muxConfig);
      infoEnvio.enviados += qtd;
      infoEnvio.ultimoOk = agora;
      infoEnvio.ultimoErro = 0;
      portEXIT_CRITICAL(&muxConfig);
      vTaskDelay(pdMS_TO_TICKS(200));  // pendencias antigas saem em sequencia
    } else {
      portENTER_CRITICAL(&muxConfig);
      infoEnvio.estado = EstadoEnvio::Erro;
      infoEnvio.ultimoErro = codigo;
      portEXIT_CRITICAL(&muxConfig);
      Serial.printf("Envio: falha %d; nova tentativa em %lu s\n", codigo,
                    static_cast<unsigned long>(esperaErro / 1000));
      esperarEnvio(esperaErro);
      esperaErro = min(esperaErro * 2, ESPERA_ERRO_MAX_MS);
    }
  }
}

void iniciarEnvio() {
  const uint64_t mac = ESP.getEfuseMac();
  snprintf(idEstacao, sizeof(idEstacao), "estacao-%02x%02x%02x", static_cast<uint8_t>(mac >> 24),
           static_cast<uint8_t>(mac >> 32), static_cast<uint8_t>(mac >> 40));
  prefEnvio.begin("envio", false);
  xTaskCreatePinnedToCore(tarefaEnvio, "envio", 12288, nullptr, 1, nullptr, 0);
}
