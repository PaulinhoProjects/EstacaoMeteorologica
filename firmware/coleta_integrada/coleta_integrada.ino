#include <Arduino.h>
#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <Adafruit_BMP280.h>
#include <DHT.h>
#include <math.h>
#include <esp_task_wdt.h>
#include <esp_timer.h>
#include <esp_ota_ops.h>
#include <soc/gpio_reg.h>
#include "compartilhado.h"

// Coleta integrada V1 (etapa de bancada): um registro por minuto, com data e hora
// do DS3231 em UTC, gravado em CSV diario no MicroSD e repetido na serial.
//
// Pinagem confirmada pelo usuario (ver PROGRESSO.md):
//   I2C: SDA 21, SCL 22 (BMP280 0x76, DS3231 0x68)
//   MicroSD: CS 13, CLK 18, MISO 19, MOSI 23
//   DHT22: GPIO4 | pluviometro: GPIO26 | anemometro: GPIO25 | biruta: GPIO34 (ADC1)
//
// Grandezas deste arquivo:
//   medidas:    temperatura e pressao (BMP280), temperatura e umidade (DHT22),
//               pulsos de chuva, pulsos do anemometro, ADC bruto da biruta
//   convertidas pelos fatores dos sensores (ver MM_POR_PULSO, FATOR_VENTO e
//               direcaoCiclus): chuva_mm, anem_hz, vento_kmh, biruta_graus.
// Os dados brutos (pulsos, ADC) continuam no CSV para recalcular se um fator mudar.
//
// Modulos: painel.ino (pagina, ajustes e atualizacao pela pagina), rede.ino (Wi-Fi
// local, NTP, estacao.local), envio.ino (envio dos registros do cartao ao servidor).
//
// Operacao autonoma em campo:
//   - vigia (task watchdog) reinicia a placa se a coleta, o painel ou o envio travarem;
//   - sem DS3231, a hora da internet (NTP) assume os registros (estado 10);
//   - firmware novo enviado pela pagina so e confirmado depois de 2 min funcionando;
//     se travar antes disso, a placa volta sozinha para a versao anterior.

constexpr uint8_t PINO_SDA = 21;
constexpr uint8_t PINO_SCL = 22;
constexpr uint8_t ENDERECO_BMP = 0x76;
constexpr uint8_t ENDERECO_RTC = 0x68;
constexpr int PINO_SD_CS = 13;
constexpr int PINO_SD_CLK = 18;
constexpr int PINO_SD_MISO = 19;
constexpr int PINO_SD_MOSI = 23;
constexpr uint8_t PINO_DHT = 4;
constexpr uint8_t PINO_PLUVIOMETRO = 26;
constexpr uint8_t PINO_ANEMOMETRO = 25;
constexpr uint8_t PINO_BIRUTA = 34;

constexpr uint32_t DEBOUNCE_PLUVIOMETRO_US = 250000;
// Confirmacao do pulso do pluviometro (01/12/2026): so conta quando o contato fica
// fechado pelo menos CHUVA_FECHADO_MIN_US e depois abre. Picos eletricos (microssegundos)
// sao descartados e contados como rejeitados. Repiques do contato dentro de
// CHUVA_REPIQUE_US fazem parte do mesmo fechamento. Valor inicial, a validar na bancada
// com a duracao registrada dos pulsos validos (chuva_dur_ms no painel).
constexpr uint32_t CHUVA_FECHADO_MIN_US = 2000;
constexpr uint32_t CHUVA_REPIQUE_US = 20000;
constexpr uint32_t DEBOUNCE_ANEMOMETRO_US = 3000;
constexpr uint32_t INTERVALO_REGISTRO_S = 60;
constexpr uint32_t REPETIR_SD_MS = 30000;
constexpr uint8_t AMOSTRAS_BIRUTA = 16;

// Bits da coluna "estado" (hexadecimal). 0 = registro sem alertas.
constexpr uint8_t EST_RTC_FALHA = 0x01;      // sem horario do DS3231; horario do registro nao confiavel
constexpr uint8_t EST_RTC_OSF = 0x02;        // oscilador parou; horario requer validacao
constexpr uint8_t EST_BMP_FALHA = 0x04;
constexpr uint8_t EST_DHT_FALHA = 0x08;
constexpr uint8_t EST_HORA_NTP = 0x10;       // DS3231 indisponivel: horario da internet (NTP)
constexpr uint8_t EST_JANELA_PARCIAL = 0x20; // primeiro registro apos ligar: janela menor que o intervalo
constexpr uint8_t EST_PRESSAO_ESTIMADA = 0x40; // BMP280 sem temperatura: bmp_pressao_hpa ESTIMADA com a do DHT22

// Definida antes das funcoes para que os prototipos automaticos da IDE a enxerguem.
struct HoraRtc {
  uint32_t epoch;
  uint16_t ano;
  uint8_t mes, dia, hora, minuto, segundo;
  bool osf;
  bool ntp;  // horario veio do relogio do sistema (NTP), nao do DS3231
};

// Leituras "ao vivo" (a cada ~5 s) mostradas no painel Wi-Fi. Os registros gravados
// continuam sendo os de 1 minuto; estes valores nao vao para o cartao.
struct AoVivo {
  bool bmpOk = false, dhtOk = false;
  float bmpT = NAN, bmpP = NAN, dhtT = NAN, dhtU = NAN;
  float pEst = NAN;         // pressao estimada (hPa) quando o BMP280 nao mede temperatura
  uint32_t adc = 0;
  float ventoHz = 0;        // media dos ultimos ~5 s (calculado)
  uint32_t chuvaTotal = 0;  // pulsos desde o boot
  uint32_t ventoTotal = 0;
  bool valido = false;
};
AoVivo vivo;
HoraRtc horaRtcAtual;       // ultima leitura valida do DS3231
bool rtcAtualOk = false;
uint32_t horaRtcLida_ms = 0;

