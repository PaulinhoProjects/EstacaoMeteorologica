# Servidor da estação

Recebe os dados enviados pela estação, guarda num banco SQLite, mostra uma página completa e oferece uma API para outros sistemas, como o sistema de gestão.

- **Roda no PC de casa,** com o Node 22.5 ou mais novo. Não precisa instalar pacotes: o SQLite já vem no Node.
- **Fica acessível pela internet** pelo túnel Cloudflare, gratuito e com https, sem abrir portas no roteador.
- **Arquivos:**
  - `backend/servidor.js`: rotas HTTP;
  - `backend/banco.js`: SQLite;
  - `backend/calculos.js`: valores calculados;
  - `frontend/index.html`: página;
  - `tests/servidor/`: testes.

## Primeira execução

1. A configuração fica em `backend/config.json`. O modelo é `config.exemplo.json`.

   | Chave | Para que serve |
   |---|---|
   | `porta` | Porta HTTP. Padrão: 8787. |
   | `token_estacao` | Senha que a estação envia em cada lote. Informe o mesmo valor no painel da estação, em ⚙ › Ajustes › Servidor › Token. Use 12 caracteres ou mais. |
   | `token_leitura` | Vazio: página e API abertas para leitura. Preenchido: exige essa chave na API, por `Authorization: Bearer` ou `?chave=`. A página pede a chave uma vez. |
   | `banco` | Arquivo do banco. Padrão: `backend/dados/estacao.db`. |
   | `fuso_min` | Fuso usado para "hoje" e para o resumo diário. Brasília: −180. |
   | `nome` | Título da página. |
   | `local` | Nome do lugar, mostrado abaixo do título (por exemplo, o nome da fazenda). |
   | `latitude`, `longitude` | Coordenadas da estação em graus decimais (por exemplo `-15.7801`, `-47.9292`). Ativam a previsão do tempo. Vazias: a página mostra só o que foi medido. |
   | `previsao_modelo` | Opcional. Modelo do Open-Meteo, por exemplo `ecmwf_ifs025`. Vazio: o Open-Meteo escolhe o melhor modelo para o local. |

2. Inicie o servidor:

   ```powershell
   node D:\EstacaoMeteorologica\backend\servidor.js
   ```

3. Na primeira execução, o Windows pergunta se o Node pode usar a rede. Libere **só para redes privadas**.
4. No painel da estação, em ⚙ › Ajustes › Servidor, preencha:
   - **Endereço:** `http://<IP do PC>:8787/api/estacao` na rede de casa, ou o endereço https do túnel (veja abaixo);
   - **Token:** o `token_estacao`.
5. Abra `http://localhost:8787/` no PC. O terminal mostra cada lote recebido, por exemplo `estacao-d1284c: 30 leituras, 30 novas`.

`config.json` e `dados/` são seus: não compartilhe o token nem o banco.

## O que a página mostra

A página tem duas partes: uma aberta, para qualquer pessoa com o endereço, e uma área privada, que pede login. Os arquivos ficam em `frontend/`: `index.html`, `app.css`, `app.js` e `icone.svg`. A versão anterior foi guardada em `frontend-antigo/`.

**Parte aberta.** Usa só a rota `/api/publico`.
- **Agora:** temperatura com sensação, mínima e máxima do dia; umidade e ponto de orvalho; vento com direção e máxima da última hora; chuva de hoje; pressão ao nível do mar (do modelo enquanto o BMP280 estiver sem medir).
- **Alertas:**
  - estação sem enviar dados;
  - chovendo agora;
  - trovoadas nas próximas 12 h;
  - rajadas de 50 km/h ou mais;
  - chuva forte (20 mm ou mais, com 60% de chance);
  - geada;
  - calor de 34 °C ou mais;
  - UV muito alto (só até as 15 h).
