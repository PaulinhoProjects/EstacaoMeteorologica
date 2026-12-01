#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <Update.h>
#include <errno.h>
#include "pagina.h"

// Painel local: pagina servida pela estacao, acessivel pela rede propria dela
// (http://192.168.4.1/) e, quando ligada ao Wi-Fi da casa, por http://estacao.local/
// ou pelo IP que o roteador der. Funciona sem internet. Mostra so valores medidos;
// calculos derivados e previsoes ficam para o servidor.
//
// Consultas (GET) sao livres. Ajustes, atualizacao e reinicio (POST) exigem a senha da
// estacao no cabecalho X-Senha (a mesma da rede Estacao-Meteo).

constexpr size_t BYTES_POR_REGISTRO = 100;  // estimativa p/ dimensionar o trecho do historico
constexpr size_t LIMITE_HISTORICO_BYTES = 150000;

WebServer servidor(80);
Preferences preferencias;
bool preferenciasOk = false;
uint32_t reiniciarEm_ms = 0;    // reinicio agendado (depois de responder)
uint32_t trocarSenhaEm_ms = 0;  // recriar a rede propria com a senha nova
bool atualizacaoNegada = false;

// Texto imprimivel (UTF-8 permitido), sem aspas, barra invertida ou < >.
bool textoSimples(const String &s, size_t max, bool aceitaEspaco) {
  if (s.length() > max) return false;
  for (size_t i = 0; i < s.length(); i++) {
    const uint8_t c = s[i];
    if (c < 0x20 || c == '"' || c == '\\' || c == '<' || c == '>' || c == 0x7F) return false;
    if (!aceitaEspaco && c == ' ') return false;
  }
  return true;
}

// ---------- JSON ----------

void jsonNumero(char *buf, size_t tam, const char *chave, bool ok, float v, uint8_t casas) {
  const size_t n = strlen(buf);
  if (ok && isfinite(v)) snprintf(buf + n, tam - n, "\"%s\":%.*f,", chave, casas, v);
  else snprintf(buf + n, tam - n, "\"%s\":null,", chave);
}

void jsonInteiro(char *buf, size_t tam, const char *chave, long v) {
  const size_t n = strlen(buf);
  snprintf(buf + n, tam - n, "\"%s\":%ld,", chave, v);
}

void jsonBooleano(char *buf, size_t tam, const char *chave, bool v) {
  const size_t n = strlen(buf);
  snprintf(buf + n, tam - n, "\"%s\":%s,", chave, v ? "true" : "false");
}

// Texto com escape (nomes de rede Wi-Fi podem ter aspas e outros simbolos).
void jsonTexto(char *buf, size_t tam, const char *chave, const char *v) {
  size_t n = strlen(buf);
  n += snprintf(buf + n, tam - n, "\"%s\":\"", chave);
  for (; *v && n + 8 < tam; v++) {
    const uint8_t c = *v;
    if (c == '"' || c == '\\') { buf[n++] = '\\'; buf[n++] = c; }
    else if (c < 0x20) n += snprintf(buf + n, tam - n, "\\u%04x", c);
    else buf[n++] = c;
  }
  buf[n] = '\0';
  strlcat(buf, "\",", tam);
}

// ---------- Estado ----------

// Copia o estado escrito pela tarefa de coleta (leitura consistente).
void fotografarEstado(AoVivo &v, HoraRtc &h, bool &rtcOk, uint32_t &lido_ms) {
  portENTER_CRITICAL(&muxEstado);
  v = vivo;
  h = horaRtcAtual;
  rtcOk = rtcAtualOk;
  lido_ms = horaRtcLida_ms;
  portEXIT_CRITICAL(&muxEstado);
}

// Epoch atual estimado a partir da ultima leitura do RTC (0 = nunca lido).
uint32_t epochAtual() {
  AoVivo v;
  HoraRtc h;
  bool ok;
  uint32_t lido;
  fotografarEstado(v, h, ok, lido);
  return h.epoch ? h.epoch + (millis() - lido) / 1000 : 0;
}

const char *nomeEstadoEnvio(EstadoEnvio e) {
  switch (e) {
    case EstadoEnvio::SemConfig: return "sem_config";
    case EstadoEnvio::SemWifi: return "sem_wifi";
    case EstadoEnvio::SemCartao: return "sem_cartao";
    case EstadoEnvio::EmDia: return "em_dia";
    case EstadoEnvio::Enviando: return "enviando";
    default: return "erro";
  }
}