// A coleta roda em tarefa propria (tarefaColeta); o painel roda no loop(). O estado
// acima e lido pelo painel sob muxEstado. O cartao e usado pelos dois lados, entao
// todo acesso ao SD passa por sdMutex.
portMUX_TYPE muxEstado = portMUX_INITIALIZER_UNLOCKED;
SemaphoreHandle_t sdMutex = nullptr;
// Epoch UTC pedido pelo painel (0 = nenhum). Protegido por muxEstado; quem grava no
// DS3231 e a tarefa de coleta, unica dona do barramento I2C do RTC.
uint32_t ajusteRtcPendente = 0;

const char CABECALHO[] =
    "utc,janela_s,estado,bmp_temp_c,bmp_pressao_hpa,dht_temp_c,dht_umid_pct,"
    "chuva_pulsos,chuva_pulsos_desde_boot,chuva_mm,anem_pulsos,anem_hz,vento_kmh,"
    "biruta_adc,biruta_mv,biruta_graus,uptime_s";

// Parametros do fabricante (Ciclus), adotados por decisao do usuario em 28/11/2026.
// Origem: PL_AN_BIR_DHT_Interrupt_2.ino (ESP32) e programa do pluviometro (PL1 = 0,25 mm).
// 0,25 mm por pulso confirmado pelo usuario em 28/11/2026.
constexpr float MM_POR_PULSO = 0.25F;
constexpr float FATOR_VENTO = 30.77F;  // v(km/h) = FATOR * pulsos_por_minuto / 1000 * 3,6

// Faixas do ADC (12 bits, 11 dB) do exemplo ESP32 do fabricante. Retorna graus (0 = N,
// sentido horario). Valor medio instantaneo no fim da janela, nao media vetorial.
int direcaoTabela(uint32_t adc) {
  if (adc >= 3150) return 0;
  if (adc >= 2600) return 45;
  if (adc >= 2150) return 90;
  if (adc >= 1650) return 135;
  if (adc >= 1120) return 180;
  if (adc >= 600) return 225;
  if (adc >= 100) return 270;
  return 315;
}

// Direcao de onde vem o vento, ja com a correcao de montagem feita pelo painel
// (biruta apontada para o norte -> 0). Ajuste da instalacao, guardado na flash.
int direcaoCiclus(uint32_t adc) {
  int16_t correcao;
  bool invertida;
  portENTER_CRITICAL(&muxConfig);
  correcao = cfg.birutaCorrecao;
  invertida = cfg.birutaInvertida;
  portEXIT_CRITICAL(&muxConfig);
  int g = direcaoTabela(adc);
  if (invertida) g = (360 - g) % 360;
  return ((g + correcao) % 360 + 360) % 360;
}

// Segundos desde que ligou (64 bits: nao volta a zero aos 49 dias como millis()).
uint32_t segundosLigada() { return static_cast<uint32_t>(esp_timer_get_time() / 1000000ULL); }

Adafruit_BMP280 bmp;
DHT dht(PINO_DHT, DHT22);
bool bmpPronto = false;
// Diagnostico do BMP280. Escritos so pela tarefa de coleta (dona do I2C depois do setup) e
// lidos pelo painel sob muxEstado.
uint8_t bmpEndereco = 0;          // endereco em uso; 0 = sem sensor
uint32_t bmpTentativas = 0;       // novas tentativas desde que ligou
char i2cEncontrados[40] = "";     // enderecos que responderam na ultima varredura, ex. "0x68,0x76"
// Estado do BMP280 visto pelos registradores, conferido a cada VERIFICAR_BMP_MS.
enum EstadoBmp : uint8_t { BMP_AUSENTE = 0, BMP_MEDINDO, BMP_PARADO, BMP_SEM_MEDIDA, BMP_CONGELADO };
struct DiagBmp {
  uint8_t estado = BMP_AUSENTE;
  uint8_t ctrl = 0, status = 0;     // registradores 0xF4 (ctrl_meas) e 0xF3 (status)
  uint32_t brutoP = 0, brutoT = 0;  // medidas brutas de 20 bits (0x80000 = nenhuma medida)
  uint32_t reconfiguracoes = 0;     // vezes que o sensor foi reconfigurado por estar parado ou congelado
};
DiagBmp diagBmp;                    // escrito pela tarefa de coleta, lido pelo painel sob muxEstado
bool bmpMedidaValida = false;       // falso enquanto parado, sem medida ou congelado (so a tarefa de coleta usa)
// Coeficientes de calibracao gravados de fabrica no BMP280 (0x88-0x9F), para a pressao estimada.
struct CalibBmp {
  bool ok = false;
  uint16_t P1 = 0;
  int16_t P2 = 0, P3 = 0, P4 = 0, P5 = 0, P6 = 0, P7 = 0, P8 = 0, P9 = 0;
};
CalibBmp calibBmp;  // so a tarefa de coleta usa
constexpr uint32_t VERIFICAR_BMP_MS = 5000;
constexpr uint8_t CONGELADO_APOS = 6;  // verificacoes seguidas com medida bruta identica (30 s)
bool sdPronto = false;
uint32_t ultimaTentativaSd_ms = 0;

portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t pulsosChuva = 0;     // so pulsos confirmados (vao para o CSV)
volatile uint32_t ultimoChuva_us = 0;  // instante do ultimo pulso confirmado (abertura do contato)
// Diagnostico do pluviometro (desde que ligou), protegido por mux.
enum TipoEventoChuva : uint8_t { CHUVA_VALIDO = 1, CHUVA_CURTO = 2, CHUVA_PICO = 3, CHUVA_REPETIDO = 4 };
struct EventoChuva {
  uint32_t s;       // segundos desde que ligou
  uint32_t dur_us;  // tempo com o contato fechado
  uint8_t tipo;
};
constexpr uint8_t EVENTOS_CHUVA = 8;
EventoChuva eventosChuva[EVENTOS_CHUVA];
volatile uint32_t totalEventosChuva = 0;   // indice do proximo evento no anel
volatile uint32_t chuvaRejeitados = 0;
volatile uint32_t chuvaDurUltimo_us = 0;   // fechamento do ultimo pulso valido
volatile uint32_t chuvaDurMin_us = 0;      // menor fechamento valido desde que ligou
volatile bool chuvaFechado = false;
volatile uint32_t chuvaInicio_us = 0;
volatile bool chuvaPendente = false;       // ultima rejeicao ainda pode ser repique de um fechamento
volatile uint32_t chuvaPendenteInicio_us = 0;
volatile uint32_t chuvaUltimaRejeicao_us = 0;
volatile uint32_t pulsosVento = 0;
volatile uint32_t ultimoVento_us = 0;

