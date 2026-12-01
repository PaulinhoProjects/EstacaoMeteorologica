# Instala o túnel Cloudflare (endereço fixo) como serviço do Windows no PC servidor.
# Rode no PowerShell COMO ADMINISTRADOR, depois de criar o túnel no painel da Cloudflare
# (passo a passo em docs/migracao-servidor.md):
#   powershell -ExecutionPolicy Bypass -File C:\EstacaoMeteorologica\implantacao\instalar-tunel.ps1
#
# O script pede o token do túnel (o texto longo que o painel mostra depois de
# "cloudflared service install"). O token fica só no serviço do Windows: não é gravado
# no projeto nem mostrado na tela.
#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'

$cf = (Get-Command cloudflared.exe -ErrorAction SilentlyContinue).Source
if (-not $cf) {
  foreach ($c in @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe")) { if (Test-Path $c) { $cf = $c } }
}
if (-not $cf) {
  Write-Host 'cloudflared não encontrado. Instale e rode este script de novo:' -ForegroundColor Yellow
  Write-Host '  winget install --id Cloudflare.cloudflared'
  exit 1
}
"cloudflared: $cf"

if (Get-Service cloudflared -ErrorAction SilentlyContinue) {
  Write-Host 'O serviço cloudflared já existe. Para trocar o token, remova antes: cloudflared service uninstall' -ForegroundColor Yellow
  Get-Service cloudflared | Format-Table Name, Status, StartType -AutoSize
  exit 0
}

$seguro = Read-Host 'Cole o token do túnel (não aparece na tela)' -AsSecureString
$token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro))
$token = $token.Trim()
if ($token -match '^cloudflared') { $token = ($token -split '\s+')[-1] }  # aceita o comando inteiro colado
if ($token.Length -lt 50) { throw 'Token curto demais: copie o texto completo do painel da Cloudflare.' }
& $cf service install $token
Remove-Variable token, seguro
Start-Sleep -Seconds 5
Get-Service cloudflared | Format-Table Name, Status, StartType -AutoSize
'Confira no painel da Cloudflare se o túnel aparece como HEALTHY e abra o endereço público no navegador.'