void responderDados() {
  AoVivo vivo;  // copia local; esconde a global de proposito
  HoraRtc hora;
  bool rtcOk;
  uint32_t lido_ms;
  fotografarEstado(vivo, hora, rtcOk, lido_ms);
  Config c;
  InfoEnvio env;
  portENTER_CRITICAL(&muxConfig);
  c = cfg;
  env = infoEnvio;
  portEXIT_CRITICAL(&muxConfig);

  char json[2400] = "{";
  const size_t tam = sizeof(json);
  const bool v = vivo.valido;
  jsonTexto(json, tam, "nome", c.nome);
  jsonInteiro(json, tam, "epoch", static_cast<long>(hora.epoch ? hora.epoch + (millis() - lido_ms) / 1000 : 0));
  jsonBooleano(json, tam, "rtc_ok", rtcOk);
  jsonBooleano(json, tam, "rtc_osf", hora.osf);
  jsonBooleano(json, tam, "sd_ok", sdPronto);
  jsonInteiro(json, tam, "registros", static_cast<long>(registros));
  jsonInteiro(json, tam, "falhas_sd", static_cast<long>(falhasSd));
  jsonInteiro(json, tam, "uptime_s", static_cast<long>(segundosLigada()));
  jsonBooleano(json, tam, "vivo", v);
  jsonBooleano(json, tam, "bmp_ok", v && vivo.bmpOk);
  jsonBooleano(json, tam, "dht_ok", v && vivo.dhtOk);
  jsonNumero(json, tam, "bmp_temp", v && vivo.bmpOk, vivo.bmpT, 1);
  jsonNumero(json, tam, "pressao", v && vivo.bmpOk, vivo.bmpP, 1);
  jsonNumero(json, tam, "pressao_est", v && isfinite(vivo.pEst), vivo.pEst, 1);
  jsonInteiro(json, tam, "altitude", c.altitude);
  jsonNumero(json, tam, "pressao_ajuste", true, c.ajustePressao / 10.0F, 1);
  jsonInteiro(json, tam, "bir_adc", v ? static_cast<long>(vivo.adc) : -1);
  jsonNumero(json, tam, "dht_temp", v && vivo.dhtOk, vivo.dhtT, 1);
  jsonNumero(json, tam, "umidade", v && vivo.dhtOk, vivo.dhtU, 1);
  jsonNumero(json, tam, "chuva_mm", v, vivo.chuvaTotal * MM_POR_PULSO, 2);
  jsonInteiro(json, tam, "chuva_pulsos", static_cast<long>(vivo.chuvaTotal));
  {
    // diagnostico do pluviometro: rejeitados e ultimos eventos [s desde que ligou, tipo, us fechado]
    EventoChuva ev[EVENTOS_CHUVA];
    uint32_t totalEv, rejeitados, durUlt, durMin;
    portENTER_CRITICAL(&mux);
    memcpy(ev, eventosChuva, sizeof(ev));
    totalEv = totalEventosChuva;
    rejeitados = chuvaRejeitados;
    durUlt = chuvaDurUltimo_us;
    durMin = chuvaDurMin_us;
    portEXIT_CRITICAL(&mux);
    jsonInteiro(json, tam, "chuva_rejeitados", static_cast<long>(rejeitados));
    jsonNumero(json, tam, "chuva_dur_ms", durUlt > 0, durUlt / 1000.0F, 1);
    jsonNumero(json, tam, "chuva_dur_min_ms", durMin > 0, durMin / 1000.0F, 1);
    jsonInteiro(json, tam, "chuva_fechado_min_ms", static_cast<long>(CHUVA_FECHADO_MIN_US / 1000));
    size_t n = strlen(json);
    n += snprintf(json + n, tam - n, "\"chuva_eventos\":[");
    const uint32_t qtd = totalEv < EVENTOS_CHUVA ? totalEv : EVENTOS_CHUVA;
    for (uint32_t i = 0; i < qtd && n < tam; i++) {
      const EventoChuva &e = ev[(totalEv - 1 - i) % EVENTOS_CHUVA];  // mais recente primeiro
      n += snprintf(json + n, tam - n, "%s[%lu,%u,%lu]", i ? "," : "", static_cast<unsigned long>(e.s), e.tipo,
                    static_cast<unsigned long>(e.dur_us));
    }
    if (n < tam) snprintf(json + n, tam - n, "],");
  }
  jsonNumero(json, tam, "vento_kmh", v, FATOR_VENTO * (vivo.ventoHz * 60.0F) / 1000.0F * 3.6F, 1);
  jsonInteiro(json, tam, "direcao", v ? direcaoCiclus(vivo.adc) : -1);
  jsonInteiro(json, tam, "dir_tabela", v ? direcaoTabela(vivo.adc) : -1);
  jsonInteiro(json, tam, "bir_correcao", c.birutaCorrecao);
  jsonBooleano(json, tam, "bir_invertida", c.birutaInvertida);
  // rede da casa
  const bool conectada = casaConectada();
  jsonTexto(json, tam, "wifi_ssid", c.ssid);
  jsonBooleano(json, tam, "wifi_ok", conectada);
  jsonTexto(json, tam, "wifi_ip", conectada ? WiFi.localIP().toString().c_str() : "");
  jsonInteiro(json, tam, "wifi_rssi", conectada ? WiFi.RSSI() : 0);
  jsonTexto(json, tam, "host", NOME_HOST);
  jsonInteiro(json, tam, "ntp", static_cast<long>(ultimoNtp));
  // envio ao servidor (o token nunca sai da estacao)
  jsonTexto(json, tam, "srv_url", c.url);
  jsonBooleano(json, tam, "srv_token", c.token[0] != '\0');
  jsonTexto(json, tam, "envio", nomeEstadoEnvio(env.estado));
  jsonInteiro(json, tam, "envio_erro", env.ultimoErro);
  jsonInteiro(json, tam, "envio_ok", static_cast<long>(env.ultimoOk));
  jsonInteiro(json, tam, "envio_qtd", static_cast<long>(env.enviados));
  jsonInteiro(json, tam, "envio_arq", static_cast<long>(env.arquivo));
  jsonInteiro(json, tam, "envio_pos", static_cast<long>(env.posicao));
  jsonInteiro(json, tam, "sd_limpo", static_cast<long>(env.limpoEm));
  jsonInteiro(json, tam, "sd_removidos", env.removidos);
  jsonBooleano(json, tam, "sd_limpando", pedidoLimpezaSd);
  jsonTexto(json, tam, "id", idEstacao);
  // manutencao
  jsonTexto(json, tam, "versao", VERSAO_FIRMWARE);
  jsonInteiro(json, tam, "memoria_livre", static_cast<long>(ESP.getFreeHeap()));
  jsonInteiro(json, tam, "reinicio", static_cast<long>(esp_reset_reason()));
  jsonBooleano(json, tam, "hora_ntp", !rtcOk && hora.ntp);
  jsonBooleano(json, tam, "senha_padrao", strcmp(c.senhaAp, SENHA_PADRAO) == 0);
  // diagnostico do barramento I2C e do BMP280
  char i2c[sizeof(i2cEncontrados)];
  uint8_t bmpEnd;
  uint32_t bmpTent;
  DiagBmp diag;
  portENTER_CRITICAL(&muxEstado);
  strcpy(i2c, i2cEncontrados);
  bmpEnd = bmpEndereco;
  bmpTent = bmpTentativas;
  diag = diagBmp;
  portEXIT_CRITICAL(&muxEstado);
  jsonTexto(json, tam, "i2c", i2c);
  jsonInteiro(json, tam, "bmp_end", bmpEnd);
  jsonInteiro(json, tam, "bmp_tent", static_cast<long>(bmpTent));
  jsonTexto(json, tam, "bmp_estado", nomeEstadoBmp(diag.estado));
  jsonInteiro(json, tam, "bmp_ctrl", diag.ctrl);
  jsonInteiro(json, tam, "bmp_status", diag.status);
  jsonInteiro(json, tam, "bmp_bruto_p", static_cast<long>(diag.brutoP));
  jsonInteiro(json, tam, "bmp_bruto_t", static_cast<long>(diag.brutoT));
  jsonInteiro(json, tam, "bmp_reconf", static_cast<long>(diag.reconfiguracoes));
  json[strlen(json) - 1] = '}';  // troca a ultima virgula
  servidor.sendHeader("Cache-Control", "no-store");
  servidor.send(200, "application/json", json);
}