// Chamada dentro da secao critica da interrupcao.
void IRAM_ATTR anotarChuva(uint8_t tipo, uint32_t dur_us) {
  EventoChuva &e = eventosChuva[totalEventosChuva % EVENTOS_CHUVA];
  e.s = static_cast<uint32_t>(esp_timer_get_time() / 1000000ULL);
  e.dur_us = dur_us;
  e.tipo = tipo;
  totalEventosChuva++;
}

void IRAM_ATTR rejeitarChuva(uint8_t tipo, uint32_t dur_us, uint32_t agora, uint32_t inicio) {
  chuvaRejeitados++;
  anotarChuva(tipo, dur_us);
  chuvaPendente = true;
  chuvaPendenteInicio_us = inicio;
  chuvaUltimaRejeicao_us = agora;
}

// Interrupcao nas duas bordas. O nivel e lido direto do registro (seguro em IRAM).
void IRAM_ATTR isrPluviometro() {
  const uint32_t agora = micros();
  const bool alto = (REG_READ(GPIO_IN_REG) >> PINO_PLUVIOMETRO) & 1U;
  portENTER_CRITICAL_ISR(&mux);
  if (alto) {
    if (!chuvaFechado) {
      chuvaFechado = true;
      chuvaInicio_us = agora;
      // Repique ao fechar: a rejeicao anterior era o inicio deste mesmo fechamento.
      if (chuvaPendente && (agora - chuvaUltimaRejeicao_us) < CHUVA_REPIQUE_US) {
        chuvaInicio_us = chuvaPendenteInicio_us;
        chuvaRejeitados--;
        totalEventosChuva--;
      }
      chuvaPendente = false;
    }
  } else if (chuvaFechado) {
    chuvaFechado = false;
    const uint32_t dur = agora - chuvaInicio_us;
    if (pulsosChuva > 0 && (agora - ultimoChuva_us) < CHUVA_REPIQUE_US) {
      // repique ao abrir, logo depois de um pulso valido: ignora
    } else if (dur < CHUVA_FECHADO_MIN_US) {
      rejeitarChuva(CHUVA_CURTO, dur, agora, chuvaInicio_us);
    } else if (pulsosChuva > 0 && (agora - ultimoChuva_us) < DEBOUNCE_PLUVIOMETRO_US) {
      rejeitarChuva(CHUVA_REPETIDO, dur, agora, chuvaInicio_us);
      chuvaPendente = false;
    } else {
      pulsosChuva++;
      ultimoChuva_us = agora;
      chuvaDurUltimo_us = dur;
      if (chuvaDurMin_us == 0 || dur < chuvaDurMin_us) chuvaDurMin_us = dur;
      anotarChuva(CHUVA_VALIDO, dur);
      chuvaPendente = false;
    }
  } else if (!(pulsosChuva > 0 && (agora - ultimoChuva_us) < CHUVA_REPIQUE_US) &&
             (agora - chuvaUltimaRejeicao_us) >= 1000) {
    // Interrupcao com o pino ja em LOW e sem fechamento: pico rapido demais para ler.
    rejeitarChuva(CHUVA_PICO, 0, agora, agora);
  }
  portEXIT_CRITICAL_ISR(&mux);
}

void IRAM_ATTR isrAnemometro() {
  const uint32_t agora = micros();
  portENTER_CRITICAL_ISR(&mux);
  if ((agora - ultimoVento_us) >= DEBOUNCE_ANEMOMETRO_US) {
    pulsosVento++;
    ultimoVento_us = agora;
  }
  portEXIT_CRITICAL_ISR(&mux);
}

// ---------- DS3231 ----------

bool lerRegistrosRtc(uint8_t registro, uint8_t *dados, uint8_t quantidade) {
  Wire.beginTransmission(ENDERECO_RTC);
  Wire.write(registro);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(ENDERECO_RTC, quantidade) != quantidade) return false;
  for (uint8_t i = 0; i < quantidade; ++i) dados[i] = Wire.read();
  return true;
}

uint8_t decimal(uint8_t bcd) { return (bcd >> 4) * 10 + (bcd & 0x0F); }

// Dias desde 1970-01-01 para uma data civil (algoritmo de Howard Hinnant).
int32_t diasDesdeEpoca(int ano, int mes, int dia) {
  ano -= mes <= 2;
  const int32_t era = (ano >= 0 ? ano : ano - 399) / 400;
  const uint32_t anoEra = static_cast<uint32_t>(ano - era * 400);
  const uint32_t diaAno = (153 * (mes + (mes > 2 ? -3 : 9)) + 2) / 5 + dia - 1;
  const uint32_t diaEra = anoEra * 365 + anoEra / 4 - anoEra / 100 + diaAno;
  return era * 146097 + static_cast<int32_t>(diaEra) - 719468;
}

bool lerRtc(HoraRtc &h) {
  uint8_t t[7], status;
  if (!lerRegistrosRtc(0x00, t, sizeof(t)) || !lerRegistrosRtc(0x0F, &status, 1)) return false;
  uint8_t hora;
  if (t[2] & 0x40) {
    hora = decimal(t[2] & 0x1F) % 12;
    if (t[2] & 0x20) hora += 12;
  } else {
    hora = decimal(t[2] & 0x3F);
  }
  h.ano = 2000 + decimal(t[6]) + ((t[5] & 0x80) ? 100 : 0);
  h.mes = decimal(t[5] & 0x1F);
  h.dia = decimal(t[4] & 0x3F);
  h.hora = hora;
  h.minuto = decimal(t[1] & 0x7F);
  h.segundo = decimal(t[0] & 0x7F);
  h.osf = (status >> 7) & 1;
  h.ntp = false;
  if (h.mes < 1 || h.mes > 12 || h.dia < 1 || h.dia > 31 || h.hora > 23 ||
      h.minuto > 59 || h.segundo > 59 || h.ano < 2020) {
    return false;
  }
  h.epoch = static_cast<uint32_t>(diasDesdeEpoca(h.ano, h.mes, h.dia)) * 86400UL +
            h.hora * 3600UL + h.minuto * 60UL + h.segundo;
  return true;
}

