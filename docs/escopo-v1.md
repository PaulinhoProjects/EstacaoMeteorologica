# PROJETO — ESTAÇÃO METEOROLÓGICA PRÓPRIA V1.0

## 1. Contexto

Estou desenvolvendo uma estação meteorológica própria, modular, reparável, expansível e de arquitetura semiprofissional, para monitoramento meteorológico na minha propriedade rural.

Todo o projeto foi planejado em outra conversa do ChatGPT. A partir de agora, quero centralizar todo o desenvolvimento, montagem física, programação, testes e documentação exclusivamente no Codex.

Quero que você assuma a função de engenheiro eletrônico, desenvolvedor de firmware e desenvolvedor de software, orientando-me durante todas as etapas.

## 2. Hardware adquirido

Todos os componentes abaixo já foram comprados e recebidos, com exceção do mini UPS, que ainda está em transporte.

- Kit meteorológico Ciclus completo.
- Anemômetro Ciclus.
- Biruta eletrônica Ciclus.
- Pluviômetro automático Ciclus, com resolução anunciada de 0,25 mm.
- Sensor DHT22.
- Abrigo meteorológico Ciclus.
- ESP32 DevKit V1 ESP-WROOM-32, 30 pinos, USB-C, chip CP2102.
- Placa de expansão passiva com bornes de parafuso, específica para ESP32 de 30 pinos.
- Sensor barométrico BMP280.
- Conversor analógico digital ADS1115.
- Relógio RTC DS3231.
- Módulo leitor MicroSD SPI Keyes.
- Cartão MicroSD PKLK de 16 GB.
- Mini nobreak Knup KP-TC44, anunciado com 10.400 mAh, saída USB de 5 V.
- Caixa hermética cinza ABS IP65, 25 × 20 × 9 cm.
- Cabo manga de quatro vias, 10 metros.
- Kit de 400 resistores de valores variados, 1/4 W.
- Kit de 40 jumpers macho-fêmea.
- Dez prensa-cabos PG7.

Investimento estimado: aproximadamente R$ 1.465.

Também possuo ferro de solda, estanho, multímetro, furadeira, alicates, chaves e ferramentas necessárias para montagem.

Não quero comprar componentes adicionais, salvo se for demonstrada uma necessidade real durante os testes.

## 3. Estado atual do projeto

- Todos os componentes, exceto o nobreak, já chegaram.
- O computador utiliza Windows.
- Arduino IDE já foi baixado e instalado.
- O ESP32 foi encaixado corretamente na placa de expansão.
- A orientação e a correspondência visual dos pinos foram conferidas através de fotografias.
- O ESP32 está conectado ao computador através de USB-C.
- O LED vermelho está aceso.
- Ainda não há sensores conectados.
- Ainda não foi confirmado o primeiro teste de programação e comunicação serial.

Verifique o trabalho que já existe nesta sessão do Codex antes de criar ou modificar arquivos. Aproveite o que já foi desenvolvido.

## 4. Manuais do fabricante

Pasta oficial de manuais e desenhos técnicos da Ciclus:

https://drive.google.com/drive/folders/10yreWOvlFDdcuSSFa8-T1wdKiFimnKF8

Tente consultar os manuais. Caso não consiga acessar, solicite que eu baixe os arquivos e envie diretamente.

Não invente fatores de calibração, características elétricas, pinagens ou fórmulas dos instrumentos Ciclus.

Solicite fotografias dos componentes conforme necessário, uma etapa por vez.

## 5. Objetivos da estação

### Medições diretas

- Temperatura do ar.
- Umidade relativa.
- Pressão atmosférica.
- Precipitação em milímetros.
- Velocidade do vento.
- Direção do vento.

### Informações derivadas

- Temperaturas máxima, mínima e média.
- Amplitude térmica.
- Ponto de orvalho.
- Sensação térmica, quando aplicável.
- Déficit de pressão de vapor (VPD).
- Delta T para pulverização.
- Rajadas de vento.
- Intensidade da chuva.
- Acumulados de precipitação.
- Rosa dos ventos.
- Tendência barométrica.
- Indicadores de risco de geada.