// ---------- Historico e CSV ----------

// Envia o final de um arquivo (ultimos 'bytes'), comecando em uma linha completa.
void enviarCauda(const char *caminho, size_t bytes) {
  File arquivo = SD.open(caminho, FILE_READ);
  if (!arquivo) return;
  const size_t tamanho = arquivo.size();
  if (tamanho > bytes) {
    arquivo.seek(tamanho - bytes);
    arquivo.readStringUntil('\n');  // descarta a linha cortada
  }
  // Limite de 20 s: um aparelho com sinal ruim nao segura o cartao por muito tempo.
  const uint32_t inicio = millis();
  uint8_t pedaco[512];
  while (arquivo.available() && servidor.client().connected() && millis() - inicio < 20000) {
    const size_t n = arquivo.read(pedaco, sizeof(pedaco));
    if (n == 0) break;
    servidor.sendContent(reinterpret_cast<const char *>(pedaco), n);
    esp_task_wdt_reset();
  }
  arquivo.close();
}

size_t tamanhoArquivo(const char *caminho) {
  File arquivo = SD.open(caminho, FILE_READ);
  if (!arquivo) return 0;
  const size_t n = arquivo.size();
  arquivo.close();
  return n;
}

// Leituras do cartao seguram sdMutex durante a resposta inteira; a tarefa de coleta
// espera e registra em seguida, sem perder o minuto (ver tarefaColeta).
void responderHistorico() {
  const uint32_t epoch = epochAtual();
  if (epoch == 0) {
    servidor.send(503, "text/plain", "Relogio indisponivel.");
    return;
  }
  long horas = servidor.arg("h").toInt();
  if (horas < 1) horas = 1;
  if (horas > 24) horas = 24;
  size_t bytes = static_cast<size_t>(horas) * 60 * BYTES_POR_REGISTRO;
  if (bytes > LIMITE_HISTORICO_BYTES) bytes = LIMITE_HISTORICO_BYTES;

  char hoje[20], ontem[20];
  caminhoDeEpoch(epoch, hoje, sizeof(hoje));
  caminhoDeEpoch(epoch - 86400UL, ontem, sizeof(ontem));

  xSemaphoreTake(sdMutex, portMAX_DELAY);
  if (!sdPronto) {
    xSemaphoreGive(sdMutex);
    servidor.send(503, "text/plain", "Cartao indisponivel.");
    return;
  }
  const size_t tamHoje = tamanhoArquivo(hoje);
  servidor.sendHeader("Cache-Control", "no-store");
  servidor.setContentLength(CONTENT_LENGTH_UNKNOWN);
  servidor.send(200, "text/plain; charset=utf-8", "");
  if (tamHoje < bytes) enviarCauda(ontem, bytes - tamHoje);  // completa com o dia anterior
  enviarCauda(hoje, bytes);
  servidor.sendContent("");
  xSemaphoreGive(sdMutex);
}