- **Sinais de mudança do tempo** (calculados em `backend/calculos.js`, função `sinais`, com as medidas da estação e o modelo como apoio). Uma estação sozinha não vê a chuva chegando de longe (isso exige radar); os sinais valem para os próximos minutos ou horas:

  | Sinal | Regra | Antecedência |
  |---|---|---|
  | Frente de temporal chegando | Temperatura cai 2 °C ou mais em relação à máxima da última hora, com vento de 18 km/h ou mais (pelo menos o dobro da média) ou pressão subindo 0,7 hPa; não vale até 30 min depois de chover. | minutos |
  | Ar frio e úmido chegando | Queda de 2,5 °C e umidade subindo 8 pontos, sem vento forte. | minutos |
  | Pressão caindo além do normal | Queda em 3 h pelo menos 1,5 hPa maior que a do mesmo horário nos dias anteriores. A pressão tem uma "maré" diária: cai à tarde e sobe à noite. Com menos de 2 dias de BMP280, só conta uma queda de 3,5 hPa. | horas |
  | Vento forte agora | Média de 1 min de 35 km/h ou mais nos últimos 10 min. | agora |
  | Ar saturado | Umidade de 96% ou mais, orvalho a até 1 °C da temperatura e vento fraco: neblina ou garoa. | agora |
  | Chuva provável (modelo) | Sem sinal da estação, o modelo prevê 70% ou mais nas próximas 3 h. | horas |

  Cada aviso diz se veio da estação, da estação confirmada pelo modelo ou só do modelo. Simulado minuto a minuto sobre os dados de 30/11 a 03/12/2026: a frente de temporal avisou 1 a 3 min antes das chuvas de 02/12 às 11:45, 12:45 e 14:22; não avisou a de 16:17, que começou sem rajada; e houve um aviso em 03/12 às 16:22 sem chuva na estação.
- **Previsão:** próximas 24 horas, 7 dias, nascer e pôr do sol, UV e rajada prevista.

**Área privada.** Pede login e tem abas:

| Aba | Conteúdo |
|---|---|
| Visão geral | Tudo da parte aberta e mais: gráficos das últimas 24 h (temperatura, umidade, vento e chuva), chuva acumulada (hoje, 7 e 30 dias, mês, ano e última chuva), extremos do mês e rosa dos ventos de 7 dias. |
| Histórico | Gráficos de 24 h, 3 dias, 7 dias, 30 dias e 1 ano (temperatura com faixa de mínima e máxima, umidade, vento médio e máximo, chuva e pressão) e tabela por dia com cobertura de dados. |
| Estação × modelo | Erro médio e viés de temperatura, umidade e vento; chuva medida e prevista; gráficos da estação, do modelo na hora e da previsão feita 24 h antes. |
| Estação | Diagnóstico lido pelo servidor na rede local, em `estacao_url` (padrão `http://estacao.local`): Wi-Fi e sinal, envio, sensores (com a temperatura dentro da caixa, do BMP280), relógio, cartão, sistema e ajustes, com alertas. Embaixo, **Funcionamento nos últimos 7 dias** (`/api/admin/disponibilidade`): registros recebidos, minutos perdidos (sem registro: estação desligada ou parada), registros recuperados do cartão (recebidos mais de 5 min depois: servidor ou rede fora, sem perda) e reinícios (tempo ligada voltou ao início), com a lista dos eventos. Por fim, um resumo do pluviômetro e a lista de eventos recolhida. |
| Servidor | Serviço, banco, computador, previsão, acesso, sessões abertas (com "Encerrar as outras") e as últimas linhas do `servidor.log`. |
| Dados | Exportação em CSV (até 31 dias) e lista das rotas da API. |

### Login e segurança

