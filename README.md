# Estação meteorológica

Projeto de uma estação própria e modular, com firmware C++ no ambiente Arduino para ESP32. A primeira etapa prepara o teste da comunicação serial por USB. O sketch fica em [firmware/teste_serial/teste_serial.ino](firmware/teste_serial/teste_serial.ino). As regras de desenvolvimento estão em [AGENTS.md](AGENTS.md).

O [escopo V1 integral](docs/escopo-v1.md) reúne o inventário detalhado, o mapa preliminar de sinais e os requisitos de montagem, firmware e plataforma. O [progresso atual](PROGRESSO.md) orienta a retomada do trabalho no Codex.

## Hardware adquirido

| Componente | Finalidade prevista |
| --- | --- |
| ESP32 DevKit V1 ESP-WROOM-32, 30 pinos, USB-C, CP2102 | Controle da estação e comunicação USB serial |
| Placa de expansão com bornes de 30 pinos | Conexões dos módulos |
| Kit meteorológico Ciclus com anemômetro, biruta, pluviômetro e DHT22 | Vento, chuva, temperatura e umidade |
| BMP280 | Pressão atmosférica e temperatura |
| ADS1115 | Conversão analógico-digital |
| DS3231 | Manutenção de data e hora |
| Módulo MicroSD SPI e cartão MicroSD de 16 GB | Armazenamento local |
| Mini UPS Knup KP-TC44 com saída de 5 V | Alimentação de reserva |
| Caixa IP65 e materiais de conexão | Acondicionamento e montagem |

## Etapas previstas

1. Validar a comunicação serial do ESP32.
2. Confirmar as características elétricas e testar cada sensor individualmente.
3. Integrar coleta contínua, data e hora pelo DS3231 e registros no MicroSD.
4. Transmitir os registros via Wi-Fi e recuperar os envios pendentes após falhas de conexão.
5. Desenvolver API, banco de dados e painel web responsivo.
6. Integrar previsões meteorológicas externas e aplicar correções estatísticas com dados locais.

## Ambiente Windows verificado em 27/11/2026

| Item | Resultado |
| --- | --- |
| Arduino IDE | Versão 2.3.11 instalada |
| Arduino CLI | Versão 1.6.0 incluída na IDE, disponível pelo caminho completo |
| Compilação e gravação | Arduino AVR Boards 1.8.8 e esp32:esp32 4.0.0 instalados. Sketch compilado para DOIT ESP32 DEVKIT V1. |
| Comunicação serial | A instalação inclui descoberta de portas e monitor serial. Após a segunda reinicialização, o Windows iniciou o driver do CP2102 e atribuiu a porta COM3. |

## Teste serial

Para repetir a compilação com o pacote ESP32 instalado, abra o sketch, selecione **DOIT ESP32 DEVKIT V1** e clique em **Verificar**. A compilação pode ser feita mesmo sem porta serial.

Para o teste físico, é necessário que o Windows associe o driver **Silicon Labs CP210x USB to UART Bridge VCP** ao dispositivo. Confira no Gerenciador de Dispositivos qual porta COM foi atribuída ao CP2102 e selecione essa porta na IDE.

**A gravação requer autorização explícita do responsável.** Após uma gravação autorizada, abra o Monitor Serial em **115200 baud**. O critério de sucesso é observar várias linhas consecutivas como `ESP32 ativo | tempo ligado (ms): 3000`, com o valor aumentando a cada segundo. O número indica tempo desde a inicialização. A mensagem inicial pode passar antes da abertura do monitor.

## Registro de decisões e alterações

Consulte [PROGRESSO.md](PROGRESSO.md) para o estado atual, histórico de etapas, resultados dos testes e validações de montagem.

| Data | Decisão e estado |
| --- | --- |
| 27/11/2026 | Criados a documentação e o sketch serial isolado. O teste usa somente o ESP32 e a interface USB integrada. Compilação para o alvo e teste físico pendentes. Nenhum firmware gravado nesta etapa. |
| 27/11/2026 | Pinagens, características elétricas e fatores de calibração dos módulos aguardam confirmação antes da integração. |



## Teste de temperatura e pressão do BMP280

O sketch firmware/teste_bmp280_leituras/teste_bmp280_leituras.ino usa Adafruit BMP280 Library 3.0.0, Adafruit Unified Sensor 1.1.15 e Adafruit BusIO 1.17.4. Alvo DOIT ESP32 DEVKIT V1, core ESP32 4.0.0, endereço I²C 0x76, SDA 21 e SCL 22. A montagem proposta e o histórico das verificações estão em PROGRESSO.md.

O teste transmite temperatura do chip em °C e pressão atmosférica local em hPa a cada dois segundos na serial a 115200 baud. A biblioteca usa os coeficientes gravados de fábrica. A referência de altitude e uma calibração local dependem de validação posterior. Para bancada, usar pelo menos um minuto de mensagens sucessivas sem falhas, verificando a plausibilidade dos valores. Medir precisão exige comparação com uma referência adequada.

Fonte da biblioteca e fórmulas de compensação disponíveis no [repositório Adafruit](https://github.com/adafruit/Adafruit_BMP280_Library) e na [ficha Bosch](https://www.bosch-sensortec.com/media/boschsensortec/downloads/datasheets/bst-bmp280-ds001.pdf).

## O que não está no repositório

- `backend/config.json`: senha (hash), chaves da estação e coordenadas. Use `backend/config.exemplo.json` como modelo e veja [docs/servidor.md](docs/servidor.md).
- `backend/dados/`: o banco SQLite, os backups e os registros do servidor.
- `launcher/painel.json`: configuração local do painel de status.
- `firmware/**/build/` e `firmware/binarios/*.bin`: arquivos de compilação, refeitos pelo Arduino IDE ou arduino-cli.
- `docs/ciclus/`: manuais e esquemas do fabricante, disponíveis na pasta oficial da Ciclus citada em [docs/escopo-v1.md](docs/escopo-v1.md).