void responderCsv() {
  const uint32_t epoch = epochAtual();
  if (epoch == 0) {
    servidor.send(503, "text/plain", "Relogio indisponivel.");
    return;
  }
  char caminho[20];
  caminhoDeEpoch(epoch, caminho, sizeof(caminho));
  xSemaphoreTake(sdMutex, portMAX_DELAY);
  File arquivo;
  if (sdPronto) arquivo = SD.open(caminho, FILE_READ);
  if (!arquivo) {
    xSemaphoreGive(sdMutex);
    servidor.send(404, "text/plain", "Cartao indisponivel ou ainda sem registros hoje.");
    return;
  }
  servidor.sendHeader("Content-Disposition", String("attachment; filename=") + (caminho + 1));
  servidor.streamFile(arquivo, "text/csv");
  arquivo.close();
  xSemaphoreGive(sdMutex);
}

// ---------- Ajustes ----------

void responderTexto(int codigo, const char *texto) {
  servidor.send(codigo, "text/plain; charset=utf-8", texto);
}

// Grava uma chave de texto; String vazia apaga a chave.
bool salvarTexto(const char *chave, const String &valor) {
  if (valor.length() == 0) {
    preferencias.remove(chave);
    return true;
  }
  return preferencias.putString(chave, valor) == valor.length();
}

// Confere a senha da estacao (cabecalho X-Senha). Responde 401 se nao conferir.
bool senhaConfere() {
  char senhaAp[SENHA_MAX + 1];
  portENTER_CRITICAL(&muxConfig);
  memcpy(senhaAp, cfg.senhaAp, sizeof(senhaAp));
  portEXIT_CRITICAL(&muxConfig);
  return servidor.header("X-Senha") == senhaAp;
}