// Hora do sistema (acertada por NTP) no formato do RTC. So vale se o NTP ja respondeu.
bool horaDoSistema(HoraRtc &h) {
  const time_t agora = time(nullptr);
  if (ultimoNtp == 0 || agora < 1767225600) return false;
  const uint32_t e = static_cast<uint32_t>(agora);
  int ano, mes, dia;
  dataCivil(static_cast<int32_t>(e / 86400UL), ano, mes, dia);
  const uint32_t s = e % 86400UL;
  h.epoch = e;
  h.ano = ano;
  h.mes = mes;
  h.dia = dia;
  h.hora = s / 3600;
  h.minuto = (s / 60) % 60;
  h.segundo = s % 60;
  h.osf = false;
  h.ntp = true;
  return true;
}

// ---------- MicroSD ----------

bool montarSd() {
  ultimaTentativaSd_ms = millis();
  SD.end();
  SPI.begin(PINO_SD_CLK, PINO_SD_MISO, PINO_SD_MOSI, PINO_SD_CS);
  sdPronto = SD.begin(PINO_SD_CS, SPI, 1000000, "/sd", 5, false) && SD.cardType() != CARD_NONE;
  return sdPronto;
}

// Inverso de diasDesdeEpoca (algoritmo de Howard Hinnant).
void dataCivil(int32_t dias, int &ano, int &mes, int &dia) {
  dias += 719468;
  const int32_t era = (dias >= 0 ? dias : dias - 146096) / 146097;
  const uint32_t diaEra = static_cast<uint32_t>(dias - era * 146097);
  const uint32_t anoEra = (diaEra - diaEra / 1460 + diaEra / 36524 - diaEra / 146096) / 365;
  const uint32_t diaAno = diaEra - (365 * anoEra + anoEra / 4 - anoEra / 100);
  const uint32_t mp = (5 * diaAno + 2) / 153;
  dia = diaAno - (153 * mp + 2) / 5 + 1;
  mes = mp < 10 ? mp + 3 : mp - 9;
  ano = static_cast<int>(anoEra) + era * 400 + (mes <= 2);
}

uint8_t paraBcd(uint8_t v) { return static_cast<uint8_t>(((v / 10) << 4) | (v % 10)); }

bool escreverRegistroRtc(uint8_t registro, uint8_t valor) {
  Wire.beginTransmission(ENDERECO_RTC);
  Wire.write(registro);
  Wire.write(valor);
  return Wire.endTransmission() == 0;
}

// Grava data/hora UTC (anos 2000-2099) no DS3231, limpa o OSF e garante EOSC=0
// (bit 7 do registro 0x0E), para o oscilador continuar rodando na bateria.
bool ajustarRtc(uint32_t epoch) {
  const int32_t dias = static_cast<int32_t>(epoch / 86400UL);
  const uint32_t s = epoch % 86400UL;
  int ano, mes, dia;
  dataCivil(dias, ano, mes, dia);
  if (ano < 2000 || ano > 2099) return false;
  Wire.beginTransmission(ENDERECO_RTC);
  Wire.write(0x00);
  Wire.write(paraBcd(s % 60));
  Wire.write(paraBcd((s / 60) % 60));
  Wire.write(paraBcd(s / 3600));               // formato 24 h (bit 6 = 0)
  Wire.write(paraBcd((dias + 4) % 7 + 1));     // 1 = domingo (1970-01-01 foi quinta)
  Wire.write(paraBcd(dia));
  Wire.write(paraBcd(mes));                    // seculo = 0 (20xx)
  Wire.write(paraBcd(ano - 2000));
  if (Wire.endTransmission() != 0) return false;
  uint8_t controle, status;
  if (!lerRegistrosRtc(0x0E, &controle, 1) || !lerRegistrosRtc(0x0F, &status, 1)) return false;
  if ((controle & 0x80) && !escreverRegistroRtc(0x0E, controle & 0x7F)) return false;
  return escreverRegistroRtc(0x0F, status & 0x7F);
}

// Prefixo V2 = versao do layout das colunas; evita misturar com arquivos antigos.
// epoch 0 = sem horario valido.
void caminhoDeEpoch(uint32_t epoch, char *destino, size_t tamanho) {
  if (epoch == 0) {
    snprintf(destino, tamanho, "/V2SEMRTC.CSV");
    return;
  }
  int ano, mes, dia;
  dataCivil(static_cast<int32_t>(epoch / 86400UL), ano, mes, dia);
  snprintf(destino, tamanho, "/V2%02d%02d%02d.CSV", ano % 100, mes, dia);
}

// Abre o arquivo do dia, escreve o cabecalho se for novo e anexa a linha.
bool gravarLinha(const HoraRtc *h, const char *linha) {
  char caminho[20];
  caminhoDeEpoch(h ? h->epoch : 0, caminho, sizeof(caminho));
  File arquivo = SD.open(caminho, FILE_APPEND);
  if (!arquivo) return false;
  bool ok = true;
  if (arquivo.size() == 0) {
    ok = arquivo.println(CABECALHO) == strlen(CABECALHO) + 2;
  }
  const size_t n = strlen(linha);
  ok = ok && arquivo.write(reinterpret_cast<const uint8_t *>(linha), n) == n &&
       arquivo.write('\n') == 1;
  arquivo.close();  // fecha a cada registro: uma queda de energia perde no maximo o registro em curso
  return ok;
}

// ---------- Sensores ----------

// Varre o barramento I2C. So no setup ou na tarefa de coleta: o Wire nao e compartilhado.
void varrerI2c() {
  char buf[sizeof(i2cEncontrados)] = "";
  for (uint8_t a = 0x08; a < 0x78; a++) {
    esp_task_wdt_reset();  // barramento travado pode fazer cada endereco esperar o tempo limite
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) {
      const size_t n = strlen(buf);
      if (n + 6 < sizeof(buf)) snprintf(buf + n, sizeof(buf) - n, "%s0x%02X", n ? "," : "", a);
    }
  }
  portENTER_CRITICAL(&muxEstado);
  strcpy(i2cEncontrados, buf);
  portEXIT_CRITICAL(&muxEstado);
}