## 6. Pinagem preliminar proposta

Esta pinagem foi planejada anteriormente, mas ainda deverá ser validada antes das ligações definitivas.

| Componente | Sinal | GPIO |
|---|---|---|
| BMP280 | SDA | 21 |
| BMP280 | SCL | 22 |
| DS3231 | SDA | 21 |
| DS3231 | SCL | 22 |
| ADS1115 | SDA | 21 |
| ADS1115 | SCL | 22 |
| DHT22 | DATA | 4 |
| Anemômetro | Pulso | 25 |
| Pluviômetro | Pulso | 26 |
| Biruta | Sinal analógico, se confirmado | A0 do ADS1115 |
| MicroSD | CS | 13 |
| MicroSD | SCK | 18 |
| MicroSD | MISO | 19 |
| MicroSD | MOSI | 23 |

O ESP32 utiliza lógica de 3,3 V.

Confirme a alimentação dos módulos, os resistores pull-up, os endereços I²C, as características dos sinais e a necessidade de divisores resistivos antes de energizar os componentes.

Verifique especialmente a compatibilidade do leitor MicroSD Keyes e o circuito de bateria do DS3231. Não permita que uma bateria CR2032 comum seja recarregada.

## 7. Requisitos do firmware

Desenvolver em C++ para Arduino ESP32, utilizando uma arquitetura modular e organizada.

O firmware deverá possuir:

- Coleta contínua de dados.
- Contagem confiável dos pulsos do pluviômetro e anemômetro.
- Tratamento de debounce.
- Calibração individual dos instrumentos.
- Identificação de leituras inválidas.
- Relógio de tempo real.
- Sincronização de horário por NTP.
- Armazenamento local no MicroSD.
- Comunicação Wi-Fi.
- Reconexão automática.
- Recuperação dos registros não transmitidos.
- Prevenção de registros duplicados.
- Tratamento de falhas.
- Watchdog, quando adequado.
- Configurações persistentes.
- Diagnóstico do funcionamento.

### Frequências iniciais propostas

- Contagem de chuva e vento: contínua.
- Direção do vento: a cada segundo.
- Temperatura, umidade e pressão: a cada 30 segundos.
- Consolidação e armazenamento: a cada minuto.
- Transmissão ao servidor: configurável.

As frequências poderão ser ajustadas após testes, sem comprometer a qualidade das medições.

## 8. Alimentação e continuidade operacional

A estação será alimentada pelo mini UPS Knup KP-TC44 através da saída USB de 5 V.

Não utilizaremos painel solar.

Na fazenda, as interrupções de energia geralmente duram entre 5 e 8 horas. Excepcionalmente, já ocorreu uma interrupção de 48 horas.

O consumo médio estimado da estação é de 100 a 200 mA a 5 V, mas deverá ser medido.

Quando faltar energia:

- A estação deverá continuar coletando dados enquanto houver bateria.
- Caso o roteador desligue, os registros deverão continuar sendo gravados no MicroSD.
- O ESP32 deverá reduzir as tentativas de conexão Wi-Fi para economizar energia.
- O DS3231 deverá preservar a referência de horário.
- Quando a internet retornar, os registros pendentes deverão ser sincronizados automaticamente.

Não utilizar Deep Sleep convencional sem garantir que os pulsos de chuva e vento continuem sendo registrados.

Realizar testes reais de autonomia e comutação do nobreak.

## 9. Plataforma meteorológica própria

Após o funcionamento do hardware, desenvolver uma plataforma web moderna, responsiva e acessível pelo computador e celular.

Funcionalidades planejadas:

- Dashboard em tempo real.
- Gráficos meteorológicos interativos.
- Histórico diário, mensal e anual.
- Estatísticas e extremos meteorológicos.
- Rosa dos ventos.
- Acumulados de precipitação.
- Alertas personalizados.
- Exportação de dados.
- Monitoramento do estado da estação.
- Identificação de falhas e períodos sem comunicação.
- API própria.
- Banco de dados.
- Possibilidade futura de conectar outras estações.

