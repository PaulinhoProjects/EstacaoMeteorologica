# Agenda o backup automático do banco da estação para o Google Drive. Rode no PC servidor,
# no PowerShell normal (não precisa ser administrador), logado com o usuário do Google Drive:
#   powershell -ExecutionPolicy Bypass -File C:\EstacaoMeteorologica\implantacao\instalar-backup.ps1
#   (opcional) -Pasta "G:\Meu Drive\Backup Estacao Meteorologica"   -Horas 6
#
# O que faz (pode rodar de novo; refaz do mesmo jeito):
#   1. acha a pasta do Google Drive para computador (G:\Meu Drive ou parecido);
#   2. cria a tarefa "Backup Estacao", que roda backend\backup.js a cada 6 horas com este
#      usuário, sem abrir janela. Se o PC estiver desligado no horário, roda assim que der;
#   3. faz um backup agora e mostra o resultado.
#
# A tarefa roda com o usuário logado porque o Google Drive só existe na sessão dele.
# Se ninguém estiver logado, o backup não roda; ao entrar, ele roda e envia o atrasado.
param([string]$Pasta, [int]$Horas = 6)
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $raiz 'backend'
$tarefa = 'Backup Estacao'
function Passo($t) { ''; Write-Host "== $t" -ForegroundColor Cyan }

Passo 'Node.js'
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node -and (Test-Path "$env:ProgramFiles\nodejs\node.exe")) { $node = "$env:ProgramFiles\nodejs\node.exe" }
if (-not $node) { throw 'Node.js não encontrado (o servidor também precisa dele).' }
"Node.js em $node"

Passo 'Pasta do Google Drive'
if (-not $Pasta) {
  $candidatas = @()
  foreach ($d in Get-PSDrive -PSProvider FileSystem) {
    foreach ($n in 'Meu Drive', 'My Drive') { $candidatas += Join-Path $d.Root $n }
  }
  $candidatas += (Join-Path $env:USERPROFILE 'Meu Drive'), (Join-Path $env:USERPROFILE 'My Drive')
  $drive = $candidatas | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (-not $drive) {
    Write-Host 'Não achei a pasta "Meu Drive". Abra o Google Drive para computador, confira se está conectado' -ForegroundColor Yellow
    Write-Host 'e rode de novo, ou informe a pasta:  -Pasta "G:\Meu Drive\Backup Estacao Meteorologica"'
    exit 1
  }
  $Pasta = Join-Path $drive 'Backup Estacao Meteorologica'
}
if (-not (Test-Path -LiteralPath (Split-Path -Parent $Pasta))) { throw "A pasta $(Split-Path -Parent $Pasta) não existe." }
New-Item -ItemType Directory -Force -Path $Pasta | Out-Null
"Backups vão para: $Pasta"

Passo 'Tarefa agendada'
$usuario = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$script = Join-Path $backend 'backup.js'
# conhost --headless roda o node sem abrir janela na tela do servidor.
$acao = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" `
  -Argument "--headless `"$node`" `"$script`" --pasta `"$Pasta`"" -WorkingDirectory $backend
$inicio = (Get-Date).Date.AddMinutes(10)
$gatilhos = @(
  (New-ScheduledTaskTrigger -Once -At $inicio -RepetitionInterval (New-TimeSpan -Hours $Horas)),
  (New-ScheduledTaskTrigger -AtLogOn -User $usuario)
)
$gatilhos[1].Delay = 'PT5M'   # espera o Google Drive abrir depois do login
$conta = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Limited
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $tarefa -Action $acao -Trigger $gatilhos -Principal $conta -Settings $ajustes `
  -Description "Backup do banco da estação para $Pasta a cada $Horas h (backend\backup.js)." -Force | Out-Null
"Tarefa '$tarefa' criada para $usuario`: a cada $Horas h a partir de $($inicio.ToString('HH:mm')) e 5 min após o login."

Passo 'Primeiro backup'
Push-Location $backend
try { & $node $script --pasta $Pasta } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { Write-Host 'O backup terminou com erro (veja acima e backend\dados\backup.log).' -ForegroundColor Yellow; exit 1 }
''
Write-Host 'Backup automático ligado.' -ForegroundColor Green
'Confira na aba Servidor do painel (cartão Backup) ou em backend\dados\backup.log.'
"Para rodar agora: schtasks /Run /TN `"$tarefa`"   Para remover: schtasks /Delete /TN `"$tarefa`" /F"