bool autorizado() {
  if (senhaConfere()) return true;
  delay(800);  // atrasa tentativas repetidas
  responderTexto(401, "Senha da estação incorreta.");
  return false;
}

void voltarSenhaPadrao() {
  if (preferenciasOk) preferencias.remove("ap_senha");
  portENTER_CRITICAL(&muxConfig);
  strlcpy(cfg.senhaAp, SENHA_PADRAO, sizeof(cfg.senhaAp));
  portEXIT_CRITICAL(&muxConfig);
}

// POST /senha com "nova": troca a senha da rede propria e dos ajustes.
void salvarSenha() {
  if (!autorizado()) return;
  if (!preferenciasOk) return responderTexto(500, "Memória de ajustes indisponível.");
  const String nova = servidor.arg("nova");
  if (nova.length() < 8 || !textoSimples(nova, SENHA_MAX, false))
    return responderTexto(400, "Senha: 8 a 63 caracteres, sem espaços, aspas nem < >.");
  if (!salvarTexto("ap_senha", nova)) return responderTexto(500, "Não foi possível salvar a senha.");
  portENTER_CRITICAL(&muxConfig);
  strlcpy(cfg.senhaAp, nova.c_str(), sizeof(cfg.senhaAp));
  portEXIT_CRITICAL(&muxConfig);
  responderTexto(200, "ok");
  trocarSenhaEm_ms = millis() | 1;
}

// POST /biruta. "acao=norte": a biruta esta apontando para o norte agora (usa a ultima
// leitura, de ate 5 s). "acao=zerar": sem correcao. "acao=sentido" com "invertida=0/1".
void salvarBiruta() {
  if (!autorizado()) return;
  if (!preferenciasOk) return responderTexto(500, "Memória de ajustes indisponível.");
  const String acao = servidor.arg("acao");
  int16_t correcao;
  bool invertida;
  portENTER_CRITICAL(&muxConfig);
  correcao = cfg.birutaCorrecao;
  invertida = cfg.birutaInvertida;
  portEXIT_CRITICAL(&muxConfig);
  if (acao == "norte") {
    AoVivo v;
    HoraRtc h;
    bool ok;
    uint32_t lido;
    fotografarEstado(v, h, ok, lido);
    if (!v.valido) return responderTexto(503, "Leitura da biruta ainda indisponível.");
    int g = direcaoTabela(v.adc);
    if (invertida) g = (360 - g) % 360;
    correcao = (360 - g) % 360;
  } else if (acao == "zerar") {
    correcao = 0;
    invertida = false;
  } else if (acao == "sentido") {
    // Troca o sentido mantendo o norte ja calibrado: a leitura atual continua igual.
    const bool nova = servidor.arg("invertida") == "1";
    if (nova != invertida) {
      AoVivo v;
      HoraRtc h;
      bool ok;
      uint32_t lido;
      fotografarEstado(v, h, ok, lido);
      const int g = v.valido ? direcaoTabela(v.adc) : 0;
      const int atual = (((invertida ? (360 - g) % 360 : g) + correcao) % 360 + 360) % 360;
      const int base = nova ? (360 - g) % 360 : g;
      correcao = ((atual - base) % 360 + 360) % 360;
      invertida = nova;
    }
  } else {
    return responderTexto(400, "Ação inválida.");
  }
  if (preferencias.putShort("bir_corr", correcao) == 0 || preferencias.putBool("bir_inv", invertida) == 0)
    return responderTexto(500, "Não foi possível salvar a biruta.");
  portENTER_CRITICAL(&muxConfig);
  cfg.birutaCorrecao = correcao;
  cfg.birutaInvertida = invertida;
  portEXIT_CRITICAL(&muxConfig);
  responderTexto(200, "ok");
}

// POST /entrar: so confere a senha (a pagina usa para abrir a area de configuracao).
void entrar() {
  if (!autorizado()) return;
  responderTexto(200, "ok");
}