Podemos considerar inicialmente Python, FastAPI, SQLite e uma interface web moderna, mas avalie a arquitetura mais apropriada antes de implementar.

Priorize soluções gratuitas, abertas e sem mensalidade obrigatória.

## 10. Sistema de previsão meteorológica

Integrar dados de modelos meteorológicos externos, inicialmente através do Open-Meteo ou outra fonte apropriada.

Objetivos:

- Previsão horária.
- Previsão para até 15 dias, conforme disponibilidade dos modelos.
- Probabilidade e volume previsto de precipitação.
- Temperaturas previstas.
- Previsão de vento.
- Risco de geada.
- Informações úteis para atividades agrícolas.
- Comparação entre dados observados e previstos.
- Correção estatística das previsões com base no microclima local.
- Machine learning futuramente, quando houver histórico suficiente.

Não apresentar previsões de vários dias como se fossem produzidas exclusivamente pelos sensores locais.

Diferenciar claramente dados medidos, calculados, estimados e previstos.

## 11. Organização do projeto

Manter uma estrutura organizada, preferencialmente contendo:

- firmware/
- backend/
- frontend/
- docs/
- tests/
- README.md
- AGENTS.md
- PROGRESSO.md

Aproveite a estrutura existente, se já houver.

Documentar permanentemente:

- Hardware adquirido.
- Pinagens confirmadas.
- Esquemas elétricos.
- Manuais técnicos.
- Fatores de calibração.
- Decisões de arquitetura.
- Resultados dos testes.
- Erros encontrados e soluções.
- Progresso e próximas etapas.

## 12. Sequência de desenvolvimento

1. Verificar reconhecimento USB e porta COM.
2. Configurar suporte ao ESP32 no Arduino IDE ou ferramenta equivalente.
3. Compilar e gravar firmware básico de teste.
4. Testar comunicação serial.
5. Conectar e testar BMP280.
6. Conectar e testar DS3231.
7. Conectar e testar MicroSD.
8. Conectar e testar DHT22.
9. Conectar e calibrar pluviômetro.
10. Conectar e calibrar anemômetro.
11. Conectar e testar biruta e ADS1115, se necessário.
12. Integrar todos os sensores.
13. Implementar armazenamento e transmissão Wi-Fi.
14. Testar falhas de energia e internet.
15. Organizar a montagem definitiva na caixa IP65.
16. Instalar os instrumentos externamente.
17. Desenvolver a plataforma meteorológica.
18. Integrar modelos externos de previsão.
19. Validar a qualidade dos dados coletados.

## 13. Regras de trabalho

- Trabalhe comigo de forma incremental.
- Oriente também a montagem física, não apenas a programação.
- Solicite fotos quando precisar confirmar um componente.
- Explique exatamente onde devo conectar cada fio.
- Forneça diagramas de ligação quando necessário.
- Não presuma que os sensores foram conectados corretamente sem validação.
- Não avance para outro sensor antes de concluir o teste atual.
- Utilize as ferramentas locais para criar, editar, compilar e testar os códigos.
- Solicite autorização antes de gravar firmware no ESP32.
- Evite me pedir para copiar códigos manualmente quando puder editar os arquivos diretamente.
- Não complique o projeto com compras ou funcionalidades desnecessárias.
- Priorize estabilidade, confiabilidade, precisão e facilidade de manutenção.
- Seja transparente sobre limitações e incertezas.

## 14. Próxima ação imediata

Analise o estado atual dos arquivos e ferramentas disponíveis no computador.

Registre todo este contexto na documentação do projeto, especialmente no AGENTS.md.

Em seguida, ajude-me a concluir o primeiro teste de programação do ESP32 que já está conectado ao computador.

A partir deste momento, você será meu assistente principal durante toda a construção e desenvolvimento da estação meteorológica. Vamos prosseguir exatamente de onde paramos, sem reiniciar o planejamento nem duplicar trabalho.