<div align="center">

# 🌦️ Estação Meteorológica ESP32

**Estação meteorológica rural feita em casa: sensores Ciclus num ESP32, registro local no MicroSD, servidor próprio no Windows e painel web com previsão.**

[![ESP32](https://img.shields.io/badge/ESP32-DevKit%20V1-E7352C?logo=espressif&logoColor=white)](firmware/coleta_integrada)
[![Arduino](https://img.shields.io/badge/Arduino-core%20esp32%204.0.0-00878F?logo=arduino&logoColor=white)](docs/manual-estacao.md#3-firmware)
[![Node.js](https://img.shields.io/badge/Node.js-22.5%2B-5FA04E?logo=nodedotjs&logoColor=white)](backend)
[![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)](backend/banco.js)
[![Sem dependências](https://img.shields.io/badge/npm-0%20depend%C3%AAncias-CB3837?logo=npm&logoColor=white)](backend)
[![Em operação](https://img.shields.io/badge/em%20opera%C3%A7%C3%A3o-desde%2030%2F11%2F2026-2EA44F)](PROGRESSO.md)

[**Ver ao vivo**](https://tempo.streamingpc.site) · [Manual](docs/manual-estacao.md) · [Servidor](docs/servidor.md) · [Progresso](PROGRESSO.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/imagens/painel-publico-escuro.png">
  <img alt="Painel público da estação: temperatura medida, umidade, vento, chuva, pressão e previsão das próximas horas e dias" src="docs/imagens/painel-publico.png">
</picture>

## ✨ O que ela faz

- 📡 **Mede a cada minuto** temperatura, umidade, pressão, vento (velocidade, rajada e direção) e chuva.
- 💾 **Não perde dados.** Cada registro vai primeiro para o cartão MicroSD com a hora do relógio DS3231; o envio ao servidor recupera o que ficou para trás depois de uma queda de Wi-Fi, sem repetir.
- 🌧️ **Pluviômetro à prova de ruído.** A basculada só conta se o contato ficar fechado por pelo menos 2 ms; picos elétricos são descartados e guardados para diagnóstico.
- 📱 **Painel próprio na estação.** Rede Wi-Fi da própria placa, página no celular sem internet, gráficos, CSV, ajustes e atualização do firmware pela página, com volta automática se a versão nova travar.
- 🖥️ **Servidor sem mensalidade.** Node.js com SQLite embutido, no PC de casa, publicado por túnel Cloudflare.
- 🔮 **Previsão ao lado da medição.** Previsão do [Open-Meteo](https://open-meteo.com) e a aba *Estação × modelo*, que compara o medido com o previsto para o mesmo local.
- 🔒 **Área privada.** Login com senha (hash scrypt), sessões revogáveis, diagnóstico da estação e do servidor e exportação dos dados.
- ☁️ **Backup automático** do banco para o Google Drive a cada 6 horas, com restauração em um comando.

## 🧭 Como funciona

```mermaid
flowchart TB
    subgraph Campo["🌾 Estação (caixa IP65)"]
        direction LR
        S["Sensores<br/>DHT22 · BMP280<br/>anemômetro · biruta<br/>pluviômetro"] --> E["ESP32<br/>coleta a cada minuto"]
        R["DS3231<br/>relógio"] --> E
        E --> SD[("MicroSD<br/>CSV por dia")]
    end
    E -- "Wi-Fi · HTTP<br/>envio com recuperação" --> API
    subgraph PC["🖥️ PC servidor (Windows)"]
        direction LR
        API["servidor.js<br/>Node.js"] --> DB[("SQLite")]
        DB -. "a cada 6 h" .-> GD["☁️ Google Drive"]
        OM["Open-Meteo"] --> API
    end
    API -- "túnel Cloudflare" --> W["🌐 Painel web<br/>público e privado"]
    E -. "rede própria" .-> C["📱 Celular no campo"]
```

<table>
  <tr>
    <td width="50%"><img alt="Histórico de 24 horas: temperatura, umidade, vento e chuva por hora" src="docs/imagens/historico.png"></td>
    <td width="50%"><img alt="Comparação entre a temperatura e a chuva medidas pela estação e as previstas pelo modelo" src="docs/imagens/estacao-x-modelo.png"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Histórico</b>: gráficos de 24 h a 1 ano e resumo por dia</sub></td>
    <td align="center"><sub><b>Estação × modelo</b>: erro e viés da previsão no local</sub></td>
  </tr>
</table>

## 🔧 Hardware adquirido

| Componente | Função |
| --- | --- |
| ESP32 DevKit V1 ESP-WROOM-32, 30 pinos, USB-C, CP2102 | Controle, Wi-Fi e painel |
| Placa de expansão com bornes de 30 pinos | Ligações parafusadas, sem solda nos sensores |
| Kit meteorológico Ciclus: anemômetro, biruta, pluviômetro (PL1) e DHT22 em abrigo | Vento, chuva, temperatura e umidade |
| BMP280 (I²C, 0x76) | Pressão atmosférica |
| DS3231 (I²C, 0x68) | Relógio com bateria |
| Módulo MicroSD SPI e cartão de 16 GB | Registro local |
| ADS1115 | Reserva para entradas analógicas (não usado até agora) |
| Mini UPS Knup KP-TC44, 5 V | Alimentação de reserva (a testar) |
| Caixa IP65, prensa-cabos e materiais de conexão | Instalação externa |

<details>
<summary><b>Ligações no ESP32</b> (confirmadas na montagem)</summary>

| Sinal | Borne (GPIO) | Observação |
| --- | --- | --- |
| Pulso do anemômetro | 25 | Pull-down interno, interrupção |
| Pulso do pluviômetro | 26 | Pull-down interno, contato confirmado por 2 ms |
| Biruta (resistiva, 8 posições) | 34 | ADC1, funciona com o Wi-Fi ligado |
| Dados do DHT22 | 4 | |
| I²C: BMP280 e DS3231 | 21 (SDA) · 22 (SCL) | |
| MicroSD (SPI) | 13 (CS) · 18 (SCK) · 19 (MISO) · 23 (MOSI) | |

Todos os sensores ficam em **3,3 V**. Cores dos fios, regras elétricas e montagem na caixa estão no [manual](docs/manual-estacao.md#2-ligações) e no [esquema](docs/esquema-ligacoes.svg).

</details>

## 📁 Estrutura

```text
firmware/
  coleta_integrada/   firmware da estação (coleta, cartão, painel, Wi-Fi, envio)
  teste_*/            um sketch de teste para cada sensor, usados na bancada
backend/              servidor Node.js: API, SQLite, previsão, login, backup
frontend/             painel web (HTML, CSS e JS puros, gráficos em canvas)
implantacao/          instaladores do servidor, do túnel e do backup no Windows
launcher/             janela de status do servidor para a área de trabalho
tests/                testes do servidor (node --test) e receptor de envio
docs/                 manual, guia do servidor, contrato da API, escopo e esquema
site-streamingpc/     página de links do domínio
```

## 🚀 Começando

<details>
<summary><b>Firmware da estação</b></summary>

1. Instale a Arduino IDE com o pacote **esp32 4.0.0** e as bibliotecas Adafruit BMP280 3.0.0, Adafruit Unified Sensor 1.1.15, Adafruit BusIO 1.17.4 e DHT sensor library 1.4.7.
2. Abra `firmware/coleta_integrada/coleta_integrada.ino`, escolha **DOIT ESP32 DEVKIT V1** e compile. Pela linha de comando:
   ```powershell
   arduino-cli compile --fqbn esp32:esp32:esp32doit-devkit-v1 firmware/coleta_integrada
   ```
3. Grave a primeira vez pelo USB (115200 baud). As próximas versões podem ser instaladas pela página da estação, em *Ajustes › Manutenção*.
4. Conecte-se à rede **Estacao-Meteo**, abra `http://192.168.4.1` e **troque a senha de fábrica** em *Ajustes*. Depois configure o Wi-Fi da casa e o endereço do servidor.

Detalhes, calibrações e origem de cada valor no [manual da estação](docs/manual-estacao.md).

</details>

<details>
<summary><b>Servidor e painel</b></summary>

Precisa só do **Node.js 22.5 ou mais novo**: não há `npm install`.

```powershell
copy backend\config.exemplo.json backend\config.json   # troque o token_estacao
node backend\definir-senha.js                           # cria o login da área privada
node backend\servidor.js                                # http://localhost:8787
```

No Windows, `implantacao\instalar-servidor.ps1` cria a tarefa que sobe o servidor com o sistema, `implantacao\instalar-tunel.ps1` publica pela Cloudflare e `implantacao\instalar-backup.ps1` liga o backup no Google Drive. Tudo explicado em [docs/servidor.md](docs/servidor.md); o formato do envio está em [docs/api-envio.md](docs/api-envio.md).

</details>

<details>
<summary><b>Testes</b></summary>

```powershell
node --test tests\servidor\servidor.test.js tests\servidor\backup.test.js
```

</details>

## 📊 Estado do projeto

Em operação no local definitivo desde **30/11/2026**. O painel separa o que é **medido** pela estação do que é **previsto** pelo modelo.

| Pronto | Em validação |
| --- | --- |
| Coleta de todos os sensores, registro no cartão e envio com recuperação | Mínimo de 2 ms do pluviômetro, na próxima chuva |
| Painel local, atualização pela página e volta automática | Autonomia e comutação da UPS |
| Servidor, painel público e privado, túnel e backup | Precisão do BMP280 e do DHT22 contra uma referência |
| Comparação estação × modelo | Calibração independente do vento e da chuva (hoje: valores do fabricante) |

O histórico completo, com cada teste, decisão e erro, está no [PROGRESSO.md](PROGRESSO.md). As regras de trabalho do projeto estão no [AGENTS.md](AGENTS.md) e o planejamento original no [escopo V1](docs/escopo-v1.md).

## 🙈 O que não está no repositório

- `backend/config.json`: senha (hash), chaves da estação e coordenadas. Use `backend/config.exemplo.json` como modelo.
- `backend/dados/`: o banco SQLite, os backups e os registros do servidor.
- `launcher/painel.json`: configuração local do painel de status.
- `firmware/**/build/` e `firmware/binarios/*.bin`: arquivos de compilação, refeitos pela Arduino IDE ou pelo arduino-cli.
- `docs/ciclus/`: manuais e esquemas do fabricante, disponíveis na pasta oficial da Ciclus citada no [escopo V1](docs/escopo-v1.md).

## 🙏 Créditos

- Sensores de vento, chuva e abrigo do **kit meteorológico Ciclus**; fatores de conversão e faixas da biruta vêm dos exemplos do fabricante.
- Previsão do tempo: [Open-Meteo](https://open-meteo.com) (CC BY 4.0).
- Bibliotecas [Adafruit BMP280](https://github.com/adafruit/Adafruit_BMP280_Library) e [DHT sensor library](https://github.com/adafruit/DHT-sensor-library).
