# Manual da estação meteorológica

Versão de 28/11/2026. Este manual descreve a estação como ela está ao fim dos testes de bancada, antes da montagem na caixa externa. Ele serve para montar, conferir, operar e fazer manutenção. O histórico detalhado de cada teste está em [PROGRESSO.md](../PROGRESSO.md).

Arquivos relacionados:

- Esquema de ligações: [esquema-ligacoes.svg](esquema-ligacoes.svg)
- Firmware em uso: [firmware/coleta_integrada](../firmware/coleta_integrada/)
- Diagrama do manual Ciclus (anemômetro e biruta): [ciclus/esquema-anemometro-biruta-manual.png](ciclus/esquema-anemometro-biruta-manual.png)
- Programas e esquemas do fabricante: [ciclus/sensores-avulsos](ciclus/sensores-avulsos/)

![Esquema de ligações](esquema-ligacoes.svg)

---

## 1. Análise do progresso

### O que está pronto e testado na bancada

| Parte | Situação | Observação |
| --- | --- | --- |
| ESP32 DevKit V1 + expansão | Funcionando | COM3 no PC, gravação a 115200 baud |
| BMP280 (pressão) | Funcionando | 0x76; precisão ainda não comparada com referência |
| DS3231 (relógio) | Funcionando, com ressalva | Perdeu a hora uma vez (voltou a 2000-01-01, OSF=1). Foi acertado em 28/11 às 16:30 UTC. Retenção sem energia ainda não testada |
| MicroSD | Funcionando | Grava um CSV por dia e fecha o arquivo a cada registro |
| DHT22 (no abrigo) | Funcionando | Sem resistor externo; reavaliar com o cabo instalado |
| Pluviômetro | Funcionando | 6 viradas resultaram em 6 pulsos; 0,25 mm por pulso (valor do fabricante) |
| Anemômetro | Funcionando | Pulsos contados; velocidade pela fórmula do fabricante |
| Biruta | Funcionando | Faixas de ADC do fabricante batem com as leituras de bancada |
| Coleta integrada | Funcionando | Um registro por minuto, com estado de falha por registro |
| Painel Wi-Fi local | Funcionando | Rede própria, página no celular, gráficos, CSV, ajustes |
| Coleta robusta (etapa 1) | Gravada | Na captura de 8 min, todas as janelas tiveram 60 s. Três linhas (18:00 a 18:02 UTC) não apareceram na captura da serial, e a janela de 60 s do registro seguinte indica que foram gravadas. Conferir no cartão |

### O que ainda não foi validado

- **Calibrações independentes:** velocidade do vento (fórmula do fabricante, 30,77 × pulsos/min ÷ 1000 × 3,6 km/h), volume do pluviômetro (0,25 mm/pulso) e direção. O usuário decidiu adotar os parâmetros da Ciclus. Os dados brutos continuam no CSV, então dá para recalcular se a calibração mudar.
- **Pulsos por volta do anemômetro:** um teste deu 20 pulsos para 10 voltas e outro deu 14. A fórmula usada não depende desse valor.
- **Relógio:** retenção sem alimentação e circuito de carga do módulo. Com o módulo alimentado em 3,3 V, a carga sobre a CR2032 é desprezível.
- **Alimentação:** a UPS Knup ainda não foi testada (comutação, autonomia e consumo).
- **Montagem externa:** caixa, cabos longos instalados, alinhamento definitivo do Norte da biruta.
- **Precisão:** BMP280 e DHT22 não foram comparados com instrumento de referência. Na bancada, o BMP280 mede cerca de 1 °C acima do DHT22, provavelmente pelo calor da placa.

### Próximas etapas do roteiro

1. Montagem na caixa e reteste completo (seções 4 e 5 deste manual).
2. Wi-Fi da casa ao mesmo tempo que a rede própria, hora pela internet (NTP) e endereço `estacao.local`.
3. API e banco no PC servidor (Windows) e envio dos registros pela rede local, sem duplicar.
4. Site público no PC, através do túnel Cloudflare.
5. Testes de queda de energia e de internet com a UPS.

---

## 2. Ligações