- **Criar ou trocar a senha:** rode `node backend\definir-senha.js` no PC servidor e reinicie a tarefa "Servidor Estacao". O script pede o usuário e a senha (mínimo 10 caracteres) e grava em `config.json` só o hash scrypt. Se ainda não existir, ele também cria `token_leitura`.
- **Outras pessoas (só leitura):** cada pessoa tem o próprio login, guardado na lista `usuarios` do `config.json`. Depois de qualquer mudança, reinicie a tarefa "Servidor Estacao".

  ```powershell
  node backend\definir-senha.js --leitura          # cria o usuário, ou troca a senha se ele já existir
  node backend\definir-senha.js --listar           # mostra os usuários e o papel de cada um
  node backend\definir-senha.js --remover NOME     # apaga o usuário; as sessões dele deixam de valer
  ```

  | Papel | Vê | Não vê nem faz |
  | --- | --- | --- |
  | administrador | tudo | |
  | só leitura | Visão geral, Histórico, Estação × modelo, Estação, Servidor (serviço, banco, backup, computador, previsão) e Dados, incluindo o download de CSV | registro do servidor, sessões ativas (com os IPs dos aparelhos), coordenadas do local e o botão "Encerrar as outras" |

  O servidor recusa essas partes com o código 403, então escondê-las na página não é a única proteção. Nenhum dos dois papéis altera configurações pelo site: elas mudam só no `config.json` do servidor e nos ajustes da página da própria estação, que tem senha própria. A chave `token_leitura` (painel do Windows) tem acesso de administrador.
- **Sessão:**
  - cookie `HttpOnly`, `SameSite=Strict` e, pelo endereço https, `Secure`;
  - o banco guarda só o SHA-256 do token;
  - sem "manter conectado", a sessão termina ao fechar o navegador (no máximo 12 h); com a opção marcada, dura 30 dias e se renova com o uso.
- **Proteções:**
  - 5 senhas erradas do mesmo endereço bloqueiam por 15 min, e 30 erradas no total bloqueiam todo mundo pelo mesmo tempo;
  - login vindo de outro site é recusado;
  - a página carrega só arquivos do próprio servidor (`Content-Security-Policy`), não pode ser aberta dentro de outro site e envia HSTS pelo https.
- **Rede local:** pelo `http://192.168.0.120:8787` a senha passa sem criptografia na rede de casa. Fora dela, use sempre o https.

## Painel do servidor no Windows

O atalho **Estação Ciclus**, na pasta do projeto, abre uma janela que liga o servidor, se ele estiver desligado, e mostra o estado a cada 15 s:

| Linha | Verde | Amarelo ou vermelho |
|---|---|---|
| Servidor | Ligado e respondendo. | Porta ocupada sem resposta, ou desligado. |
| Dados chegando da estação | Último envio há até 3 min. | Até 15 min amarelo; mais que isso, vermelho. |
| Estação na rede local | Envio em dia, cartão, relógio e sensores ok. Consulta direta a `estacao.local`. | Falha no envio ou num componente. Cinza quando a estação está em outra rede, o que é normal em campo. |
| Condições agora | Última leitura. | Leitura com mais de 15 min. |
| Previsão | Consulta ao Open-Meteo em dia. | Última consulta falhou ou internet fora. |
| Banco de dados | Tamanho do arquivo. | — |

Botões: iniciar ou parar o servidor, abrir o painel web, abrir a página da estação, ver o registro (`backend/dados/servidor.log`) e atualizar.

- O servidor roda como processo próprio: fechar a janela não o desliga.
- Abrir o atalho de novo com o servidor já ligado só mostra o estado.
- Para recriar o atalho, ou colocar uma cópia na Área de Trabalho:

  ```powershell
  powershell -ExecutionPolicy Bypass -File D:\EstacaoMeteorologica\launcher\criar-atalho.ps1 -AreaDeTrabalho
  ```

Os arquivos ficam em `launcher/`: `Estacao.ps1` (a janela), `criar-atalho.ps1` e `estacao.ico`. Não há dependências além do Windows PowerShell 5.1 e do Node.js.

O painel funciona de três jeitos:

- **PC servidor** (existe a tarefa "Servidor Estacao"): os botões Iniciar e Parar comandam a tarefa agendada e pedem confirmação de administrador. O painel nunca liga um segundo servidor.
- **Outro PC da rede** (modo remoto): crie `launcher/painel.json` nesse PC. O painel só acompanha o servidor remoto: não liga servidor local, esconde o botão Iniciar/Parar e mostra no banco o total de leituras. O arquivo fica só nesse PC, porque o `exportar.ps1` não o copia.

  ```json
  {
    "servidor": "http://192.168.0.120:8787",
    "estacao": "http://192.168.0.30",
    "registro": "\\\\DESKTOP-O27EMEC\\EstacaoMeteorologica\\backend\\dados\\servidor.log"
  }
  ```

  Os campos `estacao` (para quando `estacao.local` não resolve), `registro` (para o botão Ver registro) e `token_leitura` são opcionais.