// POST /pressao com "altitude" (m, -100 a 5000) e "ajuste" (hPa, -20 a 20, passo 0,1).
// O valor gravado no cartao continua sendo o lido pelo BMP280, sem ajuste.
void salvarPressao() {
  if (!autorizado()) return;
  if (!preferenciasOk) return responderTexto(500, "Memória de ajustes indisponível.");
  char *fim = nullptr;
  const String a = servidor.arg("altitude");
  const long altitude = strtol(a.c_str(), &fim, 10);
  if (!a.length() || *fim || altitude < -100 || altitude > 5000)
    return responderTexto(400, "Altitude: número inteiro de -100 a 5000 m.");
  String t = servidor.arg("ajuste");
  t.replace(',', '.');
  const float ajusteHpa = t.length() ? strtof(t.c_str(), &fim) : 0;
  if ((t.length() && *fim) || !isfinite(ajusteHpa) || ajusteHpa < -20 || ajusteHpa > 20)
    return responderTexto(400, "Ajuste: de -20 a 20 hPa.");
  const int16_t ajuste = static_cast<int16_t>(lroundf(ajusteHpa * 10));
  if (preferencias.putShort("altitude", altitude) == 0 || preferencias.putShort("p_ajuste", ajuste) == 0)
    return responderTexto(500, "Não foi possível salvar a pressão.");
  portENTER_CRITICAL(&muxConfig);
  cfg.altitude = altitude;
  cfg.ajustePressao = ajuste;
  portEXIT_CRITICAL(&muxConfig);
  responderTexto(200, "ok");
}

// POST /limpar_cartao com "confirmar=APAGAR": apaga os registros do cartao (feito pela
// tarefa de envio, que tambem zera o cursor). Calibracoes e ajustes ficam na flash.
void pedirLimpezaSd() {
  if (!autorizado()) return;
  if (servidor.arg("confirmar") != "APAGAR") {
    responderTexto(400, "Confirmação ausente.");
    return;
  }
  pedidoLimpezaSd = true;
  responderTexto(200, "ok");
}

// POST /reiniciar
void pedirReinicio() {
  if (!autorizado()) return;
  responderTexto(200, "ok");
  reiniciarEm_ms = millis() | 1;
}

// POST /atualizar (multipart, campo "arquivo"): grava o .bin no espaco livre da flash.
// A coleta continua durante a gravacao. Ver verifyRollbackLater() no arquivo principal.
void receberAtualizacao() {
  HTTPUpload &up = servidor.upload();
  esp_task_wdt_reset();
  if (up.status == UPLOAD_FILE_START) {
    atualizacaoNegada = !senhaConfere();
    if (atualizacaoNegada) return;
    Serial.printf("Atualizacao: recebendo %s\n", up.filename.c_str());
    if (!Update.begin(UPDATE_SIZE_UNKNOWN, U_FLASH)) Update.printError(Serial);
  } else if (atualizacaoNegada) {
    return;
  } else if (up.status == UPLOAD_FILE_WRITE) {
    if (Update.isRunning() && Update.write(up.buf, up.currentSize) != up.currentSize) Update.printError(Serial);
  } else if (up.status == UPLOAD_FILE_END) {
    if (Update.isRunning() && !Update.end(true)) Update.printError(Serial);
  } else if (up.status == UPLOAD_FILE_ABORTED) {
    Update.abort();
  }
}

void fimAtualizacao() {
  if (atualizacaoNegada || !senhaConfere()) {
    atualizacaoNegada = false;
    delay(800);
    return responderTexto(401, "Senha da estação incorreta.");
  }
  if (Update.hasError() || !Update.isFinished()) {
    String erro = "Falha na atualização: ";
    erro += Update.errorString();
    Update.abort();
    return responderTexto(500, erro.c_str());
  }
  Serial.println("Atualizacao: gravada; reiniciando.");
  responderTexto(200, "ok");
  reiniciarEm_ms = millis() | 1;
}

// POST /config com "nome".
void salvarConfig() {
  if (!autorizado()) return;
  const String nome = servidor.arg("nome");
  if (!preferenciasOk) return responderTexto(500, "Memória de ajustes indisponível.");
  if (nome.length() == 0 || !textoSimples(nome, NOME_MAX, true))
    return responderTexto(400, "Nome: até 40 caracteres, sem aspas nem < >.");
  if (!salvarTexto("nome", nome)) return responderTexto(500, "Não foi possível salvar o nome.");
  portENTER_CRITICAL(&muxConfig);
  strlcpy(cfg.nome, nome.c_str(), sizeof(cfg.nome));
  portEXIT_CRITICAL(&muxConfig);
  responderTexto(200, "ok");
}