Todas as ligações abaixo foram confirmadas pelo usuário em 27–28/11/2026. Na placa de expansão, "borne N" é o borne marcado com o número do GPIO.

| Origem | Fio ou pino | Destino no ESP32 | Função |
| --- | --- | --- | --- |
| Cabo anemômetro + biruta | Vermelho | 3V3 | Alimentação do contato do anemômetro |
| Cabo anemômetro + biruta | Preto | Borne 25 | Pulso do anemômetro (sem polaridade) |
| Cabo anemômetro + biruta | Verde | 3V3 | Alimentação da biruta |
| Cabo anemômetro + biruta | Amarelo | Borne 34 | Sinal da biruta (ADC1) |
| Cabo anemômetro + biruta | Malha | GND | Blindagem |
| Cabo do abrigo | Vermelho | 3V3 | DHT22 e pluviômetro |
| Cabo do abrigo | Preto | GND | DHT22 |
| Cabo do abrigo | Amarelo | Borne 4 | Dados do DHT22 |
| Cabo do abrigo | Verde | Borne 26 | Pulso do pluviômetro |
| BMP280 | VCC / GND | 3V3 / GND | Alimentação |
| BMP280 | SDA / SCL | Borne 21 / 22 | I²C |
| BMP280 | CSB / SDO | 3V3 / GND | Modo I²C e endereço 0x76 |
| DS3231 | VCC / GND | 3V3 / GND | Alimentação |
| DS3231 | SDA / SCL | Borne 21 / 22 | I²C (compartilhado) |
| MicroSD | 3V3 / GND | 3V3 / GND | Alimentação |
| MicroSD | CS / SCK / MISO / MOSI | Borne 13 / 18 / 19 / 23 | SPI |
| UPS 5 V (preliminar) | Cabo USB-C | Conector USB-C | Alimentação da placa |

### Cores dos fios em cada borne (montagem de bancada)

Cores informadas pelo usuário em 28/11/2026, antes da desmontagem, para ajudar a remontar. Elas são dos **fios que chegam ao borne**: cabos externos do kit Ciclus ou jumpers dos módulos.

| Borne | Cor no borne | Vem de | Função |
| --- | --- | --- | --- |
| D34 | Amarelo | Cabo anemômetro + biruta (amarelo) | Sinal da biruta |
| D25 | Preto | Cabo anemômetro + biruta (preto) | Pulso do anemômetro |
| D26 | Verde | Cabo do abrigo (verde) | Pulso do pluviômetro |
| D4 | Amarelo | Cabo do abrigo (amarelo) | Dados do DHT22 |
| D13 | Laranja | MicroSD, pino CS | SPI |
| D23 | Branco | MicroSD, pino MOSI | SPI |
| D19 | Marrom | MicroSD, pino MISO | SPI |
| D18 | Amarelo | MicroSD, pino SCK | SPI |
| D22 | 2 amarelos | BMP280 SCL e DS3231 SCL | I²C, relógio |
| D21 | 1 verde e 1 laranja | BMP280 SDA e DS3231 SDA | I²C, dados |
| GND | Preto | Terras (seção acima) | Terra |
| 3V3 | Vermelho | Alimentações (seção acima) | 3,3 V |

Pontos que as cores não esclarecem sozinhas:

- **D22 e D21:** não foi registrado qual fio vai para o BMP280 e qual vai para o DS3231. Como os dois módulos ficam em paralelo, trocar entre eles não muda nada. Só **não troque SDA (21) com SCL (22)**: do lado do módulo, cada fio precisa sair do pino de mesmo nome.
- **Amarelo repetido em D34, D18, D4 e D22:** etiquete as pontas antes de soltar, por exemplo "18-SCK" e "4-DHT".
- **GND e 3V3:** confira quantos fios entram em cada borne e de onde vêm, comparando com as listas da seção acima (7 fios em 3V3 e 6 em GND, somando cabos e módulos).

Regras elétricas:

- **Todos os sensores ficam em 3,3 V.** Nenhum fio de sensor vai em 5 V ou VIN, porque os pinos do ESP32 suportam só 3,3 V.
- A biruta usa o **borne 34**, que é do ADC1. Os ADC2 não funcionam com o Wi-Fi ligado.
- O pluviômetro e o anemômetro usam o **pull-down interno**. O pino fica em LOW e sobe para 3,3 V quando o contato fecha.
- O DHT22 funcionou na bancada **sem resistor externo**. Se aparecerem falhas de leitura com o cabo instalado, adicione 10 kΩ entre o amarelo (borne 4) e 3V3.
- A **malha** do cabo do anemômetro vai ao GND só do lado do ESP32.
- O 3V3 recebe 7 fios e o GND recebe 6. Use os bornes de 3V3/GND da expansão. Se faltarem bornes, use uma barra de distribuição (por exemplo, conectores de alavanca). Nunca torça vários fios num borne só.

---

## 3. Firmware

### Onde está e o que faz

`firmware/coleta_integrada/` tem estes arquivos:

| Arquivo | Conteúdo |
| --- | --- |
| `coleta_integrada.ino` | Pinos, interrupções dos pulsos, sensores, relógio, cartão, registro por minuto e tarefa de coleta |
| `painel.ino` | Servidor da página, histórico, CSV e ajustes (nome, Wi-Fi da casa, servidor, hora) |
| `rede.ino` | Rede própria da estação, conexão ao Wi-Fi da casa, `estacao.local` (mDNS) e hora pela internet (NTP) |
| `envio.ino` | Envio dos registros do cartão ao servidor, sem perda e sem repetidos (contrato em [api-envio.md](api-envio.md)) |
| `compartilhado.h` | Ajustes e estados usados por mais de um arquivo |
| `pagina.h` | Página do painel (HTML, CSS e JavaScript embutidos, sem internet) |

Funcionamento:

- A **tarefa de coleta** roda separada do painel. A cada 250 ms ela lê o relógio, a cada 5 s atualiza as leituras ao vivo e grava um registro **a cada virada de minuto**. Se atrasar, grava o minuto assim mesmo, e um registro pode cobrir uma janela maior que 60 s.
- Os pulsos de chuva e vento são contados por **interrupção** e nunca se perdem enquanto a placa estiver ligada. Eles **zeram quando a placa reinicia**.
- **Confirmação do pulso de chuva (firmware 2026.12.01a):** a basculada só conta quando o contato fica fechado por pelo menos 2 ms e depois abre. Picos elétricos curtos são descartados e aparecem em "Pulsos de chuva rejeitados", com a hora do último. O painel mostra também quanto tempo o contato ficou fechado na última basculada válida e na menor delas.
- O cartão é usado pela coleta e pelo painel, mas nunca pelos dois ao mesmo tempo.

Parâmetros que podem mudar (início de `coleta_integrada.ino`):

| Constante | Valor | Origem |
| --- | --- | --- |
| `DEBOUNCE_PLUVIOMETRO_US` | 250000 (250 ms) | Teste de bancada |
| `CHUVA_FECHADO_MIN_US` | 2000 (2 ms) | Desde o firmware 2026.12.01a. Contato fechado por menos tempo é descartado como ruído. Valor inicial, a validar na bancada |
| `CHUVA_REPIQUE_US` | 20000 (20 ms) | Repiques do contato dentro desse tempo contam como um só fechamento |
| `DEBOUNCE_ANEMOMETRO_US` | 3000 (3 ms) | Exemplo do fabricante |
| `MM_POR_PULSO` | 0,25 | Fabricante (modelo PL1), confirmado pelo usuário em 28/11/2026 |
| `FATOR_VENTO` | 30,77 | Exemplo ESP32 do fabricante |
| `direcaoCiclus()` | Faixas de ADC | Exemplo ESP32 do fabricante |
| `INTERVALO_REGISTRO_S` | 60 | Projeto |

No `rede.ino`, `PAINEL_SSID` e `PAINEL_SENHA` definem a rede própria e `NOME_HOST` define o endereço `estacao.local`. **Troque a senha provisória antes da instalação definitiva.**

### Ambiente para compilar e gravar

