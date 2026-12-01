# Migração para o PC servidor

O PC servidor fica ligado o tempo todo e concentra tudo o que hoje roda no PC de trabalho:
- o servidor Node que recebe os dados da estação;
- o banco SQLite;
- a API;
- o painel web;
- o painel de status do Windows ("Estação Ciclus");
- o túnel Cloudflare.

A migração não perde registros. O cartão da estação guarda tudo, e o servidor ignora registros repetidos. Os registros que chegarem ao PC atual depois da cópia do banco são reenviados pela estação ao servidor novo no passo 5.

## Visão geral

| # | Onde | O que fazer |
|---|---|---|
| 1 | Roteador | Reservar um IP fixo para o PC servidor. |
| 2 | PC servidor | Instalar o Node.js e criar a pasta compartilhada. |
| 3 | PC atual | Copiar o sistema e o banco com `implantacao\exportar.ps1`. |
| 4 | PC servidor | Rodar `implantacao\instalar-servidor.ps1` como administrador. |
| 5 | Estação | Trocar o endereço do servidor e reenviar o histórico do cartão. |
| 6 | PC atual | Conferir o servidor novo e desligar o servidor antigo. |
| 7 | Cloudflare | Criar o túnel com endereço fixo e instalá-lo no PC servidor. |

## 1. IP fixo no roteador

1. Abra a página do roteador. Em geral fica em `http://192.168.0.1`, e o usuário e a senha costumam estar numa etiqueta embaixo do aparelho.
2. Procure a opção **DHCP › Reserva de endereço**. Ela também pode aparecer como "Address Reservation", "IP estático" ou "Vincular IP e MAC".
3. Escolha o PC servidor na lista de aparelhos conectados e reserve um endereço para ele, no nosso caso `192.168.0.120`.
4. Reinicie a rede do PC servidor ou o próprio PC e confira o IP com `ipconfig`.

Use um cabo de rede no PC servidor, se der. É mais estável que o Wi-Fi.

## 2. Preparar o PC servidor

1. Instale o Node.js LTS. Precisa ser a versão 22.5 ou mais nova. No PowerShell:

   ```powershell
   winget install --id OpenJS.NodeJS.LTS
   ```

2. Crie a pasta `D:\EstacaoMeteorologica` e compartilhe-a na rede:
   1. Clique com o botão direito na pasta e escolha **Propriedades › Compartilhamento › Compartilhamento avançado**.
   2. Marque "Compartilhar esta pasta".
   3. Em **Permissões**, dê **Alteração** ao seu usuário.

   O caminho na rede fica `\\DESKTOP-O27EMEC\EstacaoMeteorologica`. O PC servidor se chama DESKTOP-O27EMEC.
3. No PC atual, abra esse caminho no Explorador de Arquivos. Quando o Windows pedir, entre com o usuário e a senha do PC servidor e marque "Lembrar minhas credenciais".
4. Confira se a rede do PC servidor está como **Privada** em Configurações › Rede e Internet › Propriedades.

## 3. Copiar o sistema (no PC atual)

```powershell
powershell -ExecutionPolicy Bypass -File D:\EstacaoMeteorologica\implantacao\exportar.ps1 -Destino \\DESKTOP-O27EMEC\EstacaoMeteorologica
```

- O servidor atual pode continuar ligado. O banco é copiado por um instantâneo consistente (`VACUUM INTO`).
- São copiados `backend` (com o `config.json` e os tokens), `frontend`, `launcher`, `implantacao`, `docs`, `tests` e `firmware`. As pastas `build` ficam de fora.
- Se o destino já tiver um banco, o script não copia nada. Isso evita apagar um servidor que já está em uso.
- **O `config.json` contém os tokens.** Depois da cópia, deixe de compartilhar a pasta ou deixe o acesso só para o seu usuário.

## 4. Instalar o servidor (no PC servidor)

Abra o PowerShell **como administrador** e rode:

```powershell
powershell -ExecutionPolicy Bypass -File D:\EstacaoMeteorologica\implantacao\instalar-servidor.ps1
```

O script faz o seguinte:
1. Confere o Node.js e o `config.json`.
2. Libera a porta 8787 no firewall, somente em redes privadas.
3. Cria a tarefa agendada **"Servidor Estacao"**. Ela roda como SYSTEM, sobe com o Windows mesmo sem ninguém conectado e reinicia o servidor 1 minuto depois de uma queda.
4. Desliga a suspensão e a hibernação com o PC na tomada.
5. Cria o atalho **Estação Ciclus** na Área de Trabalho.
6. Inicia o servidor e mostra o endereço que deve ser colocado na estação.

O registro do servidor fica em `D:\EstacaoMeteorologica\backend\dados\servidor.log`.