// POST /wifi com "ssid" e "senha". Senha vazia mantem a atual se a rede for a mesma.
// "esquecer=1" apaga a rede da casa.
void salvarWifi() {
  if (!autorizado()) return;
  if (!preferenciasOk) return responderTexto(500, "Memória de ajustes indisponível.");
  String ssid = servidor.arg("ssid");
  String senha = servidor.arg("senha");
  if (servidor.arg("esquecer") == "1") {
    ssid = "";
    senha = "";
  } else {
    if (ssid.length() == 0 || ssid.length() > SSID_MAX) return responderTexto(400, "Informe o nome da rede (até 32 caracteres).");
    if (senha.length() == 0 && ssid == cfg.ssid) senha = cfg.senha;
    if (senha.length() > SENHA_MAX || (senha.length() > 0 && senha.length() < 8))
      return responderTexto(400, "Senha: 8 a 63 caracteres (ou vazia, se a rede for aberta).");
  }
  if (!salvarTexto("wifi_ssid", ssid) || !salvarTexto("wifi_senha", senha))
    return responderTexto(500, "Não foi possível salvar a rede.");
  portENTER_CRITICAL(&muxConfig);
  strlcpy(cfg.ssid, ssid.c_str(), sizeof(cfg.ssid));
  strlcpy(cfg.senha, senha.c_str(), sizeof(cfg.senha));
  portEXIT_CRITICAL(&muxConfig);
  responderTexto(200, "ok");
  reconectarCasa();
}

// GET /redes: redes Wi-Fi ao alcance (leva alguns segundos).
void listarRedes() {
  const int n = WiFi.scanNetworks();
  if (n < 0) return responderTexto(503, "Busca indisponível agora; tente de novo.");
  String json = "[";
  for (int i = 0; i < n && i < 20; i++) {
    char item[120] = "{";
    jsonTexto(item, sizeof(item), "ssid", WiFi.SSID(i).c_str());
    jsonInteiro(item, sizeof(item), "rssi", WiFi.RSSI(i));
    jsonBooleano(item, sizeof(item), "aberta", WiFi.encryptionType(i) == WIFI_AUTH_OPEN);
    item[strlen(item) - 1] = '}';
    if (i) json += ',';
    json += item;
  }
  json += ']';
  WiFi.scanDelete();
  servidor.sendHeader("Cache-Control", "no-store");
  servidor.send(200, "application/json", json);
}

// POST /servidor com "url" e "token". Token vazio mantem o atual; "limpar_token=1"
// apaga. "reenviar=1" volta o envio ao primeiro registro do cartao.
void salvarServidor() {
  if (!autorizado()) return;
  if (!preferenciasOk) return responderTexto(500, "Memória de ajustes indisponível.");
  const String url = servidor.arg("url");
  String token = servidor.arg("token");
  if (url.length() && (!(url.startsWith("http://") || url.startsWith("https://")) || url.length() < 10 ||
                       !textoSimples(url, URL_MAX, false)))
    return responderTexto(400, "Endereço: comece com http:// ou https://, até 160 caracteres, sem espaços.");
  if (!textoSimples(token, TOKEN_MAX, false)) return responderTexto(400, "Token: até 96 caracteres, sem espaços nem aspas.");
  if (token.length() == 0 && servidor.arg("limpar_token") != "1") token = cfg.token;
  if (!salvarTexto("srv_url", url) || !salvarTexto("srv_token", token))
    return responderTexto(500, "Não foi possível salvar o servidor.");
  portENTER_CRITICAL(&muxConfig);
  strlcpy(cfg.url, url.c_str(), sizeof(cfg.url));
  strlcpy(cfg.token, token.c_str(), sizeof(cfg.token));
  portEXIT_CRITICAL(&muxConfig);
  if (servidor.arg("reenviar") == "1") pedidoReenvio = true;
  responderTexto(200, "ok");
}

// POST /hora com "epoch" (segundos Unix UTC, vindos do relogio do celular). So agenda:
// a tarefa de coleta grava no DS3231 em ate 250 ms.
void ajustarHora() {
  if (!autorizado()) return;
  const String texto = servidor.arg("epoch");
  char *fim = nullptr;
  errno = 0;
  const unsigned long long valor = strtoull(texto.c_str(), &fim, 10);
  // 2026-01-01 a 2099-12-31: abaixo disso o celular esta com a data errada.
  if (!texto.length() || *fim || errno == ERANGE || valor < 1767225600ULL || valor >= 4102444800ULL)
    return responderTexto(400, "Horário inválido. Confira a data do celular.");
  portENTER_CRITICAL(&muxEstado);
  ajusteRtcPendente = static_cast<uint32_t>(valor);
  portEXIT_CRITICAL(&muxEstado);
  responderTexto(200, "ok");
}