- Windows, Arduino IDE 2.3.11 (Arduino CLI 1.6.0 embutida).
- Placa: **DOIT ESP32 DEVKIT V1**, pacote `esp32:esp32` versão 4.0.0.
- Bibliotecas: Adafruit BMP280 3.0.0, Adafruit Unified Sensor 1.1.15, Adafruit BusIO 1.17.4, DHT sensor library 1.4.7.
- Velocidade de gravação: **115200**. A gravação a 921600 falhou nesta placa.

- **Partições:** desde 29/11/2026 o firmware usa a tabela `partitions.csv` da pasta do sketch, igual à "Minimal SPIFFS". Ela tem dois espaços de 1,9 MB para o programa, o que permite atualizar pela página. A placa DOIT não tem esse menu na IDE: na linha de comando, o tamanho máximo vai no comando abaixo; na IDE, escolha a placa **ESP32 Dev Module** com *Partition Scheme* "Minimal SPIFFS".

Pela IDE: abra `coleta_integrada.ino`, escolha a placa e a porta, ajuste *Upload Speed* para 115200 e clique em Carregar.

Pela linha de comando:

```powershell
$cli = "$env:LOCALAPPDATA\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
```

```powershell
& $cli compile --fqbn esp32:esp32:esp32doit-devkit-v1 --build-property upload.maximum_size=1966080 --build-path "$env:TEMP\build_coleta" "D:\EstacaoMeteorologica\firmware\coleta_integrada"
```

```powershell
& $cli upload -p COM3 --fqbn esp32:esp32:esp32doit-devkit-v1 --board-options UploadSpeed=115200 --input-dir "$env:TEMP\build_coleta"
```

O `upload` não recompila. Compile sempre antes de gravar.

Depois da primeira gravação por USB, as versões seguintes podem ser instaladas **pela página**, em Ajustes › Manutenção, com o arquivo `.bin`. O `.bin` de cada versão fica em `firmware/binarios/`.

### Acertar o relógio

O relógio guarda **UTC**. Há três formas de acertá-lo, da mais simples para a mais trabalhosa:

- **Automática:** com o Wi-Fi da casa configurado e internet, a estação consulta a hora (NTP) ao conectar e a cada hora. Ela corrige o DS3231 quando a diferença chega a 2 s ou quando o relógio parou.
- **Pelo celular:** no painel, em Ajustes › Relógio, use o botão "Atualizar hora". O celular deve estar com data e hora automáticas.
- **Pela serial,** como abaixo:

1. Grave `firmware/teste_ds3231`.
2. Abra o Monitor Serial a 115200, com fim de linha "Nova linha".
3. Envie `AJUSTAR <segundos Unix UTC>`, por exemplo o valor de `[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()` no PowerShell.
4. Confira se aparece `OSF: 0` e se a hora avança.
5. Grave de novo o `coleta_integrada`.

Se o relógio perder a hora depois de ficar desligado, a bateria CR2032 do DS3231 está fraca ou com mau contato. Meça a tensão: abaixo de 2,8 V, troque a bateria.

---

## 4. Operação

### Painel no celular

1. Conecte na rede **`Estacao-Meteo`**. A senha de fábrica é `estacao2026`. Troque-a antes de instalar, em Ajustes › Acesso.
2. Abra **`http://192.168.4.1/`**. O celular pode avisar que a rede está sem internet: mantenha a conexão.
3. A página abre na **visão pública**, limpa, para quem só quer ver o tempo. Ela mostra:
   - as leituras ao vivo, que atualizam a cada ~5 s;
   - mínimas, máximas e totais do dia;
   - o quadro **Estação** (firmware 2026.12.03a): envio ao servidor e há quanto tempo foi o último, sinal do Wi-Fi, internet (hora sincronizada pela internet nas últimas 3 h), tempo ligada e cartão;
   - gráficos de 1, 6 e 24 h;
   - o CSV do dia.

   O botão ◐ alterna o tema entre automático (segue o aparelho), claro e escuro. A escolha fica guardada no aparelho.

   Só aparecem valores medidos. A exceção é a pressão ao nível do mar, calculada a partir da altitude informada e identificada como calculada. Índices derivados e previsões ficam a cargo do servidor.
