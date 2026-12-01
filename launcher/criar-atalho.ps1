# Cria o atalho "Estação Ciclus" para o painel do servidor, com icone proprio.
# Uso: powershell -ExecutionPolicy Bypass -File launcher\criar-atalho.ps1 [-AreaDeTrabalho]
#   sem opcao: atalho na pasta do projeto; -AreaDeTrabalho: tambem na Area de Trabalho.
param([switch]$AreaDeTrabalho)
Add-Type -AssemblyName System.Drawing
$pasta = $PSScriptRoot
$raiz = Split-Path -Parent $pasta
$ico = Join-Path $pasta 'estacao.ico'

# Icone 256 px (sol e nuvem) gravado como PNG dentro de um .ico.
$t = 256; $f = $t / 64.0
$bmp = New-Object System.Drawing.Bitmap($t, $t)
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode = 'AntiAlias'
$cor = { param($h) New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($h)) }
$g.FillEllipse((& $cor '#1d4ed8'), 0, 0, $t - 1, $t - 1)
$g.FillEllipse((& $cor '#fbbf24'), 30 * $f, 10 * $f, 22 * $f, 22 * $f)
$b = & $cor '#ffffff'
$g.FillEllipse($b, 12 * $f, 28 * $f, 20 * $f, 20 * $f)
$g.FillEllipse($b, 22 * $f, 20 * $f, 24 * $f, 24 * $f)
$g.FillEllipse($b, 36 * $f, 30 * $f, 16 * $f, 16 * $f)
$g.FillRectangle($b, 20 * $f, 36 * $f, 24 * $f, 12 * $f)
$g.Dispose()
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $png = $ms.ToArray()
$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter($out)
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]1)                  # cabecalho: icone, 1 imagem
$w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0)   # 256x256, sem paleta
$w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$png.Length); $w.Write([uint32]22)
$w.Write($png); $w.Flush()
[System.IO.File]::WriteAllBytes($ico, $out.ToArray())

$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$destinos = @(Join-Path $raiz 'Estação Ciclus.lnk')
if ($AreaDeTrabalho) { $destinos += Join-Path ([Environment]::GetFolderPath('Desktop')) 'Estação Ciclus.lnk' }
$shell = New-Object -ComObject WScript.Shell
foreach ($d in $destinos) {
  $l = $shell.CreateShortcut($d)
  $l.TargetPath = $ps
  $l.Arguments = '-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $pasta 'Estacao.ps1') + '"'
  $l.WorkingDirectory = $raiz
  $l.IconLocation = "$ico,0"
  $l.Description = 'Painel do servidor da estação: liga o servidor e mostra o estado'
  $l.Save()
  "Atalho criado: $d"
}