void carregarTexto(const char *chave, char *destino, size_t tam) {
  const String s = preferencias.getString(chave, "");
  if (s.length() < tam) strlcpy(destino, s.c_str(), tam);
}

void iniciarPainel() {
  strlcpy(cfg.nome, "Estação Meteorológica", sizeof(cfg.nome));
  strlcpy(cfg.senhaAp, SENHA_PADRAO, sizeof(cfg.senhaAp));
  preferenciasOk = preferencias.begin("estacao", false);
  if (preferenciasOk) {
    const String senhaAp = preferencias.getString("ap_senha", "");
    if (senhaAp.length() >= 8 && textoSimples(senhaAp, SENHA_MAX, false))
      strlcpy(cfg.senhaAp, senhaAp.c_str(), sizeof(cfg.senhaAp));
    const int16_t correcao = preferencias.getShort("bir_corr", 0);
    if (correcao >= 0 && correcao < 360 && correcao % 45 == 0) cfg.birutaCorrecao = correcao;
    cfg.birutaInvertida = preferencias.getBool("bir_inv", false);
    const int16_t altitude = preferencias.getShort("altitude", 0);
    if (altitude >= -100 && altitude <= 5000) cfg.altitude = altitude;
    const int16_t ajuste = preferencias.getShort("p_ajuste", 0);
    if (ajuste >= -200 && ajuste <= 200) cfg.ajustePressao = ajuste;
    const String nome = preferencias.getString("nome", "");
    if (nome.length() && textoSimples(nome, NOME_MAX, true)) strlcpy(cfg.nome, nome.c_str(), sizeof(cfg.nome));
    carregarTexto("wifi_ssid", cfg.ssid, sizeof(cfg.ssid));
    carregarTexto("wifi_senha", cfg.senha, sizeof(cfg.senha));
    carregarTexto("srv_url", cfg.url, sizeof(cfg.url));
    carregarTexto("srv_token", cfg.token, sizeof(cfg.token));
  }
  if (!iniciarRede()) {
    Serial.println("Painel: falha ao criar a rede Wi-Fi.");
    return;
  }
  servidor.on("/", HTTP_GET, []() { servidor.send_P(200, "text/html; charset=utf-8", PAGINA_HTML); });
  servidor.on("/dados", HTTP_GET, responderDados);
  servidor.on("/historico", HTTP_GET, responderHistorico);
  servidor.on("/csv", HTTP_GET, responderCsv);
  servidor.on("/redes", HTTP_GET, listarRedes);
  servidor.on("/config", HTTP_POST, salvarConfig);
  servidor.on("/wifi", HTTP_POST, salvarWifi);
  servidor.on("/servidor", HTTP_POST, salvarServidor);
  servidor.on("/hora", HTTP_POST, ajustarHora);
  servidor.on("/senha", HTTP_POST, salvarSenha);
  servidor.on("/biruta", HTTP_POST, salvarBiruta);
  servidor.on("/pressao", HTTP_POST, salvarPressao);
  servidor.on("/entrar", HTTP_POST, entrar);
  servidor.on("/reiniciar", HTTP_POST, pedirReinicio);
  servidor.on("/limpar_cartao", HTTP_POST, pedirLimpezaSd);
  servidor.on("/atualizar", HTTP_POST, fimAtualizacao, receberAtualizacao);
  const char *cabecalhos[] = {"X-Senha"};
  servidor.collectHeaders(cabecalhos, 1);
  servidor.onNotFound([]() { servidor.send(404, "text/plain", "Nao encontrado"); });
  servidor.begin();
  Serial.printf("Painel: rede \"%s\" | http://%s/ | casa: %s | http://%s.local/\n", PAINEL_SSID,
                WiFi.softAPIP().toString().c_str(), cfg.ssid[0] ? cfg.ssid : "(nao configurada)", NOME_HOST);
}

void atenderPainel() {
  servidor.handleClient();
  if (trocarSenhaEm_ms && millis() - trocarSenhaEm_ms > 1500) {
    trocarSenhaEm_ms = 0;
    aplicarSenhaAp();
  }
  if (reiniciarEm_ms && millis() - reiniciarEm_ms > 1500) {
    Serial.println("Reiniciando a pedido do painel.");
    delay(100);
    ESP.restart();
  }
}