4. A engrenagem **⚙** abre a **configuração**, que pede a senha da estação uma vez por sessão do navegador. Ela tem quatro partes:
   - **Estado:** funcionamento e conexões.
   - **Parâmetros:** leituras e calibrações (pressão lida, ajuste, altitude, ADC e correção da biruta, basculadas) e dados do sistema e do envio.
   - **Ajustes:** pressão e altitude, biruta, Wi-Fi local, servidor, relógio e nome.
   - **Manutenção:** senha e firmware.

   Tudo fica guardado na placa. "Sair" fecha a configuração.

### Pressão atmosférica

Em Configuração › Ajustes › Pressão atmosférica:

- **Altitude do local:** metros acima do nível do mar no ponto da estação. Obtenha no GPS do celular, no Google Earth ou na carta topográfica. Com ela, a página mostra a pressão ao nível do mar, comparável à de aeroportos e previsões. Cada 10 m de erro na altitude dá cerca de 1,2 hPa de erro.
- **Ajuste do sensor (opcional):** compare, num dia de tempo estável, a pressão ao nível do mar da estação com a de uma referência confiável próxima, como o METAR do aeroporto mais próximo. Informe a diferença (referência − estação), de −20 a +20 hPa.
- O cartão e o servidor recebem sempre a pressão lida, sem ajuste. O lote de envio leva a altitude e o ajuste, então o servidor pode recalcular o histórico.

### Em campo, sem PC

| Situação | O que fazer |
|---|---|
| Alinhar a biruta na instalação | Em Ajustes › Biruta, vire a biruta para o norte, espere 5 s e toque em "Está apontando para o norte". Depois aponte para o leste. Se aparecer Oeste, marque "Sentido de giro invertido". |
| Trocar a senha | Ajustes › Acesso. A senha vale para a rede Estacao-Meteo e para os ajustes. |
| Esqueceu a senha | Segure o botão **BOOT** da placa por 10 s. A senha volta a `estacao2026` e a placa reinicia. Wi-Fi, servidor e histórico são mantidos. |
| Instalar uma versão nova do firmware | Em Ajustes › Manutenção › Atualizar firmware, envie o `.bin`. A coleta continua durante o envio. Se a versão nova travar nos 2 primeiros minutos, a placa volta sozinha para a anterior. |
| Estação travou | Nada a fazer. O vigia reinicia a placa quando a coleta, a página ou o envio ficam 90 s sem responder. O motivo do último reinício aparece em Funcionamento. |
| DS3231 com defeito | Com Wi-Fi e internet, a estação continua registrando com a hora da internet. Esses registros saem com o bit 16 no estado. |
| Reiniciar | Ajustes › Manutenção › Reiniciar estação. |

### Na rede local (casa ou fazenda)

1. Em Ajustes › Wi-Fi local:
   - toque em **Buscar redes** e escolha a rede;
   - digite a senha;
   - toque em **Salvar e conectar**.

   A rede própria da estação continua ativa, mas pode cair alguns segundos durante a conexão.
2. Em **Conexões** aparecem o IP recebido e o endereço **`http://estacao.local`**. Ele funciona no Windows e no iPhone. Em alguns Android, `.local` não abre: use o IP, ou reserve um IP fixo para a estação no roteador.
3. Se a rede da casa cair, a estação tenta reconectar após 30 s, 1 min, 2 min, 4 min e depois a cada 5 min. As tentativas são espaçadas para não atrapalhar quem está usando a rede própria.
4. Em Ajustes › Servidor, informe o endereço e o token do sistema que recebe os dados. O endereço pode ser `http://`, na rede local, ou `https://`, na internet. O contrato está em [api-envio.md](api-envio.md).
5. O envio começa pelo registro mais antigo do cartão. Ele nunca apaga nada do cartão.

### Arquivos no cartão

