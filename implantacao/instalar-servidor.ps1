# Prepara o PC servidor da estação. Rode no PowerShell COMO ADMINISTRADOR, no PC servidor:
#   powershell -ExecutionPolicy Bypass -File C:\EstacaoMeteorologica\implantacao\instalar-servidor.ps1
#
# O que faz (pode rodar de novo quantas vezes quiser; refaz tudo do mesmo jeito):
#   1. confere o Node.js (22.5 ou mais novo) e o backend\config.json;
#   2. libera a porta do servidor no firewall, só em redes privadas;
#   3. cria a tarefa agendada "Servidor Estacao": inicia com o Windows, sem ninguém
#      conectado, roda como SYSTEM e se reinicia sozinha se o servidor cair;
#   4. impede a suspensão e a hibernação com o PC na tomada;
#   5. cria o atalho "Estação Ciclus" (painel de status) na Área de Trabalho;
#   6. inicia o servidor e mostra o endereço que a estação deve usar.
#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $raiz 'backend'
$tarefa = 'Servidor Estacao'
function Passo($t) { ''; Write-Host "== $t" -ForegroundColor Cyan }

# 1. Node.js e configuração
Passo 'Node.js'
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node -and (Test-Path "$env:ProgramFiles\nodejs\node.exe")) { $node = "$env:ProgramFiles\nodejs\node.exe" }
if (-not $node) {
  Write-Host 'Node.js não encontrado. Instale a versão LTS e rode este script de novo:' -ForegroundColor Yellow
  Write-Host '  winget install --id OpenJS.NodeJS.LTS'
  Write-Host '  (ou baixe em https://nodejs.org)'
  exit 1
}
$versao = (& $node -v).TrimStart('v')
$v = [version]($versao -replace '[^0-9.].*$', '')
if ($v -lt [version]'22.5') { throw "Node.js $versao é antigo: o servidor precisa da versão 22.5 ou mais nova (node:sqlite)." }
"Node.js $versao em $node"

$cfgArq = Join-Path $backend 'config.json'
if (-not (Test-Path $cfgArq)) { throw "Falta $cfgArq. Copie o sistema com implantacao\exportar.ps1." }
$cfg = (Get-Content $cfgArq -Raw -Encoding UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json
$porta = if ($cfg.porta) { [int]$cfg.porta } else { 8787 }
if (-not $cfg.token_estacao -or ([string]$cfg.token_estacao).Length -lt 12) { throw 'token_estacao ausente ou curto em backend\config.json.' }
"Configuração ok (porta $porta)."

# 2. Firewall
Passo 'Firewall'
$regra = "Estacao Meteorologica (TCP $porta)"
Get-NetFirewallRule -DisplayName $regra -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $regra -Direction Inbound -Action Allow -Protocol TCP -LocalPort $porta -Profile Private, Domain | Out-Null
"Porta $porta liberada para redes privadas."
$publicas = Get-NetConnectionProfile | Where-Object NetworkCategory -eq 'Public'
foreach ($p in $publicas) {
  Write-Host "Atenção: a rede '$($p.Name)' ($($p.InterfaceAlias)) está como PÚBLICA e a estação não vai conseguir enviar." -ForegroundColor Yellow
  Write-Host "  Se for a rede de casa, troque para privada: Set-NetConnectionProfile -InterfaceAlias '$($p.InterfaceAlias)' -NetworkCategory Private"
}

# 3. Tarefa agendada
Passo 'Tarefa agendada'
$ocupada = Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
$existente = Get-ScheduledTask -TaskName $tarefa -ErrorAction SilentlyContinue
if ($existente) { Stop-ScheduledTask -TaskName $tarefa -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2 }
$ocupada = Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($ocupada) {
  $proc = Get-Process -Id $ocupada.OwningProcess -ErrorAction SilentlyContinue
  throw "A porta $porta já está em uso por $($proc.ProcessName) (pid $($ocupada.OwningProcess)). Feche esse programa e rode de novo."
}
$acao = New-ScheduledTaskAction -Execute $node -Argument "`"$(Join-Path $backend 'servidor.js')`" --log dados\servidor.log" -WorkingDirectory $backend
$gatilho = New-ScheduledTaskTrigger -AtStartup
$conta = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $tarefa -Action $acao -Trigger $gatilho -Principal $conta -Settings $ajustes `
  -Description 'Servidor da estação meteorológica (recebe os dados, API e painel).' -Force | Out-Null
"Tarefa '$tarefa' criada: inicia com o Windows e se reinicia em 1 min se o servidor cair."

# 4. Energia
Passo 'Energia'
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
'Suspensão e hibernação desligadas com o PC na tomada (o monitor ainda pode apagar).'

# 5. Atalho
Passo 'Atalho'
& (Join-Path $raiz 'launcher\criar-atalho.ps1') -AreaDeTrabalho

# 6. Iniciar e conferir
Passo 'Iniciando o servidor'
Start-ScheduledTask -TaskName $tarefa
$ok = $false
for ($i = 0; $i -lt 20 -and -not $ok; $i++) {
  Start-Sleep -Seconds 1
  try { $ok = (Invoke-RestMethod "http://localhost:$porta/api/saude" -TimeoutSec 2).ok } catch {}
}
if (-not $ok) { throw "O servidor não respondeu. Veja $backend\dados\servidor.log" }
"Servidor no ar: http://localhost:$porta/"

$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' }
''
Write-Host 'Endereço para a estação (⚙ › Ajustes › Servidor):' -ForegroundColor Green
foreach ($ip in $ips) { "  http://$($ip.IPAddress):$porta/api/estacao   ($($ip.InterfaceAlias))" }
'O token continua o mesmo: deixe o campo do token vazio para manter o atual.'
