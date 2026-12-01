#include <ESPmDNS.h>
#include <esp_sntp.h>

// Rede: a estacao mantem sempre a propria rede (ponto de acesso, 192.168.4.1) e, se
// houver Wi-Fi da casa configurado no painel, conecta tambem nele (modo AP+STA).
// Na rede de casa: endereco http://estacao.local (mDNS), hora pela internet (NTP)
// e envio dos registros ao servidor (envio.ino).

const char *NOME_HOST = "estacao";
const char *PAINEL_SSID = "Estacao-Meteo";
// Senha de fabrica da rede propria e dos ajustes. Troque pelo painel (Ajustes > Acesso)
// antes de instalar. Segurar o botao BOOT por 10 s volta a esta senha.
const char *SENHA_PADRAO = "estacao2026";
constexpr uint8_t PINO_BOOT = 0;

// Reconexao espacada: 30 s, 1 min, 2 min, 4 min, depois a cada 5 min. Cada tentativa
// faz o radio trocar de canal e pode atrapalhar quem esta na rede propria da estacao.
constexpr uint32_t RECONEXAO_MIN_MS = 30000;
constexpr uint32_t RECONEXAO_MAX_MS = 300000;
constexpr uint32_t TOLERANCIA_RTC_S = 2;  // diferenca NTP x DS3231 que dispara o acerto

uint32_t ultimaTentativa_ms = 0;
uint32_t intervaloReconexao_ms = RECONEXAO_MIN_MS;
bool tentarAgora = false;
volatile bool ntpNovo = false;
volatile uint32_t ultimoNtp = 0;

void aoSincronizarNtp(struct timeval *) { ntpNovo = true; }

// Copia SSID e senha sob o mutex (o painel pode estar alterando).
void lerCredenciais(char *ssid, char *senha) {
  portENTER_CRITICAL(&muxConfig);
  memcpy(ssid, cfg.ssid, sizeof(cfg.ssid));
  memcpy(senha, cfg.senha, sizeof(cfg.senha));
  portEXIT_CRITICAL(&muxConfig);
}

bool iniciarRede() {
  WiFi.persistent(false);         // credenciais ficam so nas Preferences da estacao
  WiFi.setHostname(NOME_HOST);    // nome mostrado na lista de aparelhos do roteador
  WiFi.mode(WIFI_AP_STA);
  WiFi.setAutoReconnect(false);   // a reconexao e feita aqui, com intervalo crescente
  WiFi.setSleep(false);           // painel e envio respondem sem atraso (alimentacao fixa)
  pinMode(PINO_BOOT, INPUT_PULLUP);
  char senhaAp[SENHA_MAX + 1];
  portENTER_CRITICAL(&muxConfig);
  memcpy(senhaAp, cfg.senhaAp, sizeof(senhaAp));
  portEXIT_CRITICAL(&muxConfig);
  if (!WiFi.softAP(PAINEL_SSID, senhaAp)) return false;
  if (MDNS.begin(NOME_HOST)) MDNS.addService("http", "tcp", 80);
  sntp_set_time_sync_notification_cb(aoSincronizarNtp);
  configTime(0, 0, "a.ntp.br", "pool.ntp.org", "time.google.com");  // UTC
  tentarAgora = true;
  return true;
}

// Chamado pelo painel quando o usuario salva ou esquece a rede da casa.
void reconectarCasa() {
  WiFi.disconnect(false);
  intervaloReconexao_ms = RECONEXAO_MIN_MS;
  tentarAgora = true;
}

bool casaConectada() { return WiFi.status() == WL_CONNECTED; }

// Recria a rede propria com a senha atual (depois de trocada pelo painel).
void aplicarSenhaAp() {
  char senhaAp[SENHA_MAX + 1];
  portENTER_CRITICAL(&muxConfig);
  memcpy(senhaAp, cfg.senhaAp, sizeof(senhaAp));
  portEXIT_CRITICAL(&muxConfig);
  WiFi.softAP(PAINEL_SSID, senhaAp);
}

// Botao BOOT segurado por 10 s: volta a senha de fabrica e reinicia.
void conferirBotaoBoot() {
  static uint32_t apertado_ms = 0;
  if (digitalRead(PINO_BOOT) != LOW) {
    apertado_ms = 0;
    return;
  }
  if (apertado_ms == 0) apertado_ms = millis() | 1;
  if (millis() - apertado_ms < 10000) return;
  Serial.println("Botao BOOT: senha da estacao voltou a de fabrica. Reiniciando.");
  voltarSenhaPadrao();
  delay(300);
  ESP.restart();
}

// Executado no loop(): reconexao e acerto do DS3231 pela hora da internet.
void processarRede() {
  conferirBotaoBoot();
  char ssid[SSID_MAX + 1], senha[SENHA_MAX + 1];
  lerCredenciais(ssid, senha);
  if (casaConectada()) {
    intervaloReconexao_ms = RECONEXAO_MIN_MS;
  } else if (ssid[0] && (tentarAgora || millis() - ultimaTentativa_ms >= intervaloReconexao_ms)) {
    if (!tentarAgora) intervaloReconexao_ms = min(intervaloReconexao_ms * 2, RECONEXAO_MAX_MS);
    tentarAgora = false;
    ultimaTentativa_ms = millis();
    WiFi.begin(ssid, senha);
  }

  if (ntpNovo) {
    ntpNovo = false;
    const time_t agora = time(nullptr);
    if (agora < 1767225600) return;  // antes de 2026: resposta invalida
    ultimoNtp = static_cast<uint32_t>(agora);
    AoVivo v;
    HoraRtc h;
    bool rtcOk;
    uint32_t lido;
    fotografarEstado(v, h, rtcOk, lido);
    const uint32_t rtc = h.epoch ? h.epoch + (millis() - lido) / 1000 : 0;
    const uint32_t dif = rtc > ultimoNtp ? rtc - ultimoNtp : ultimoNtp - rtc;
    if (!rtcOk || h.osf || dif >= TOLERANCIA_RTC_S) {
      portENTER_CRITICAL(&muxEstado);
      ajusteRtcPendente = ultimoNtp;
      portEXIT_CRITICAL(&muxEstado);
      Serial.printf("NTP: acertando o DS3231 (diferenca %lu s)\n", static_cast<unsigned long>(dif));
    }
  }
}
