# Diretrizes para o desenvolvimento

## Contexto

A estação meteorológica usa C++ no ambiente Arduino para o ESP32 DevKit V1 ESP-WROOM-32 de 30 pinos, com USB-C e CP2102. O ambiente de desenvolvimento é Windows com Arduino IDE. O inventário do hardware adquirido, incluindo a expansão com bornes, o kit Ciclus, os módulos de medição, relógio e armazenamento, a alimentação e a caixa, está no [README.md](README.md#hardware-adquirido).

O projeto prevê monitoramento contínuo, registros locais no MicroSD com data e hora do DS3231, transmissão por Wi-Fi e recuperação de registros após falhas de conexão. API, banco de dados, painel web responsivo, previsões externas e correções estatísticas com dados locais são etapas posteriores.

## Regras de trabalho

- Desenvolver em etapas pequenas e modulares. A primeira entrega é o sketch de teste serial em `firmware/teste_serial/`.
- Testar cada sensor individualmente antes de integrá-lo à coleta contínua.
- Aguardar confirmação das características elétricas dos componentes antes de definir conexões. Usar pinagens e fatores de calibração confirmados para o modelo adquirido e registrar a origem dos valores.
- Priorizar estabilidade, confiabilidade e facilidade de manutenção. Aproveitar o hardware adquirido e evitar requisitos de hardware desnecessários.
- Consultar [PROGRESSO.md](PROGRESSO.md) ao retomar o trabalho. Ao concluir cada etapa, atualizar o estado atual, componentes testados, pinagens confirmadas, decisões, arquivos criados ou modificados, resultados dos testes, erros, pendências e próximas etapas. Preservar o histórico datado e distinguir compilação de teste físico.
- Registrar uma pinagem, ligação elétrica ou calibração como confirmada somente após validação explícita do usuário. Manter propostas de montagem como preliminares até que o usuário as valide.
- Compilar localmente quando houver suporte ao alvo. Gravar firmware na placa somente após autorização explícita do usuário.

## Escopo V1 e ordem de trabalho

O Codex centraliza a montagem física, o firmware, os testes e a plataforma da estação rural. Consultar a [especificação integral recebida](docs/escopo-v1.md) para inventário, medições, indicadores agrícolas, mapa preliminar de sinais, frequências propostas, continuidade operacional e roteiro de 19 etapas. Usar PROGRESSO.md para o estado vigente.

- Orientar a montagem um componente por vez. Solicitar foto quando necessária, identificar cada fio e borne e fornecer diagrama quando útil. Antes de energizar, conferir alimentação, níveis lógicos, pull-ups, endereços I²C e eventual necessidade de divisor. Conferir especialmente o leitor Keyes e o circuito da bateria do DS3231. Uma CR2032 primária não pode receber carga.
- Seguir a sequência serial, BMP280, DS3231, MicroSD, DHT22, pluviômetro, anemômetro e biruta com ADS1115 se necessário. Concluir cada teste antes de iniciar o próximo. Obter dados dos instrumentos Ciclus nos manuais correspondentes e registrar a origem e a validação das calibrações. Os 0,25 mm anunciados para o pluviômetro ainda aguardam validação.
- Desenvolver contagem contínua de pulsos com debounce, diagnóstico, tratamento de falhas, calibrações e configurações persistentes. Integrar RTC/NTP e gravação local antes da sincronização Wi-Fi com reconexão espaçada e recuperação sem duplicatas.
- Medir consumo e testar comutação e autonomia da UPS quando chegar. Durante faltas de energia, preservar tempo, registros e contagem de pulsos. Qualquer uso de Deep Sleep depende de demonstrar a continuidade da contagem.
- Após os testes de bancada, validar falhas de energia e internet, montagem na caixa e instalação externa. Depois desenvolver API, banco e painel. Avaliar a arquitetura antes de escolher a stack, priorizando soluções abertas e sem mensalidade obrigatória.
- Identificar dados medidos, calculados, estimados e previstos. A previsão vem de modelos externos; usar o histórico local para comparação e correções estatísticas.
- Manter esquemas, manuais disponíveis e evidências de calibração em docs/ à medida que forem obtidos. Criar backend/, frontend/ e tests/ conforme as respectivas implementações. Justificar compras adicionais com resultados de testes.
