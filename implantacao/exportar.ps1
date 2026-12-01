# Copia o sistema da estação para o PC servidor (pasta compartilhada na rede).
# Roda no PC atual, com o servidor ligado: o banco é copiado por um instantâneo
# consistente (VACUUM INTO), sem parar a coleta.
#
# Uso:
#   powershell -ExecutionPolicy Bypass -File implantacao\exportar.ps1 -Destino \\SERVIDOR\EstacaoMeteorologica
#
# Copia: backend (com config.json), frontend, launcher, implantacao, docs, tests,
# firmware (sem as pastas build) e os arquivos da raiz. Não copia atalhos (.lnk),
# que o instalador recria com os caminhos do PC servidor.
# Proteção: se o destino já tiver um banco, nada é copiado (use -SubstituirBanco
# somente se tiver certeza de que o banco de lá pode ser trocado).
param(
  [Parameter(Mandatory = $true)][string]$Destino,
  [switch]$SubstituirBanco
)
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $raiz 'backend'

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
if (-not (Test-Path $node)) { throw "Node.js não encontrado ($node)." }

if (-not (Test-Path $Destino)) {
  New-Item -ItemType Directory -Path $Destino -Force | Out-Null
}
$bancoDestino = Join-Path $Destino 'backend\dados\estacao.db'
if ((Test-Path $bancoDestino) -and -not $SubstituirBanco) {
  throw "O destino já tem um banco ($bancoDestino). Nada foi copiado. Use -SubstituirBanco só se esse banco puder ser trocado."
}

# 1. Instantâneo do banco (o servidor pode continuar rodando).
$cfg = (Get-Content (Join-Path $backend 'config.json') -Raw -Encoding UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json
$bancoRel = if ($cfg.banco) { [string]$cfg.banco } else { 'dados/estacao.db' }
$banco = if ([IO.Path]::IsPathRooted($bancoRel)) { $bancoRel } else { Join-Path $backend $bancoRel }
$instantaneo = Join-Path $env:TEMP 'estacao-exportar.db'
$resumo = & $node --no-warnings (Join-Path $PSScriptRoot 'instantaneo.js') $banco $instantaneo
if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar o instantâneo do banco.' }
"Banco: $resumo"

# 2. Arquivos do sistema.
$excluirPastas = @((Join-Path $backend 'dados'), 'build', '.git', 'node_modules', '.claude')
& robocopy $raiz $Destino /E /XD @excluirPastas /XF '*.lnk' 'painel.json' /R:2 /W:2 /NFL /NDL /NP /NJH | Out-Host
if ($LASTEXITCODE -ge 8) { throw "Falha na cópia (robocopy $LASTEXITCODE)." }

# 3. Banco no destino.
New-Item -ItemType Directory -Path (Split-Path $bancoDestino) -Force | Out-Null
Copy-Item $instantaneo $bancoDestino -Force
Remove-Item $instantaneo -Force
""
"Pronto. Sistema e banco copiados para $Destino"
"No PC servidor, rode como administrador: implantacao\instalar-servidor.ps1"
