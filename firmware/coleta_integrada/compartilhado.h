#pragma once
#include <Arduino.h>

// Estado compartilhado entre os arquivos do sketch. A IDE junta os .ino em ordem
// alfabetica depois do principal; por isso as variaveis usadas em mais de um arquivo
// sao declaradas aqui (extern) e definidas no arquivo dono.

#define VERSAO_FIRMWARE "2026.12.01a"

constexpr size_t NOME_MAX = 40;
constexpr size_t SSID_MAX = 32;
constexpr size_t SENHA_MAX = 63;
constexpr size_t URL_MAX = 160;
constexpr size_t TOKEN_MAX = 96;

// Ajustes persistentes (Preferences, namespace "estacao"), alterados pelo painel.
// Protegidos por muxConfig: o painel escreve no loop(), as tarefas de coleta e envio leem.
struct Config {
  char nome[NOME_MAX + 1];
  char ssid[SSID_MAX + 1];     // Wi-Fi da casa/fazenda; vazio = so a rede propria da estacao
  char senha[SENHA_MAX + 1];
  char url[URL_MAX + 1];       // destino dos registros; vazio = envio desligado
  char token[TOKEN_MAX + 1];   // enviado como "Authorization: Bearer <token>"
  char senhaAp[SENHA_MAX + 1]; // senha da rede propria e dos ajustes do painel
  int16_t birutaCorrecao;      // graus somados a direcao (multiplo de 45)
  bool birutaInvertida;        // sentido de giro invertido em relacao a tabela Ciclus
  int16_t altitude;            // metros acima do nivel do mar no local de instalacao
  int16_t ajustePressao;       // correcao do BMP280 em decimos de hPa (comparacao com referencia)
};
extern Config cfg;
extern portMUX_TYPE muxConfig;

// Situacao do envio ao servidor, mostrada no painel (protegida por muxConfig).
enum class EstadoEnvio : uint8_t { SemConfig, SemWifi, SemCartao, EmDia, Enviando, Erro };
struct InfoEnvio {
  EstadoEnvio estado = EstadoEnvio::SemConfig;
  int ultimoErro = 0;          // codigo HTTP (>0) ou erro do HTTPClient (<0)
  uint32_t ultimoOk = 0;       // epoch UTC do ultimo lote aceito
  uint32_t enviados = 0;       // registros aceitos desde que ligou
  uint32_t arquivo = 0;        // AAMMDD do arquivo em envio (0 = nenhum)
  uint32_t posicao = 0;        // byte do arquivo ate onde o servidor ja confirmou
  uint32_t limpoEm = 0;        // epoch UTC da ultima limpeza do cartao pelo painel (0 = nunca)
  uint16_t removidos = 0;      // arquivos apagados nessa limpeza
};
extern InfoEnvio infoEnvio;
extern volatile bool pedidoReenvio;  // painel pede para reenviar o historico inteiro
extern volatile bool pedidoLimpezaSd;  // painel pede para apagar os registros do cartao (recomeco da coleta)

extern char idEstacao[16];           // "estacao-xxxxxx" (fim do MAC), identifica no servidor
extern volatile uint32_t ultimoNtp;  // epoch da ultima sincronizacao NTP recebida (0 = nunca)
extern const char *NOME_HOST;        // http://<NOME_HOST>.local na rede local
extern const char *PAINEL_SSID;      // rede propria da estacao
extern const char *SENHA_PADRAO;     // senha de fabrica da rede propria e dos ajustes

// Vigia (task watchdog): tarefa travada por mais que isso reinicia a placa.
constexpr uint32_t VIGIA_MS = 90000;