- **Sem tarefa e sem `painel.json`**: é o modo antigo. O painel liga o servidor neste PC ao abrir.

## Iniciar sozinho com o Windows

No PC servidor, use o instalador. Rode-o no PowerShell **como administrador**:

```powershell
powershell -ExecutionPolicy Bypass -File D:\EstacaoMeteorologica\implantacao\instalar-servidor.ps1
```

O instalador cria a tarefa agendada "Servidor Estacao", que roda como SYSTEM, sobe com o Windows e se reinicia 1 minuto depois de uma queda. Ele também libera o firewall, desliga a suspensão e cria o atalho. O registro do servidor fica em `backend/dados/servidor.log` (opção `--log` do `servidor.js`). O passo a passo completo da mudança de PC está em [migracao-servidor.md](migracao-servidor.md).

- Para iniciar agora: `schtasks /Run /TN "Servidor Estacao"`.
- Para parar: `schtasks /End /TN "Servidor Estacao"`.
- Para remover o agendamento: `schtasks /Delete /TN "Servidor Estacao" /F`.

O PC precisa ficar ligado e sem suspensão. Enquanto ele estiver desligado, nada se perde: a estação guarda os registros no cartão e envia tudo quando o servidor voltar.

## Acesso pela internet (túnel Cloudflare)

Em campo, a estação fica em outra rede e precisa de um endereço público com https.

1. Instale o `cloudflared`:

   ```powershell
   winget install --id Cloudflare.cloudflared
   ```

2. **Teste rápido, sem conta e sem domínio.** O endereço muda a cada vez que o comando roda, então serve só para testar:

   ```powershell
   cloudflared tunnel --url http://localhost:8787
   ```

   O comando mostra um endereço `https://xxxx.trycloudflare.com`. Na estação, use `https://xxxx.trycloudflare.com/api/estacao`.

3. **Uso definitivo.** Precisa de uma conta gratuita na Cloudflare e de um domínio administrado por ela.
   1. No painel Cloudflare, vá em Zero Trust › Networks › Tunnels › Create tunnel (tipo Cloudflared).
   2. Siga o comando que o painel mostra para instalar o túnel como serviço do Windows.
   3. Em Public Hostname, aponte, por exemplo, `tempo.seudominio.com.br` para `http://localhost:8787`.
   4. Na estação, use `https://tempo.seudominio.com.br/api/estacao`.

A estação confere o certificado https com a data do relógio dela. Por isso, se o relógio estiver muito errado, o envio por https falha até a hora ser acertada.

## API de leitura (para o sistema de gestão e outros)

Desde 30/11/2026, só `/api/saude`, `/api/config`, `/api/publico` e `/api/sessao` são abertas. As outras pedem login, ou, para outros sistemas, o cabeçalho `Authorization: Bearer <token_leitura>`. O painel do Windows lê a chave do `config.json` no PC servidor e do `launcher/painel.json` nos outros PCs. As rotas `/api/admin/servidor`, `/api/admin/estacao`, `/api/admin/log` e `/api/admin/sessoes` alimentam as abas Estação e Servidor.

Todas as rotas são `GET` e respondem JSON, exceto o CSV. O CORS é liberado.