- Um arquivo por dia **UTC**: `V2AAMMDD.CSV`, por exemplo `V261128.CSV`. Em Brasília, o dia do arquivo vira às 21:00.
- `V2SEMRTC.CSV` recebe os registros feitos sem relógio válido.
- `20261128.CSV` e `SEMRTC.CSV` são arquivos de teste do formato antigo e podem ser arquivados.

Colunas:

| Coluna | Tipo | Significado |
| --- | --- | --- |
| `utc` | — | Início do minuto do registro, em UTC |
| `janela_s` | — | Duração coberta pelo registro (normal: 60) |
| `estado` | — | Bits em hexadecimal (tabela abaixo) |
| `bmp_temp_c`, `bmp_pressao_hpa` | medido | Temperatura interna da caixa (só manutenção; a temperatura do ar é a do DHT22) e pressão local do BMP280 |
| `dht_temp_c`, `dht_umid_pct` | medido | Temperatura e umidade do ar, no abrigo |
| `chuva_pulsos` | medido | Pulsos do pluviômetro na janela |
| `chuva_pulsos_desde_boot` | medido | Total desde que a placa ligou |
| `chuva_mm` | calculado | `chuva_pulsos × 0,25` |
| `anem_pulsos`, `anem_hz` | medido / calculado | Pulsos do anemômetro e frequência média |
| `vento_kmh` | calculado | Fórmula do fabricante |
| `biruta_adc`, `biruta_mv` | medido | Leitura bruta da biruta no fim da janela |
| `biruta_graus` | calculado | Direção de onde vem o vento (0 = N, sentido horário) |
| `uptime_s` | — | Segundos desde que a placa ligou |

Bits de `estado`:

| Bit | Significado |
| --- | --- |
| 01 | Relógio sem resposta (horário do registro não confiável) |
| 02 | Relógio com OSF=1 (parou em algum momento; conferir a hora) |
| 04 | BMP280 sem leitura |
| 08 | DHT22 sem leitura |
| 20 | Janela parcial (primeiro registro depois de ligar) |

Campo vazio = medição que falhou naquele minuto.

---

## 5. Montagem na caixa externa

### Antes de desmontar

1. **Fotografe** a bancada de cima e cada borne de perto.
2. **Identifique cada fio** dos dois cabos externos com etiqueta ou anilha (por exemplo, "A-VM 3V3", "A-PT 25"), conforme a tabela da seção 2.
3. Desligue o USB antes de soltar qualquer fio.
4. Confira se a **CR2032** está firme no suporte. O relógio já perdeu a hora uma vez, e a caixa vai dificultar o acesso.
5. Se possível, **copie o cartão** para o PC antes de mexer.

### Disposição dentro da caixa

- Fixe a placa de expansão numa base (chapa de acrílico, MDF selado ou trilho) com **espaçadores**, nunca colada direto na parede da caixa.
- Deixe o **USB-C acessível** para gravação e manutenção, e o **cartão MicroSD removível** sem desmontar nada.
- Mantenha os fios de I²C (BMP280 e DS3231) **curtos**, de preferência com menos de 30 cm.
- Afaste os fios de alimentação e os cabos dos sensores da **antena do ESP32**, a ponta da placa com o desenho em zigue-zague. Use caixa plástica, nunca metálica.
- Separe o lado de alimentação (UPS, cabo USB) do lado de sinais.

### Pressão, umidade e calor

- O **BMP280 precisa sentir a pressão do ar de fora**. Numa caixa totalmente fechada, a pressão interna varia com a temperatura e a leitura fica errada. Instale um **respiro com membrana** (bujão de respiro para caixa elétrica) ou, no mínimo, um furo pequeno virado para baixo e protegido com tela. O respiro também reduz a condensação.
- **Respiro caseiro, sem comprar nada:**
  1. Faça **um furo de 2 a 3 mm na face de baixo**, no ponto mais baixo da caixa e longe dos prensa-cabos. Nunca faça na tampa nem nas laterais. Virado para baixo, a chuva não entra, e a água de condensação escorre por ele.
  2. Cubra o furo **por dentro** com um pedaço de **meia-calça de náilon** ou **tela de mosquiteiro** velha, dobrada em duas camadas. Prenda com cola quente ou silicone em toda a volta, sem tapar o centro. Isso barra formigas, vespas e poeira.
  3. Se sobrar um prensa-cabo, use-o como respiro. Passe por ele um pedaço curto de tubo vazio, como o corpo de uma caneta esferográfica, apontando para baixo, e tampe a ponta de dentro com a mesma tela. O tubo funciona como labirinto contra respingos.
  4. Por dentro, deixe o furo **livre de fios e módulos** logo acima, para que um eventual pingo não caia em cima de nada.
  5. Na manutenção, confira se o furo não entupiu com teia, barro ou ninho de inseto.
  Com respiro, a sílica gel satura mais rápido: confira e troque com mais frequência no início.
