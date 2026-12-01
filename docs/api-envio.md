# Envio dos dados da estação ao servidor

Contrato entre o firmware (`firmware/coleta_integrada/envio.ino`) e o sistema que recebe os dados no PC de casa. O receptor de referência, para testes, é [`tests/receptor_envio/receptor.js`](../tests/receptor_envio/receptor.js).

## Funcionamento

- **Fonte da verdade:** o cartão MicroSD. A estação grava um registro por minuto, em UTC, nos arquivos `V2AAMMDD.CSV`. O envio lê esses arquivos e não interfere na coleta.
- **Cursor:** a estação guarda na memória flash a posição até onde o servidor já confirmou o recebimento (arquivo + byte). O cursor só avança quando o servidor responde **2xx**.
- **Falhas:** se a energia, o Wi-Fi ou o servidor caírem, o envio apenas atrasa. Quando a conexão volta, os pendentes saem em sequência, até 30 registros por lote.
- **Repetidos:** se a estação desligar entre a gravação no servidor e a confirmação, o lote é reenviado. O servidor **deve ignorar** o que já tiver, pela chave única `(estacao, utc)`.
- **Novas tentativas:** 30 s após a falha, e o intervalo dobra a cada falha até 10 min. Com o envio em dia, a estação procura registros novos a cada 15 s.
- **Fora do envio:** registros sem relógio válido, gravados em `V2SEMRTC.CSV`.
- **Reenvio:** pelo painel, opção "Reenviar todo o histórico do cartão". O cursor volta ao arquivo mais antigo.

## Requisição

```
POST <endereço configurado no painel>        ex.: http://192.168.1.10:8787/api/estacao
Content-Type: application/json
Authorization: Bearer <token>                 (só se houver token configurado)
```

- Aceita `http://` (rede local) e `https://` (internet, por exemplo atrás do túnel Cloudflare). No `https://` a estação confere o certificado pelo pacote de autoridades embutido no firmware (Mozilla). Para isso, a data do relógio precisa estar certa.
- O token nunca é mostrado no painel nem devolvido pela estação.

```json
{
  "estacao": "estacao-a1b2c3",
  "firmware": "2026.11.30",
  "altitude_m": 520,
  "pressao_ajuste_hpa": 0.0,
  "leituras": [
    {"utc":"2026-11-28T16:31:00Z","janela_s":60,"estado":0,
     "bmp_temp_c":25.10,"bmp_pressao_hpa":915.20,"dht_temp_c":24.1,"dht_umid_pct":65.0,
     "chuva_pulsos":0,"chuva_pulsos_desde_boot":3,"chuva_mm":0.00,
     "anem_pulsos":12,"anem_hz":0.200,"vento_kmh":1.33,
     "biruta_adc":3700,"biruta_mv":3100,"biruta_graus":0,"uptime_s":120}
  ]
}
```

- `altitude_m` e `pressao_ajuste_hpa`: parâmetros do local informados no painel. O `bmp_pressao_hpa` de cada leitura é o valor lido pelo sensor, **sem** o ajuste. Pressão no local corrigida = `bmp_pressao_hpa + pressao_ajuste_hpa`. O painel calcula a pressão ao nível do mar pela atmosfera padrão: `P0 = P × (1 − 0,0065 × h / 288,15)^−5,255`. O servidor pode usar a mesma fórmula ou outra mais completa, com a temperatura.
- `estacao`: identificador fixo da placa, formado por `estacao-` + o fim do endereço MAC. Aparece no painel em Conexões.
- Os campos de cada leitura são as colunas do CSV. O significado de cada um está no [manual](manual-estacao.md), seção de operação.
- Um campo vale `null` quando a medição falhou naquele minuto. Os bits de `estado` indicam qual sensor falhou.
- `utc` marca o **fim** da janela medida. A janela vai de `utc - janela_s` até `utc`. Exemplo: o registro `00:00:00Z` traz a chuva de 23:59 a 00:00 e pertence ao dia anterior.
- Bits de `estado` (somados):

| Bit | Significado |
|---|---|
| 1 | sem relógio; horário do registro não confiável (esses registros não são enviados) |
| 2 | o DS3231 parou em algum momento (OSF); conferir o horário |
| 4 | falha do BMP280 |
| 8 | falha do DHT22 |
| 16 | DS3231 indisponível; horário veio da internet (NTP) |
| 32 | primeiro registro após ligar: janela menor que 60 s |
| 64 | `bmp_pressao_hpa` **estimada**, não medida: o BMP280 está sem temperatura e a pressão foi compensada com a temperatura do DHT22. Paliativo do firmware 2026.11.30d; erro de cerca de 1,5 hPa por °C de diferença entre a caixa e o abrigo. |

- `uptime_s` não volta a zero; quando diminui, a estação reiniciou. Nesse caso, `chuva_pulsos_desde_boot` recomeça.
- `biruta_graus` já inclui a correção de montagem feita no painel (calibração do norte). `biruta_adc` e `biruta_mv` são sempre a leitura bruta.

## Resposta esperada

| Código | Efeito na estação |
|---|---|
| 2xx (o corpo é ignorado) | lote confirmado, o cursor avança |
| qualquer outro código, ou falta de resposta em 15 s | o lote é mantido e reenviado depois |

## Medidas, convertidas e calculadas

| Tipo | Campos |
|---|---|
| Medidos | `dht_temp_c` (**temperatura do ar**, sensor do abrigo), `dht_umid_pct`, `bmp_pressao_hpa` (pressão local, sem redução ao nível do mar), `bmp_temp_c` (**interior da caixa**: só manutenção, não é temperatura do ar), `chuva_pulsos`, `anem_pulsos`, `biruta_adc`, `biruta_mv` |
| Convertidos pelos fatores dos sensores Ciclus | `chuva_mm` (0,25 mm por pulso, confirmado pelo usuário em 28/11/2026), `anem_hz`, `vento_kmh`, `biruta_graus` (8 direções) |

Os dados brutos sempre acompanham os convertidos. Se um fator mudar, o servidor pode recalcular o histórico.

Índices derivados, como ponto de orvalho e sensação térmica, ficam a cargo do servidor. A pressão ao nível do mar aparece no painel como valor calculado, mas o lote envia só o valor medido e os parâmetros do local. O mesmo vale para previsões e correções.

## Servidor

O servidor definitivo está em `backend/`. Ele recebe, guarda em SQLite, mostra a página completa e tem uma API de leitura. Veja [servidor.md](servidor.md).

O receptor simples `tests/receptor_envio/receptor.js`, que grava em CSV, continua disponível só para testes rápidos.