| Rota | O que devolve |
|---|---|
| `/api/estacoes` | Lista de estações, com firmware, altitude, último contato e total de leituras. |
| `/api/estacoes/{id}/atual` | Última leitura em `medidos` e valores calculados em `calculados`: pressão no local e ao nível do mar, com variação e tendência em 3 h; ponto de orvalho; chuva de 10 min, 1 h, hoje e 24 h; intensidade; mín./máx. do dia; vento máximo da última hora; sensação térmica. |
| `/api/estacoes/{id}/leituras?de=&ate=` | Leituras minuto a minuto, até 31 dias por consulta. Com `&formato=csv`, baixa um CSV com as colunas do cartão. |
| `/api/estacoes/{id}/serie?de=&ate=&passo=` | Resumo por intervalo, em segundos (por exemplo 3600 = hora, 86400 = dia, alinhado ao fuso local). Traz temperatura, umidade e pressão (mín./máx./média), chuva total, vento médio e máximo e direção predominante. Sem `passo`, o servidor escolhe um passo que dê até 600 pontos. |
| `/api/estacoes/{id}/resumo` | Chuva de hoje, 7 dias, 30 dias, mês e ano; última chuva; extremos do mês; rosa dos ventos de 7 dias. |
| `/api/previsao` | Previsão do modelo, por hora e por dia, com os 7 dias passados e o risco de geada de cada dia. Responde 404 sem coordenadas. |
| `/api/estacoes/{id}/comparacao?dias=7` | Estação × modelo, de 1 a 60 dias: cada hora com `medido`, `modelo` (na hora) e `p24` (previsto 24 h antes); resumo diário; `estatisticas` com viés, erro médio e acerto de chuva. |
| `/api/saude` | Confirma que o servidor está no ar. |

- `de` e `ate` aceitam ISO 8601 (`2026-11-29T00:00:00-03:00`) ou segundos Unix. Sem eles, a consulta cobre as últimas 24 h.
- O `utc` de cada leitura marca o **fim** do minuto medido.
- Exemplo:

  ```powershell
  Invoke-RestMethod "http://localhost:8787/api/estacoes/estacao-d1284c/serie?passo=86400&de=2026-11-01T00:00:00-03:00"
  ```

## Cópia de segurança

O banco inteiro é o arquivo `backend/dados/estacao.db`. Uma estação gera cerca de 1.440 linhas por dia, menos de 100 MB por ano. Não copie o arquivo com o servidor ligado: use o `backup.js`, que faz a cópia pelo próprio SQLite (inclui o que ainda está no `-wal`).

### Backup automático para o Google Drive

No PC servidor, logado com o usuário que tem o Google Drive para computador conectado, rode uma vez no PowerShell normal (não precisa ser administrador):

```powershell
powershell -ExecutionPolicy Bypass -File C:\EstacaoMeteorologica\implantacao\instalar-backup.ps1
```

O instalador procura a pasta `Meu Drive` (por exemplo `G:\Meu Drive`), cria nela `Backup Estacao Meteorologica`, agenda a tarefa "Backup Estacao" e faz o primeiro backup. Para outra pasta: `-Pasta "G:\Meu Drive\Outra pasta"`; para outro intervalo: `-Horas 12`.

A cada 6 horas, e 5 minutos depois do login, a tarefa roda `backend\backup.js`, sem abrir janela:

1. copia o banco com `VACUUM INTO` e confere a cópia (`integrity_check` e contagem de leituras);
2. compacta em `backend/dados/backups/estacao-AAAAMMDD-HHMMZ.db.gz` (hora em UTC);
3. copia o arquivo para a pasta do Drive, junto com o `config.json`, e reenvia o que não subiu numa falha anterior;
4. apaga os antigos: na nuvem ficam todos os dos últimos 7 dias, um por dia até 90 dias e um por mês para sempre; no PC ficam os últimos 7 dias (os que ainda não subiram não são apagados);
5. grava `backend/dados/backup-estado.json` e uma linha em `backend/dados/backup.log`.

O cartão **Backup** na aba **Servidor** do painel mostra o último backup completo, o destino e quantas cópias há na nuvem. Fica "Atrasado" depois de 13 h sem backup completo e "Falhou" se a última tentativa deu erro.

Cuidados:

- A tarefa roda com o usuário logado, porque o Google Drive só existe na sessão dele. Se o PC reiniciar e ninguém entrar, não há backup até o login; ao entrar, ele roda e envia o atrasado.
- O `config.json` vai junto porque guarda a senha (só o hash) e as chaves; sem ele, a estação não conseguiria enviar para um servidor restaurado. Para não enviá-lo, acrescente `--sem-config` à tarefa.
- Para rodar agora: `schtasks /Run /TN "Backup Estacao"`. Para remover: `schtasks /Delete /TN "Backup Estacao" /F`.
- Backup manual, sem a tarefa: `node backend\backup.js --pasta "G:\Meu Drive\Backup Estacao Meteorologica"` (sem `--pasta`, só o backup local).

### Restaurar

1. Pare o servidor: `schtasks /End /TN "Servidor Estacao"`.
2. Restaure o backup escolhido:
   ```powershell
   node backend\backup.js --restaurar "G:\Meu Drive\Backup Estacao Meteorologica\estacao-20261201-1800Z.db.gz"
   ```
   O script confere o backup, guarda o banco atual em `backend/dados/estacao-substituido-<data>.db` e põe o backup no lugar.
3. Ligue o servidor: `schtasks /Run /TN "Servidor Estacao"`.

Num PC novo, instale o sistema (`implantacao/instalar-servidor.ps1`), copie o `config.json` do Drive para `backend/` e restaure o banco. As leituras recebidas depois do backup não estão nele, mas continuam no cartão MicroSD da estação.

O cartão da estação também guarda tudo. Se o banco se perder, use "Reenviar todo o histórico do cartão" no painel da estação.

## Histórico do pluviômetro

Desde 01/12/2026, com o firmware 2026.12.01a ou mais novo, o servidor lê a página da estação (`estacao_url`) a cada 30 s e guarda na tabela `eventos_chuva` cada basculada válida e cada pulso rejeitado, com a hora e o tempo de contato fechado. A estação guarda só os 8 últimos eventos e perde tudo ao reiniciar; o servidor fica com o histórico. A aba **Estação** da área privada mostra o resumo de 24 h e de 7 dias e os 60 eventos mais recentes; a API é `GET /api/admin/pluviometro` (login ou chave de leitura). Para desligar a coleta, use `"coletar_pluviometro": false` no `config.json`. O valor oficial da chuva continua sendo o das leituras de 1 minuto; os eventos servem para diagnóstico.

## Correção de chuva falsa

Para tirar pulsos de chuva comprovadamente falsos de minutos específicos, sem apagar o resto da leitura, rode no PC servidor, na pasta `D:\EstacaoMeteorologica`. O servidor pode continuar ligado.

1. Conferir o que vai mudar (nada é gravado):
   ```powershell
   node backend\descartar-chuva.js 2026-12-01T07:52:00Z 2026-12-01T08:17:00Z
   ```
2. Aplicar, com o motivo:
   ```powershell
   node backend\descartar-chuva.js --confirmar "pulsos falsos sem chuva" 2026-12-01T07:52:00Z 2026-12-01T08:17:00Z
   ```

Os horários são os do registro em UTC, como aparecem no CSV. Antes de gravar, o script faz uma cópia do banco em `backend/dados/estacao-antes-correcao-chuva-<data>.db`. Depois, zera `chuva_pulsos` e `chuva_mm` desses minutos e anota o valor antigo, o motivo e a hora na tabela `correcoes`. O contador bruto `chuva_pulsos_desde_boot` continua como veio da estação. O reenvio do cartão não desfaz a correção, porque o servidor ignora os minutos que já existem. Se o banco for reconstruído do zero a partir do cartão, rode a correção de novo.

## Avisos do INMET

`backend/inmet.js` baixa os avisos em vigor no Brasil e mostra os que cobrem a estação. A conferência usa o polígono do aviso e é feita aqui: as coordenadas não vão para o INMET. A cada 10 minutos só o tamanho da lista é consultado; ela (cerca de 460 kB) é baixada quando muda, ou a cada 3 horas. Avisos iguais em dias seguidos aparecem como um só. Sem resposta do INMET por 12 horas, os avisos somem da página e o cartão na aba Servidor mostra a falha.