- A temperatura do BMP280 será a **temperatura dentro da caixa**. A temperatura do ar vem do **DHT22 no abrigo**.
- Coloque um **sachê de sílica gel** dentro da caixa e troque-o na manutenção.
- Se possível, deixe a caixa **na sombra** ou proteja-a do sol direto.

### Cabos e prensa-cabos

- Passe cada cabo externo por um **prensa-cabo do diâmetro certo** e aperte até vedar sem esmagar o cabo.
- Instale os prensa-cabos **na face de baixo** da caixa.
- Faça uma **pingadeira**: uma curva do cabo abaixo da caixa, para a água escorrer e não entrar.
- Deixe uma **folga** de cabo dentro da caixa para manutenção, presa com abraçadeira para não puxar os bornes.

### Pontas de fio, bornes e solda

- **Nos bornes de parafuso, prefira ponteiras (terminais tubulares) crimpadas a estanhar a ponta.** A solda acomoda sob o aperto do parafuso e, com a variação de temperatura do ambiente externo, o contato tende a afrouxar com o tempo. Se não houver ponteira, use o fio desencapado e torcido e **reaperte** depois de alguns dias.
- **Solde** onde não há borne:
  - fios ligados direto nos pinos dos módulos (BMP280, DS3231, MicroSD), em vez de jumpers de encaixe, que afrouxam com vibração e umidade;
  - emendas, se forem inevitáveis, com termorretrátil.
- Depois de soldar, **confira continuidade** com o multímetro e verifique se não há curto entre pinos vizinhos.
- Fixe os módulos com parafuso, espaçador ou suporte. A cola quente serve para travar fios, não para segurar o peso do módulo.

### Sensores externos

- **Biruta:** alinhe a marca do Norte com o Norte verdadeiro no local definitivo. Teste com o painel: aponte a biruta para o Norte e confira se aparece 0°/N.
- **Pluviômetro:** nivelado, longe de beirais, árvores e paredes, com a boca livre.
- **Anemômetro:** o mais alto e desobstruído possível.
- **Abrigo do DHT22:** à sombra natural se possível, ventilado, longe de paredes que esquentam.

---

## 6. Reteste depois da montagem

Faça antes de fechar a tampa, com o USB do PC ligado e o Monitor Serial a 115200:

1. **Partida:** a serial deve mostrar `BMP280: ok | MicroSD: ok | RTC: <data> UTC` e `Painel: rede "Estacao-Meteo"`. Confira se a data e a hora UTC estão certas.
2. **Registros:** espere 3 minutos. Deve sair uma linha `[SD ok]` por minuto, com `janela_s` de 60 e `estado` 00 (o primeiro pode ser 20).
3. **Pluviômetro:** vire a báscula 4 vezes devagar. O painel deve mostrar +1,00 mm.
4. **Anemômetro:** gire os canecos. O vento deve subir no painel.
5. **Biruta:** aponte para N, L, S e O. O painel deve mostrar 0°, 90°, 180° e 270°.
6. **DHT22:** temperatura e umidade sem falhas durante alguns minutos (sem o bit 08 no `estado`).
7. **Painel:** abra no celular, a partir do local de instalação, para confirmar o alcance do Wi-Fi da estação.
8. **Cartão:** retire o cartão, confira o CSV do dia no PC e devolva-o.
9. **Energia:** desligue a alimentação por alguns minutos, religue e confira se a hora continua certa (sem o bit 02).