// Procura o BMP280 no endereco ligado (0x76, SDO em GND) e, se nao achar, no 0x77 (SDO solto ou em 3V3).
bool iniciarBmp() {
  const uint8_t enderecos[] = {ENDERECO_BMP, 0x77};
  uint8_t achado = 0;
  for (const uint8_t e : enderecos) {
    if (bmp.begin(e, 0x58)) {
      bmp.setSampling(Adafruit_BMP280::MODE_NORMAL, Adafruit_BMP280::SAMPLING_X2,
                      Adafruit_BMP280::SAMPLING_X4, Adafruit_BMP280::FILTER_OFF,
                      Adafruit_BMP280::STANDBY_MS_1000);
      achado = e;
      break;
    }
  }
  portENTER_CRITICAL(&muxEstado);
  bmpEndereco = achado;
  portEXIT_CRITICAL(&muxEstado);
  return achado != 0;
}

// Le 'n' registradores do BMP280 a partir de 'reg'. Falso se o sensor nao responder.
bool lerRegistrosBmp(uint8_t reg, uint8_t *dados, uint8_t n) {
  Wire.beginTransmission(bmpEndereco);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(bmpEndereco, n) != n) return false;
  for (uint8_t i = 0; i < n; ++i) dados[i] = Wire.read();
  return true;
}

// Le os coeficientes de pressao (0x8E-0x9F). Chamado depois de achar o sensor.
void lerCalibBmp() {
  uint8_t b[18];
  CalibBmp c;
  if (lerRegistrosBmp(0x8E, b, sizeof(b))) {
    const auto u16 = [&](uint8_t i) { return static_cast<uint16_t>(b[i] | (b[i + 1] << 8)); };
    c.P1 = u16(0);
    c.P2 = static_cast<int16_t>(u16(2));
    c.P3 = static_cast<int16_t>(u16(4));
    c.P4 = static_cast<int16_t>(u16(6));
    c.P5 = static_cast<int16_t>(u16(8));
    c.P6 = static_cast<int16_t>(u16(10));
    c.P7 = static_cast<int16_t>(u16(12));
    c.P8 = static_cast<int16_t>(u16(14));
    c.P9 = static_cast<int16_t>(u16(16));
    c.ok = c.P1 != 0 && c.P1 != 0xFFFF;
  }
  calibBmp = c;
}

// PALIATIVO enquanto o BMP280 estiver com o canal de temperatura danificado (bruto T = 0).
// Compensacao de pressao da Bosch (ficha BMP280, secao 8.1, versao em ponto flutuante) usando
// a temperatura do DHT22 no lugar da do chip. ESTIMADA: o chip fica na caixa e o DHT22 no
// abrigo; cada 1 C de diferenca entre os dois desloca a pressao em cerca de 1,5 hPa.
// Devolve NAN se nao houver medida de pressao nova ou calibracao.
float pressaoEstimada(float tempC) {
  if (!calibBmp.ok || !isfinite(tempC) || diagBmp.estado != BMP_MEDINDO || diagBmp.brutoP == 0x80000) return NAN;
  const CalibBmp &c = calibBmp;
  double v1 = tempC * 5120.0 / 2.0 - 64000.0;
  double v2 = v1 * v1 * c.P6 / 32768.0;
  v2 = v2 + v1 * c.P5 * 2.0;
  v2 = v2 / 4.0 + c.P4 * 65536.0;
  v1 = (c.P3 * v1 * v1 / 524288.0 + c.P2 * v1) / 524288.0;
  v1 = (1.0 + v1 / 32768.0) * c.P1;
  if (v1 == 0.0) return NAN;
  double p = 1048576.0 - diagBmp.brutoP;
  p = (p - v2 / 4096.0) * 6250.0 / v1;
  v1 = c.P9 * p * p / 2147483648.0;
  v2 = p * c.P8 / 32768.0;
  p = (p + (v1 + v2 + c.P7) / 16.0) / 100.0;
  // Plausibilidade pela altitude configurada: a pressao local fica a poucas dezenas de hPa
  // da atmosfera padrao no local (920,6 hPa a 785 m). Na 30d o modulo danificado deu cerca
  // de 640 hPa: a medida bruta de pressao tambem esta errada, entao nada e gravado.
  int16_t altitude;
  portENTER_CRITICAL(&muxConfig);
  altitude = cfg.altitude;
  portEXIT_CRITICAL(&muxConfig);
  const double padrao = 1013.25 * pow(1.0 - 2.25577e-5 * altitude, 5.25588);
  return (p >= padrao - 60.0 && p <= padrao + 40.0) ? static_cast<float>(p) : NAN;
}

const char *nomeEstadoBmp(uint8_t e) {
  switch (e) {
    case BMP_MEDINDO: return "medindo";
    case BMP_PARADO: return "parado";
    case BMP_SEM_MEDIDA: return "sem_medida";
    case BMP_CONGELADO: return "congelado";
    default: return "ausente";
  }
}