Notificação ("O INMET publicar aviso para a região"): **Perigo** e **Grande Perigo** saem na hora; **Perigo Potencial** (amarelo) sai entre 6 h e 22 h, uma vez por sequência de dias seguidos. Os já notificados ficam na tabela `inmet_avisados`, então reiniciar não repete. Para desligar: `"inmet": false` no `config.json`.

O endereço usado (`apiprevmet3.inmet.gov.br/avisos/ativos`) não tem documentação oficial e pode mudar. O serviço não substitui os alertas da Defesa Civil.

## Chuva combinada

`backend/conjunto.js` consulta 9 modelos no Open-Meteo a cada hora, calcula a mediana de cada hora e soma o dia. Comparação da previsão feita 1 dia antes com 18 dias medidos (30/11 a 18/12/2026):

| Regra | Acertou 1 mm ou mais | Erro por dia | Pegou 10 mm ou mais | Falso de 10 mm |
| --- | --- | --- | --- | --- |
| Modelo europeu (ECMWF) | 13 de 18 | 5,4 mm | 5 de 5 | 4 |
| Mediana por hora (usada) | 16 de 18 | 3,7 mm | 2 de 5 | 0 |
| Mediana do total do dia | 12 de 18 | 4,2 mm | 3 de 5 | 2 |
| Média | 12 de 18 | 5,5 mm | 3 de 5 | 6 |

A mediana subestima chuva forte. Por isso, quando o europeu prevê 10 mm ou mais e bem acima dela, a página mostra os dois ("2–14 mm", "pode chegar a 14"). São poucos dias, todos na estação chuvosa: refazer a comparação com mais dados. A chance em %, os ícones, o vento e a temperatura continuam do Open-Meteo. O previsto fica na tabela `conjunto_horas`. A aba "Estação × modelo" ainda compara só o modelo original. Para desligar: `"conjunto": false`.

As consultas ao Open-Meteo são repetidas até 4 vezes se a conexão falhar (`backend/rede.js`), e a página usa a última previsão guardada enquanto a nova não chega.

## Previsão de 10 dias

A página mostra 10 dias. A chuva de cada dia aparece como faixa: do valor combinado dos modelos até o do modelo europeu, quando ele prevê mais (por exemplo, "0–1 mm"). Tocar num dia abre o resumo (chuva, quantos modelos preveem chuva, vento, UV, nascer e pôr do sol) e a previsão hora a hora, buscada só nessa hora em `/api/publico/dia?t=<início do dia>`. A chuva por hora usa a mediana dos modelos quando houver. Do 8º dia em diante a página avisa que a previsão costuma mudar.

## Resumos do dia

`backend/resumo.js` envia três notificações por dia, sozinho, aos aparelhos com a opção "Resumo do clima" ligada:

- **07:00**: faixa de temperatura do dia, chuva, trovoada, rajada a partir de 40 km/h e UV a partir de 8.
- **12:00**: temperatura medida, chuva até agora, máxima prevista à tarde e chance de chuva no resto do dia.
- **18:00**: mínima, máxima e chuva medidas, chance de chuva à noite e previsão de amanhã.

Avisos do INMET em vigor entram no fim do texto. Se o servidor estiver desligado na hora, o resumo sai quando ele voltar, até 90 minutos depois. Para mudar os horários, no `config.json`: `"resumos": ["06:30", "12:00", "19:00"]`; para desligar para todos, `"resumos": false`.

## Envio ao Weathercloud