Feche a tampa só depois que tudo passar. Anote a data e o resultado no `PROGRESSO.md`.

---

## 7. Manutenção periódica

| Frequência | Tarefa |
| --- | --- |
| Mensal | Limpar o funil e a báscula do pluviômetro (folhas, insetos, poeira) |
| Mensal | Conferir no painel se todos os componentes estão em verde e se não há `falhas de gravação` |
| Trimestral | Copiar os CSV do cartão para o PC (enquanto o envio automático não existir) |
| Trimestral | Trocar a sílica gel; olhar se há umidade ou oxidação dentro da caixa; desobstruir o respiro |
| Semestral | Reapertar os bornes; conferir prensa-cabos e vedação da tampa |
| Semestral | Conferir giro livre do anemômetro e da biruta; conferir o alinhamento do Norte |
| A cada 2–3 anos | Trocar a CR2032 do relógio e acertar a hora em seguida |

---

## 8. Diagnóstico de falhas

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| `RTC: FALHA` ou registros em `V2SEMRTC.CSV` | Hora inválida (por exemplo, ano 2000) ou relógio sem resposta | Gravar `teste_ds3231`, ver a leitura bruta, conferir a bateria e acertar com `AJUSTAR` |
| Bit 02 no `estado` | O relógio parou em algum momento (bateria fraca ou mal encaixada) | Trocar ou reencaixar a CR2032 e acertar a hora |
| `SD FALHA` ou "Cartão com falha" | Cartão solto, cheio, corrompido ou mal conectado | Desligar, reencaixar, testar o cartão no PC (FAT32), conferir CS13/18/19/23 |
| Bit 04 (BMP280) | Fio do I²C solto ou endereço errado | Conferir SDA21/SCL22, CSB em 3V3 e SDO em GND |
| Bit 08 (DHT22) | Contato, umidade no conector ou cabo longo | Conferir o amarelo no borne 4; se persistir, adicionar 10 kΩ entre o amarelo e 3V3 |
| Chuva contando sozinha | Ruído no fio verde, mau contato ou umidade | Ver "Pulsos de chuva rejeitados" no painel: se sobem sem chuva, há ruído e o firmware já os descarta. Se aparecem basculadas válidas sem chuva, conferir a duração do contato, o borne 26, a vedação e a báscula. Melhoria possível de ligação, a validar antes: resistor de 10 kΩ do borne 26 ao GND e capacitor de 100 nF em paralelo |
| Vento sempre 0 | Fio preto solto ou contato do anemômetro | Conferir o borne 25 e o vermelho em 3V3; girar e ver os pulsos no painel |
| Direção fixa ou errada | Fio amarelo/verde/malha ou Norte desalinhado | Conferir os bornes 34, 3V3 e GND; refazer o alinhamento |
| Rede `Estacao-Meteo` não aparece | Placa sem alimentação ou travada | Conferir o LED, a UPS e o cabo; religar |
| Gravação falha no PC | Velocidade alta ou porta errada | Usar 115200 e conferir a COM no Gerenciador de Dispositivos (driver CP2102) |

---

## 9. Origem dos valores

| Valor | Origem | Situação |
| --- | --- | --- |
| Pinagens e cores dos fios | Manual Ciclus (diagrama do anemômetro e da biruta) e testes de bancada | Confirmadas pelo usuário |
| 0,25 mm por pulso | Programa do fabricante (PL1) e anúncio | Adotado; teste de volume pendente |
| Fator do vento 30,77 | `PL_AN_BIR_DHT_Interrupt_2.ino` (fabricante, ESP32) | Adotado; o PDF do fabricante dá outro fator, e não há validação independente |
| Faixas de ADC da biruta | Mesmo programa ESP32 do fabricante | Adotadas; conferidas com 8 posições na bancada |
| Debounce 250 ms / 3 ms | Testes de bancada / fabricante | Em uso |
| Pressão ao nível do mar | Atmosfera padrão, com a altitude informada | Calculada |
| Sensação térmica, ponto de orvalho | Índice de calor da NOAA, Wind Chill e fórmula de Magnus | Calculados no painel |