No painel "Estação Ciclus" do PC servidor, os botões **Iniciar servidor** e **Parar servidor** passam a comandar a tarefa agendada. Por isso o Windows pede confirmação de administrador. O painel não inicia um segundo servidor por conta própria.

## 5. Apontar a estação para o servidor novo

Na página da estação, vá em **⚙ › Ajustes › Servidor**:
1. Em Endereço, coloque `http://192.168.0.120:8787/api/estacao`.
2. Deixe o token **vazio**. Assim a estação mantém o atual, que é o mesmo do `config.json` copiado.
3. Marque **"Reenviar todo o histórico do cartão"** e salve.

O reenvio manda o cartão inteiro desde o início da coleta oficial, às 17:12 de 30/11/2026. O servidor novo grava só o que ainda não tem. Com isso entram os registros que chegaram ao PC atual depois da cópia.

## 6. Conferir e desligar o servidor antigo

- No PC servidor, abra o atalho "Estação Ciclus". As linhas "Servidor" e "Dados chegando da estação" devem ficar verdes.
- De outro PC da rede, abra `http://192.168.0.120:8787/` para ver o painel web.
- No PC atual, só depois de confirmar que a estação está enviando para o servidor novo, pare o servidor antigo pelo painel "Estação Ciclus" e não o inicie mais. O banco antigo continua lá como cópia de segurança.

## 7. Túnel Cloudflare com endereço fixo

Para ter um endereço fixo, é preciso uma conta gratuita na Cloudflare e um domínio administrado por ela.

1. **Domínio.** Pode ser comprado na própria Cloudflare (Domain Registration) ou em outro registrador, como o registro.br para `.com.br`. Se for comprado fora, troque os servidores DNS do domínio para os da Cloudflare, que ela informa ao adicionar o site.
2. **Criar o túnel.** No painel Cloudflare:
   1. Vá em **Zero Trust › Networks › Tunnels › Create a tunnel** e escolha o tipo **Cloudflared**.
   2. Dê um nome, por exemplo `estacao`.
   3. Na tela de instalação, escolha **Windows** e copie o comando `cloudflared.exe service install <token>`.
3. **Instalar no PC servidor** (PowerShell como administrador):

   ```powershell
   winget install --id Cloudflare.cloudflared
   powershell -ExecutionPolicy Bypass -File D:\EstacaoMeteorologica\implantacao\instalar-tunel.ps1
   ```

   Cole o token, ou o comando inteiro, quando o script pedir. O token não aparece na tela nem fica gravado no projeto.
4. **Endereço público.** Na aba **Public Hostname** do túnel, crie:
   - subdomínio `tempo`, domínio `seudominio.com.br`;
   - tipo `HTTP`, URL `localhost:8787`.
5. Abra `https://tempo.seudominio.com.br` de fora de casa, por exemplo pelo 4G do celular.

### Quem pode ver

- **Painel e API de leitura:** ficam públicos para quem souber o endereço. Para exigir uma chave na API, preencha `token_leitura` no `config.json`. Para proteger tudo com login, configure **Zero Trust › Access › Applications** e libere só o seu e-mail. O caminho `/api/estacao` precisa ficar de fora dessa proteção se algum dia a estação enviar pelo túnel.
- **Envio de dados:** a rota `/api/estacao` exige o `token_estacao`, então ninguém consegue gravar dados sem ele.
- **Estação em casa:** ela continua enviando pela rede local (`http://IP:8787`). O túnel serve para ver os dados de fora. Se a estação for para outra rede, use `https://tempo.seudominio.com.br/api/estacao` como endereço dela.

## Se algo der errado

| Sintoma | O que fazer |
|---|---|
| O script de instalação avisa que a porta está em uso | Feche o outro programa (outro `node`) e rode o script de novo. |
| A estação mostra erro de envio -1 ou "sem conexão" | Confira o IP, se a rede está como Privada e se a regra de firewall existe: `Get-NetFirewallRule -DisplayName "Estacao*"`. |
| O servidor não sobe depois de reiniciar o PC | Abra o Agendador de Tarefas, veja o "Último resultado" da tarefa "Servidor Estacao" e leia o `servidor.log`. |
| Voltar para o PC antigo | Aponte a estação de novo para `http://192.168.0.2:8787/api/estacao` e marque o reenvio. Nada se perde. |

## Situação atual

- Servidor: PC DESKTOP-O27EMEC, IP `192.168.0.120`, pasta `D:\EstacaoMeteorologica`, tarefa "Servidor Estacao".
- A estação envia para `http://192.168.0.120:8787/api/estacao` (rede local).
- Endereço público: `https://tempo.streamingpc.site`. É uma rota (Published application `-> http://localhost:8787`) do túnel Cloudflare que já existia no PC servidor, em Networking › Tunnels › túnel › Routes. Por isso o `instalar-tunel.ps1` não foi necessário.