O servidor pode publicar as medidas em [weathercloud.net](https://weathercloud.net) a cada 10 minutos. No PC servidor, na pasta do projeto, rode `node backend\configurar-weathercloud.js`, cole o ID e a Key do dispositivo e reinicie o servidor. Para parar: `node backend\configurar-weathercloud.js --desligar` e reinicie.

Vão temperatura, umidade, ponto de orvalho, pressão ao nível do mar, vento (atual, média e máximo de 10 min), direção, chuva de hoje e intensidade. O máximo de vento é a maior média de 1 minuto, porque a estação não mede rajada. Pressão estimada e medidas com mais de 5 minutos não são enviadas, e os minutos perdidos não são reenviados. As coordenadas não são enviadas: o local no mapa é o cadastrado no site. O cartão **Weathercloud** na aba Servidor mostra o último envio e a falha, se houver. O ID e a Key ficam só no `config.json` (fora do git).

## Envio ao Weather Underground

Funciona como o do Weathercloud, a cada 5 minutos. Crie a estação em [wunderground.com/member/devices](https://www.wunderground.com/member/devices), rode `node backend\configurar-wunderground.js` no PC servidor, cole o Station ID e a Station Key e reinicie o servidor. Para parar: `--desligar` e reinicie.

Vão temperatura, umidade, ponto de orvalho, pressão ao nível do mar, vento, direção, chuva da última hora e chuva de hoje, convertidos para as unidades americanas do protocolo. O campo de rajada não é enviado. Valem as mesmas regras de medida velha e pressão estimada. O estado aparece no cartão **Weather Underground** da aba Servidor.

## App no celular e notificações

O site pode ser instalado como app (PWA), sem loja. Use sempre o endereço **https** (https://tempo.streamingpc.site): pelo IP da rede local (http) o navegador não instala nem permite notificações.

- **Android (Chrome):** abra o site, menu ⋮ › **Instalar app** (ou Adicionar à tela inicial).
- **iPhone (iOS 16.4 ou mais novo):** no **Safari**, Compartilhar › **Adicionar à Tela de Início**. As notificações só funcionam no app aberto pelo ícone, não numa aba do Safari.
- **Ativar:** no app, entre na área privada, toque no seu nome › **Notificações neste aparelho** › **Ativar** e permita. **Enviar teste** confirma a entrega. Cada aparelho escolhe o que recebe: sinais de mudança do tempo, início de chuva e estação parada/de volta. Qualquer login (administrador ou só leitura) pode ativar; os avisos não contêm dados sensíveis.

Como funciona: `frontend/manifest.webmanifest` e os ícones PNG tornam o site instalável; `frontend/sw.js` guarda a última cópia da página e do resumo público para abrir sem internet e mostra as notificações. O servidor (`backend/push.js`, sem bibliotecas) cria na primeira execução as chaves VAPID em `backend/dados/push-chaves.json` (fora do git; se forem apagadas, cada aparelho precisa ativar de novo) e guarda os aparelhos na tabela `push_inscricoes`. A cada minuto compara o resumo público com o anterior e envia:

| Aviso | Quando | Repetição |
| --- | --- | --- |
| Sinal de mudança do tempo | aparece um sinal da estação (os só do modelo não notificam) | o mesmo sinal no máximo a cada 3 h |
| Começou a chover | `chovendo` passa de não para sim | no máximo 1 por hora |
| Estação sem contato / voltou | sem dados por mais de 10 min / voltou a enviar | a cada mudança |

A primeira verificação depois de ligar o servidor só registra o estado, então reiniciar não repete avisos. A mensagem é cifrada para o aparelho (RFC 8291) e enviada ao serviço do navegador (Google, Apple, Mozilla ou Microsoft); o servidor só aceita esses endereços. Inscrições recusadas pelo serviço (404/410), de usuários removidos ou com 30 falhas seguidas são apagadas. Limite: 50 aparelhos. Para desligar tudo: `"push": false` no `config.json`. O endereço em `push_contato` (padrão, o site https) vai nas chaves VAPID como contato.

## Testes

```powershell
node --test D:\EstacaoMeteorologica\tests\servidor\servidor.test.js
node --test D:\EstacaoMeteorologica\tests\servidor\backup.test.js
node --test D:\EstacaoMeteorologica\tests\servidor\push.test.js
node --test D:\EstacaoMeteorologica\tests\servidor\weathercloud.test.js
node --test D:\EstacaoMeteorologica\tests\servidor\avisos.test.js
node --test D:\EstacaoMeteorologica\tests\servidor\resumo.test.js
```