// A cada 5 s. Sem sensor: varre o barramento e tenta de novo. Com sensor: le os registradores
// e classifica. No modo normal o BMP280 mede a cada ~1 s e a medida bruta de 20 bits sempre
// varia pelo ruido; repetida por 30 s quer dizer que ele parou de medir.
//   parado     -> modo diferente de normal (reiniciou sozinho, por exemplo): reconfigura
//   sem_medida -> medida bruta 0x80000, ou ainda sem variacao desde a configuracao
//   congelado  -> medida bruta identica por 30 s: reinicia a configuracao
// Enquanto nao estiver "medindo", lerBmp devolve falha e o registro sai com o bit de BMP.
void verificarBmp() {
  static uint32_t ultima_ms = 0;
  constexpr uint32_t NENHUMA = 0xFFFFFFFF;
  static uint32_t anteriorP = NENHUMA, anteriorT = NENHUMA;
  static uint8_t iguais = 0;
  static bool variou = false;  // a medida bruta mudou desde a ultima (re)configuracao
  if (millis() - ultima_ms < VERIFICAR_BMP_MS) return;
  ultima_ms = millis();

  DiagBmp d = diagBmp;
  uint8_t id = 0, st[2] = {0, 0}, med[6] = {0};
  if (bmpPronto && !(lerRegistrosBmp(0xD0, &id, 1) && id == 0x58 && lerRegistrosBmp(0xF3, st, 2) &&
                     lerRegistrosBmp(0xF7, med, 6))) {
    bmpPronto = false;
    Serial.println("BMP280: parou de responder");
  }
  if (!bmpPronto) {
    varrerI2c();
    bmpPronto = iniciarBmp();
    iguais = 0;
    variou = false;
    anteriorP = anteriorT = NENHUMA;
    portENTER_CRITICAL(&muxEstado);
    bmpTentativas++;
    portEXIT_CRITICAL(&muxEstado);
    if (bmpPronto) {
      lerCalibBmp();
      Serial.printf("BMP280: encontrado em 0x%02X | I2C: %s\n", bmpEndereco, i2cEncontrados);
    }
    d.estado = BMP_AUSENTE;
    bmpMedidaValida = false;
    portENTER_CRITICAL(&muxEstado);
    diagBmp = d;
    portEXIT_CRITICAL(&muxEstado);
    return;
  }

  d.status = st[0];
  d.ctrl = st[1];
  d.brutoP = (static_cast<uint32_t>(med[0]) << 12) | (static_cast<uint32_t>(med[1]) << 4) | (med[2] >> 4);
  d.brutoT = (static_cast<uint32_t>(med[3]) << 12) | (static_cast<uint32_t>(med[4]) << 4) | (med[5] >> 4);
  const bool repetida = d.brutoP == anteriorP && d.brutoT == anteriorT;
  if (anteriorP != NENHUMA && !repetida) variou = true;
  iguais = repetida ? iguais + 1 : 0;
  anteriorP = d.brutoP;
  anteriorT = d.brutoT;

  uint8_t estado = BMP_MEDINDO;
  if ((d.ctrl & 0x03) != 0x03) estado = BMP_PARADO;
  else if (d.brutoP == 0x80000 || d.brutoT == 0x80000) estado = BMP_SEM_MEDIDA;
  else if (iguais >= CONGELADO_APOS) estado = BMP_CONGELADO;
  else if (!variou) estado = BMP_SEM_MEDIDA;  // so vale depois de ver a medida mudar

  if (estado != d.estado) {
    Serial.printf("BMP280: %s (ctrl 0x%02X, status 0x%02X, bruto P 0x%05lX T 0x%05lX)\n", nomeEstadoBmp(estado), d.ctrl,
                  d.status, static_cast<unsigned long>(d.brutoP), static_cast<unsigned long>(d.brutoT));
  }
  if (estado == BMP_PARADO || estado == BMP_CONGELADO) {
    bmpPronto = iniciarBmp();  // recarrega a calibracao e volta ao modo normal
    if (bmpPronto) lerCalibBmp();
    d.reconfiguracoes++;
    iguais = 0;
    variou = false;
    anteriorP = anteriorT = NENHUMA;
  }
  d.estado = estado;
  bmpMedidaValida = estado == BMP_MEDINDO;
  portENTER_CRITICAL(&muxEstado);
  diagBmp = d;
  portEXIT_CRITICAL(&muxEstado);
}

bool lerBmp(float &temperatura, float &pressaoHpa) {
  if (!bmpPronto || !bmpMedidaValida) return false;
  temperatura = bmp.readTemperature();
  pressaoHpa = bmp.readPressure() / 100.0F;
  return isfinite(temperatura) && isfinite(pressaoHpa) && temperatura >= -40.0F &&
         temperatura <= 85.0F && pressaoHpa >= 300.0F && pressaoHpa <= 1100.0F;
}

bool lerDht(float &temperatura, float &umidade) {
  umidade = dht.readHumidity();
  temperatura = dht.readTemperature();
  return !isnan(umidade) && !isnan(temperatura);
}

void lerBiruta(uint32_t &adc, uint32_t &mv) {
  uint32_t somaAdc = 0, somaMv = 0;
  for (uint8_t i = 0; i < AMOSTRAS_BIRUTA; i++) {
    somaAdc += analogRead(PINO_BIRUTA);
    somaMv += analogReadMilliVolts(PINO_BIRUTA);
    delay(2);
  }
  adc = somaAdc / AMOSTRAS_BIRUTA;
  mv = somaMv / AMOSTRAS_BIRUTA;
}

// Acrescenta um decimal ao buffer; campo vazio quando a medicao falhou.
void acrescentarFloat(char *buf, size_t tam, bool valido, float v, uint8_t casas) {
  const size_t n = strlen(buf);
  if (valido) snprintf(buf + n, tam - n, "%.*f,", casas, v);
  else snprintf(buf + n, tam - n, ",");
}

// Atualiza as leituras ao vivo do painel (a cada ~5 s).
void atualizarVivo() {
  static uint32_t anteriorMs = 0;
  static uint32_t ventoAnterior = 0;
  AoVivo novo;
  novo.bmpOk = lerBmp(novo.bmpT, novo.bmpP);
  novo.dhtOk = lerDht(novo.dhtT, novo.dhtU);
  if (!novo.bmpOk && novo.dhtOk) novo.pEst = pressaoEstimada(novo.dhtT);
  uint32_t mv;
  lerBiruta(novo.adc, mv);
  const uint32_t agoraMs = millis();
  portENTER_CRITICAL(&mux);
  novo.chuvaTotal = pulsosChuva;
  novo.ventoTotal = pulsosVento;
  portEXIT_CRITICAL(&mux);
  if (anteriorMs != 0 && agoraMs > anteriorMs) {
    novo.ventoHz = (novo.ventoTotal - ventoAnterior) * 1000.0F / (agoraMs - anteriorMs);
  }
  anteriorMs = agoraMs;
  ventoAnterior = novo.ventoTotal;
  novo.valido = true;
  portENTER_CRITICAL(&muxEstado);
  vivo = novo;
  portEXIT_CRITICAL(&muxEstado);
}

// ---------- Registro ----------

uint32_t epochRegistroAnterior = 0;
uint32_t pulsosChuvaAnterior = 0;
uint32_t pulsosVentoAnterior = 0;
uint32_t epochInicio = 0;      // horario do RTC quando a coleta comecou (0 = desconhecido)
uint32_t ultimoRegistro_ms = 0;
uint32_t registros = 0;
uint32_t falhasSd = 0;

void registrar(const HoraRtc *h) {
  uint8_t estado = 0;
  uint32_t janela_s;
  if (h) {
    if (h->osf) estado |= EST_RTC_OSF;
    if (h->ntp) estado |= EST_HORA_NTP;
    if (epochRegistroAnterior != 0) {
      janela_s = h->epoch - epochRegistroAnterior;
    } else {
      janela_s = epochInicio ? h->epoch - epochInicio : (millis() - ultimoRegistro_ms) / 1000;
      estado |= EST_JANELA_PARCIAL;
    }
    epochRegistroAnterior = h->epoch;
  } else {
    estado |= EST_RTC_FALHA;
    janela_s = (millis() - ultimoRegistro_ms) / 1000;
    epochRegistroAnterior = 0;
  }
  ultimoRegistro_ms = millis();

  uint32_t totalChuva, totalVento;
  portENTER_CRITICAL(&mux);
  totalChuva = pulsosChuva;
  totalVento = pulsosVento;
  portEXIT_CRITICAL(&mux);
  const uint32_t chuvaJanela = totalChuva - pulsosChuvaAnterior;
  const uint32_t ventoJanela = totalVento - pulsosVentoAnterior;
  pulsosChuvaAnterior = totalChuva;
  pulsosVentoAnterior = totalVento;

  float bmpT = NAN, bmpP = NAN, dhtT = NAN, dhtU = NAN;
  const bool bmpOk = lerBmp(bmpT, bmpP);
  const bool dhtOk = lerDht(dhtT, dhtU);
  if (!bmpOk) estado |= EST_BMP_FALHA;
  // Sem pressao medida, grava a estimada na mesma coluna, marcada pelo bit 40 do estado.
  const float pEst = (!bmpOk && dhtOk) ? pressaoEstimada(dhtT) : NAN;
  if (isfinite(pEst)) {
    estado |= EST_PRESSAO_ESTIMADA;
    bmpP = pEst;
  }
  if (!dhtOk) estado |= EST_DHT_FALHA;
  uint32_t adc, mv;
  lerBiruta(adc, mv);

  char linha[256];
  if (h) {
    snprintf(linha, sizeof(linha), "%04u-%02u-%02uT%02u:%02u:%02uZ,", h->ano, h->mes, h->dia,
             h->hora, h->minuto, h->segundo);
  } else {
    snprintf(linha, sizeof(linha), ",");
  }
  size_t n = strlen(linha);
  snprintf(linha + n, sizeof(linha) - n, "%lu,%02X,", static_cast<unsigned long>(janela_s), estado);
  acrescentarFloat(linha, sizeof(linha), bmpOk, bmpT, 2);
  acrescentarFloat(linha, sizeof(linha), bmpOk || isfinite(pEst), bmpP, 2);
  acrescentarFloat(linha, sizeof(linha), dhtOk, dhtT, 1);
  acrescentarFloat(linha, sizeof(linha), dhtOk, dhtU, 1);
  n = strlen(linha);
  snprintf(linha + n, sizeof(linha) - n, "%lu,%lu,", static_cast<unsigned long>(chuvaJanela),
           static_cast<unsigned long>(totalChuva));
  acrescentarFloat(linha, sizeof(linha), true, chuvaJanela * MM_POR_PULSO, 2);
  n = strlen(linha);
  snprintf(linha + n, sizeof(linha) - n, "%lu,", static_cast<unsigned long>(ventoJanela));
  const bool janelaOk = janela_s > 0;
  const float pulsosPorMin = janelaOk ? ventoJanela * 60.0F / janela_s : 0;
  acrescentarFloat(linha, sizeof(linha), janelaOk, janelaOk ? static_cast<float>(ventoJanela) / janela_s : 0, 3);
  acrescentarFloat(linha, sizeof(linha), janelaOk,
                   FATOR_VENTO * pulsosPorMin / 1000.0F * 3.6F, 2);
  n = strlen(linha);
  snprintf(linha + n, sizeof(linha) - n, "%lu,%lu,%d,%lu", static_cast<unsigned long>(adc),
           static_cast<unsigned long>(mv), direcaoCiclus(adc),
           static_cast<unsigned long>(segundosLigada()));

  // Espera o painel terminar de ler o cartao, se for o caso. A espera nao perde dados:
  // os pulsos seguem contados na interrupcao e o horario do registro ja esta fixado.
  // A espera e limitada (60 s, alimentando o vigia): se o cartao ficar preso, o registro
  // conta como falha de gravacao, mas a estacao segue medindo.
  bool gravado = false, cartaoLivre = false;
  for (uint8_t i = 0; i < 12 && !cartaoLivre; i++) {
    cartaoLivre = xSemaphoreTake(sdMutex, pdMS_TO_TICKS(5000)) == pdTRUE;
    esp_task_wdt_reset();
  }
  if (cartaoLivre) {
    // Tenta remontar o cartao a cada 30 s se ele falhou antes.
    if (!sdPronto && millis() - ultimaTentativaSd_ms >= REPETIR_SD_MS) montarSd();
    if (sdPronto) {
      gravado = gravarLinha(h, linha);
      if (!gravado) {
        sdPronto = false;  // forca nova montagem na proxima tentativa
        ultimaTentativaSd_ms = millis();
      }
    }
    xSemaphoreGive(sdMutex);
  }
  if (!gravado) falhasSd++;
  registros++;
  Serial.printf("[%s] %s\n", gravado ? "SD ok" : "SD FALHA", linha);
}

// Firmware recebido pela pagina comeca "em teste": o loop() so o confirma depois de
// 2 min com coleta e painel funcionando. Reinicio antes disso volta a versao anterior.
bool verifyRollbackLater() { return true; }

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.printf("Coleta integrada V1 | firmware %s | UTC | 1 registro por minuto\n", VERSAO_FIRMWARE);
  Serial.println(CABECALHO);

  pinMode(PINO_PLUVIOMETRO, INPUT_PULLDOWN);
  pinMode(PINO_ANEMOMETRO, INPUT_PULLDOWN);
  attachInterrupt(digitalPinToInterrupt(PINO_PLUVIOMETRO), isrPluviometro, CHANGE);
  attachInterrupt(digitalPinToInterrupt(PINO_ANEMOMETRO), isrAnemometro, RISING);

  pinMode(PINO_BIRUTA, INPUT);
  analogReadResolution(12);
  analogSetPinAttenuation(PINO_BIRUTA, ADC_11db);

  Wire.begin(PINO_SDA, PINO_SCL, 100000);
  Wire.setTimeOut(100);
  varrerI2c();
  bmpPronto = iniciarBmp();
  if (bmpPronto) lerCalibBmp();
  dht.begin();

  Serial.printf("I2C: %s | BMP280: %s | ", i2cEncontrados[0] ? i2cEncontrados : "nenhum endereco",
                bmpPronto ? (bmpEndereco == ENDERECO_BMP ? "ok" : "ok em 0x77 (conferir SDO)") : "FALHA (nova tentativa a cada 1 min)");
  Serial.printf("MicroSD: %s | ", montarSd() ? "ok" : "FALHA (nova tentativa a cada 30 s)");
  HoraRtc h;
  if (lerRtc(h)) {
    epochInicio = h.epoch;
    Serial.printf("RTC: %04u-%02u-%02u %02u:%02u:%02u UTC%s\n", h.ano, h.mes, h.dia, h.hora,
                  h.minuto, h.segundo, h.osf ? " (OSF=1, requer validacao)" : "");
  } else {
    Serial.println("RTC: FALHA");
  }
  ultimoRegistro_ms = millis();
  sdMutex = xSemaphoreCreateMutex();
  // Vigia: cada tarefa inscrita precisa dar sinal de vida a cada VIGIA_MS.
  const esp_task_wdt_config_t vigia = {VIGIA_MS, 1, true};  // tempo, nucleo 0 ocioso, reinicia
  esp_task_wdt_reconfigure(&vigia);
  esp_task_wdt_add(nullptr);  // loop()
  // Coleta no nucleo 1 com prioridade acima do loop() (prioridade 1), que atende o painel.
  xTaskCreatePinnedToCore(tarefaColeta, "coleta", 8192, nullptr, 2, nullptr, 1);
  iniciarPainel();  // carrega os ajustes, sobe as redes Wi-Fi e a pagina
  iniciarEnvio();   // tarefa de envio ao servidor (nucleo 0, prioridade baixa)
}

// Tarefa de coleta: le o RTC a cada 250 ms, atualiza as leituras ao vivo a cada 5 s e
// grava um registro por minuto. O registro sai na virada do minuto mesmo que esta
// tarefa atrase (cartao ocupado, por exemplo): o horario gravado e o do inicio do
// minuto e, se varios minutos passarem, um unico registro cobre a janela inteira.
void tarefaColeta(void *) {
  uint32_t ultimoMinuto = 0;
  uint32_t ultimoVivo_ms = 0;
  esp_task_wdt_add(nullptr);
  for (;;) {
    esp_task_wdt_reset();
    uint32_t pedido;
    portENTER_CRITICAL(&muxEstado);
    pedido = ajusteRtcPendente;
    ajusteRtcPendente = 0;
    portEXIT_CRITICAL(&muxEstado);
    if (pedido) {
      const bool ajustado = ajustarRtc(pedido);
      Serial.printf("Ajuste do RTC pelo painel: epoch %lu %s\n", static_cast<unsigned long>(pedido),
                    ajustado ? "gravado, OSF limpo" : "FALHA");
      if (ajustado) {
        // O horario saltou: recomeca a marcacao de minutos sem gerar janela absurda.
        // O proximo registro sai com estado 20 (janela parcial).
        ultimoMinuto = 0;
        epochRegistroAnterior = 0;
        epochInicio = 0;
      }
    }

    HoraRtc h;
    const bool rtcOk = lerRtc(h);
    // Sem DS3231, usa a hora da internet (se ja recebida) para continuar registrando.
    const bool ok = rtcOk || horaDoSistema(h);
    portENTER_CRITICAL(&muxEstado);
    rtcAtualOk = rtcOk;
    if (ok) {
      horaRtcAtual = h;
      horaRtcLida_ms = millis();
    }
    portEXIT_CRITICAL(&muxEstado);

    if (ok) {
      const uint32_t minuto = h.epoch / INTERVALO_REGISTRO_S;
      if (ultimoMinuto == 0) {
        ultimoMinuto = minuto;  // primeiro minuto apos ligar: so marca, registra na virada
      } else if (minuto != ultimoMinuto) {
        ultimoMinuto = minuto;
        HoraRtc marco = h;
        marco.epoch = minuto * INTERVALO_REGISTRO_S;
        marco.segundo = 0;
        registrar(&marco);
      }
    } else if (millis() - ultimoRegistro_ms >= (INTERVALO_REGISTRO_S + 1) * 1000UL) {
      // Sem RTC: segue registrando pelo cronometro interno, marcado com estado 01.
      registrar(nullptr);
    }

    verificarBmp();
    if (millis() - ultimoVivo_ms >= 5000) {
      ultimoVivo_ms = millis();
      atualizarVivo();
    }
    vTaskDelay(pdMS_TO_TICKS(250));
  }
}

void loop() {
  esp_task_wdt_reset();
  atenderPainel();
  processarRede();
  static bool confirmado = false;
  if (!confirmado && segundosLigada() >= 120 && registros > 0) {
    confirmado = true;
    esp_ota_mark_app_valid_cancel_rollback();  // sem efeito se nao veio pela pagina
  }
  delay(2);
}
