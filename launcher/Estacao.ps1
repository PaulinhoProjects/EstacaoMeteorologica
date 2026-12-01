# Painel do servidor da estacao (Windows PowerShell 5.1, sem dependencias).
# Ao abrir, liga o servidor se ele estiver desligado e mostra, a cada 15 s, o estado do
# servidor, da recepcao de dados, da estacao na rede local, da previsao e do banco.
# O servidor roda como processo proprio: fechar esta janela nao o desliga.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Painel -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][Painel.Dpi]::SetProcessDPIAware()
[System.Windows.Forms.Application]::EnableVisualStyles()

$novo = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\PainelEstacaoCiclus', [ref]$novo)
if (-not $novo) { [void][System.Windows.Forms.MessageBox]::Show('O painel da estação já está aberto.', 'Estação'); return }

# ---------- configuracao ----------
$raiz = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $raiz 'backend'
$cfgArq = Join-Path $backend 'config.json'
$cfg = $null
try { $cfg = (Get-Content $cfgArq -Raw -Encoding UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json } catch {}
$porta = if ($cfg -and $cfg.porta) { [int]$cfg.porta } else { 8787 }
$tokenLeitura = if ($cfg -and $cfg.token_leitura) { [string]$cfg.token_leitura } else { '' }
$bancoRel = if ($cfg -and $cfg.banco) { [string]$cfg.banco } else { 'dados/estacao.db' }
$bancoArq = if ([IO.Path]::IsPathRooted($bancoRel)) { $bancoRel } else { Join-Path $backend $bancoRel }
$logArq = Join-Path $backend 'dados\servidor.log'
$base = "http://localhost:$porta"
$estacaoUrl = 'http://estacao.local'
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
# No PC servidor, o servidor roda pela tarefa agendada "Servidor Estacao" (implantacao/instalar-servidor.ps1).
$nomeTarefa = 'Servidor Estacao'  # nao usar $tarefa: o ciclo abaixo usa $script:tarefa
$modoTarefa = [bool](Get-ScheduledTask -TaskName $nomeTarefa -ErrorAction SilentlyContinue)
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }

# Modo remoto: com launcher\painel.json neste PC, o painel so acompanha o servidor de
# outro PC da rede (nao liga nem para servidor aqui). Exemplo:
#   { "servidor": "http://192.168.0.120:8787", "estacao": "http://192.168.0.30",
#     "registro": "\\\\DESKTOP-O27EMEC\\EstacaoMeteorologica\\backend\\dados\\servidor.log" }
$remoto = $null
$painelArq = Join-Path $PSScriptRoot 'painel.json'
if (Test-Path $painelArq) {
  try {
    $pj = (Get-Content $painelArq -Raw -Encoding UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json
    if ($pj.servidor) { $remoto = ([string]$pj.servidor).TrimEnd('/'); $base = $remoto; $bancoArq = $null; $modoTarefa = $false }
    if ($pj.estacao) { $estacaoUrl = ([string]$pj.estacao).TrimEnd('/') }
    if ($pj.registro) { $logArq = [string]$pj.registro }
    if ($null -ne $pj.token_leitura) { $tokenLeitura = [string]$pj.token_leitura }
  } catch { [void][System.Windows.Forms.MessageBox]::Show("launcher\painel.json inválido: $($_.Exception.Message)", 'Estação') }
}
$ondeServidor = if ($remoto) { "Servidor remoto · $remoto" } else { "Servidor local · $base" }

# ---------- coleta em segundo plano (a janela nao trava enquanto espera a rede) ----------
$coleta = {
  param($base, $token, $porta, $estacaoUrl, $bancoArq, $remoto)
  function Obter($url, $tok, $ms) {
    $r = [System.Net.WebRequest]::Create($url)
    $r.Timeout = $ms; $r.ReadWriteTimeout = $ms; $r.Proxy = $null
    if ($tok) { $r.Headers['Authorization'] = "Bearer $tok" }
    $resp = $r.GetResponse()
    try { $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8); return ($sr.ReadToEnd() | ConvertFrom-Json) }
    finally { $resp.Close() }
  }
  $r = @{ hora = Get-Date }
  if (-not $remoto) { try {
    $c = Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction Stop | Select-Object -First 1
    $r.pid = $c.OwningProcess
    $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
    if ($p) { $r.proc = $p.ProcessName; try { $r.desde = $p.StartTime } catch {} }
  } catch {} }
  try { $r.cfg = Obter "$base/api/config" $token 3000 } catch { $r.erroApi = $_.Exception.InnerException.Message; if (-not $r.erroApi) { $r.erroApi = $_.Exception.Message } }
  if ($r.cfg) {
    try { $r.estacoes = @(Obter "$base/api/estacoes" $token 3000) } catch {}
    $e = $r.estacoes | Where-Object { $_.ultimo_contato } | Sort-Object ultimo_contato -Descending | Select-Object -First 1
    if ($e) { $r.estacao = $e; try { $r.atual = Obter "$base/api/estacoes/$($e.id)/atual" $token 3000 } catch {} }
    if ($r.cfg.previsao) { try { $r.prev = Obter "$base/api/previsao" $token 20000 } catch { $r.erroPrev = $true } }
  }
  try { $r.est = Obter "$estacaoUrl/dados" '' 4000 } catch {}
  if ($bancoArq) { try { $r.bancoBytes = (Get-ChildItem -Path "$bancoArq*" -ErrorAction Stop | Measure-Object Length -Sum).Sum } catch {} }
  $r
}

# ---------- formatacao ----------
$culturaBr = [Globalization.CultureInfo]::GetCultureInfo('pt-BR')
function Num($v, $casas = 1) { if ($null -eq $v) { return '--' }; return ([double]$v).ToString("N$casas", $culturaBr) }
function DeIso($s) { if (-not $s) { return $null }; return [DateTimeOffset]::Parse($s, [Globalization.CultureInfo]::InvariantCulture).LocalDateTime }
function DeUnix($s) { if (-not $s -or $s -le 0) { return $null }; return [DateTimeOffset]::FromUnixTimeSeconds([long]$s).LocalDateTime }
function Duracao($seg) {
  $seg = [long]$seg
  if ($seg -lt 60) { return "$seg s" }
  if ($seg -lt 3600) { return "$([math]::Floor($seg / 60)) min" }
  if ($seg -lt 86400) { return "$([math]::Floor($seg / 3600)) h $([math]::Floor(($seg % 3600) / 60)) min" }
  return "$([math]::Floor($seg / 86400)) d $([math]::Floor(($seg % 86400) / 3600)) h"
}
function Ha($dt) {
  if (-not $dt) { return 'nunca' }
  $s = ((Get-Date) - $dt).TotalSeconds
  if ($s -lt 0) { $s = 0 }
  if ($s -lt 86400) { return 'há ' + (Duracao $s) }
  return 'em ' + $dt.ToString('dd/MM HH:mm')
}
function Sinal($rssi) {
  if ($rssi -ge -60) { 'ótimo' } elseif ($rssi -ge -70) { 'bom' } elseif ($rssi -ge -80) { 'fraco' } else { 'muito fraco' }
}
function NomeEnvio($e, $cod) {
  switch ($e) {
    'em_dia' { 'em dia' }
    'enviando' { 'enviando registros atrasados' }
    'sem_wifi' { 'sem Wi-Fi' }
    'sem_cartao' { 'sem cartão' }
    'sem_config' { 'servidor não configurado na estação' }
    default {
      $motivo = switch ([string]$cod) { '-1' { 'servidor não atendeu' } '-11' { 'tempo esgotado' } '401' { 'token recusado' } '403' { 'token recusado' } default { "código $cod" } }
      "falhou ($motivo); a estação tenta de novo em até 10 min"
    }
  }
}

# ---------- janela ----------
$tmp = New-Object System.Windows.Forms.Form
$g = $tmp.CreateGraphics(); $esc = $g.DpiX / 96.0; $g.Dispose(); $tmp.Dispose()
function S([double]$n) { [int][math]::Round($n * $esc) }
function Cor($hex) { [System.Drawing.ColorTranslator]::FromHtml($hex) }
$VERDE = Cor '#16a34a'; $AMARELO = Cor '#d97706'; $VERMELHO = Cor '#dc2626'; $CINZA = Cor '#9ca3af'; $AZUL = Cor '#2563eb'

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Estação — painel do servidor'
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedSingle'; $form.MaximizeBox = $false
$form.AutoScaleMode = 'None'
$form.ClientSize = New-Object System.Drawing.Size((S 620), (S 680))
$form.BackColor = Cor '#f3f4f6'
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)

# Icone da janela: sol e nuvem desenhados aqui, sem arquivo externo.
function Desenhar-Icone([int]$t) {
  $bmp = New-Object System.Drawing.Bitmap($t, $t)
  $gr = [System.Drawing.Graphics]::FromImage($bmp); $gr.SmoothingMode = 'AntiAlias'
  $f = $t / 64.0
  $gr.FillEllipse((New-Object System.Drawing.SolidBrush (Cor '#1d4ed8')), 0, 0, $t - 1, $t - 1)
  $gr.FillEllipse((New-Object System.Drawing.SolidBrush (Cor '#fbbf24')), 30 * $f, 10 * $f, 22 * $f, 22 * $f)
  $b = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
  $gr.FillEllipse($b, 12 * $f, 28 * $f, 20 * $f, 20 * $f)
  $gr.FillEllipse($b, 22 * $f, 20 * $f, 24 * $f, 24 * $f)
  $gr.FillEllipse($b, 36 * $f, 30 * $f, 16 * $f, 16 * $f)
  $gr.FillRectangle($b, 20 * $f, 36 * $f, 24 * $f, 12 * $f)
  $gr.Dispose(); return $bmp
}
$form.Icon = [System.Drawing.Icon]::FromHandle((Desenhar-Icone 64).GetHicon())

$topo = New-Object System.Windows.Forms.Panel
$topo.Dock = 'Top'; $topo.Height = S 76; $topo.BackColor = Cor '#111827'
$form.Controls.Add($topo)
$logo = New-Object System.Windows.Forms.PictureBox
$logo.Image = Desenhar-Icone (S 44); $logo.SizeMode = 'AutoSize'; $logo.Location = New-Object System.Drawing.Point((S 16), (S 16))
$topo.Controls.Add($logo)
$lblNome = New-Object System.Windows.Forms.Label
$lblNome.ForeColor = [System.Drawing.Color]::White; $lblNome.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 14)
$lblNome.Location = New-Object System.Drawing.Point((S 72), (S 12)); $lblNome.Size = New-Object System.Drawing.Size((S 530), (S 30))
$lblNome.Text = if ($cfg -and $cfg.nome) { $cfg.nome } else { 'Estação Meteorológica' }
$topo.Controls.Add($lblNome)
$lblSub = New-Object System.Windows.Forms.Label
$lblSub.ForeColor = Cor '#9ca3af'
$lblSub.Location = New-Object System.Drawing.Point((S 74), (S 44)); $lblSub.Size = New-Object System.Drawing.Size((S 530), (S 22))
$lblSub.Text = $ondeServidor
$topo.Controls.Add($lblSub)

$linhas = @{}
$y = 90
foreach ($item in @(
    @('servidor', 'Servidor'),
    @('recepcao', 'Dados chegando da estação'),
    @('rede', 'Estação na rede local'),
    @('agora', 'Condições agora'),
    @('previsao', 'Previsão (Open-Meteo)'),
    @('banco', 'Banco de dados'))) {
  $card = New-Object System.Windows.Forms.Panel
  $card.BackColor = [System.Drawing.Color]::White
  $card.Location = New-Object System.Drawing.Point((S 14), (S $y)); $card.Size = New-Object System.Drawing.Size((S 592), (S 76))
  $dot = New-Object System.Windows.Forms.Label
  $dot.Text = [string][char]0x25CF; $dot.Font = New-Object System.Drawing.Font('Segoe UI', 18); $dot.ForeColor = $CINZA
  $dot.Location = New-Object System.Drawing.Point((S 8), (S 6)); $dot.Size = New-Object System.Drawing.Size((S 34), (S 36))
  $tit = New-Object System.Windows.Forms.Label
  $tit.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 10.5); $tit.Text = $item[1]
  $tit.Location = New-Object System.Drawing.Point((S 44), (S 8)); $tit.Size = New-Object System.Drawing.Size((S 210), (S 24))
  $res = New-Object System.Windows.Forms.Label
  $res.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 10.5); $res.TextAlign = 'TopRight'; $res.Text = '...'
  $res.Location = New-Object System.Drawing.Point((S 254), (S 8)); $res.Size = New-Object System.Drawing.Size((S 324), (S 24))
  $det = New-Object System.Windows.Forms.Label
  $det.ForeColor = Cor '#4b5563'; $det.Text = ''
  $det.Location = New-Object System.Drawing.Point((S 44), (S 33)); $det.Size = New-Object System.Drawing.Size((S 536), (S 40))
  $card.Controls.AddRange(@($dot, $tit, $res, $det))
  $form.Controls.Add($card)
  $linhas[$item[0]] = @{ dot = $dot; res = $res; det = $det }
  $y += 84
}

function Linha($chave, $cor, $resumo, $detalhe) {
  $l = $linhas[$chave]; $l.dot.ForeColor = $cor; $l.res.Text = $resumo; $l.res.ForeColor = if ($cor -eq $CINZA) { Cor '#6b7280' } else { $cor }; $l.det.Text = $detalhe
}

$barra = New-Object System.Windows.Forms.FlowLayoutPanel
$barra.Location = New-Object System.Drawing.Point((S 11), (S ($y + 2))); $barra.Size = New-Object System.Drawing.Size((S 604), (S 44))
$barra.WrapContents = $false
$form.Controls.Add($barra)
function Botao($texto, $largura, $acao) {
  $b = New-Object System.Windows.Forms.Button
  $b.Text = $texto; $b.Size = New-Object System.Drawing.Size((S $largura), (S 34)); $b.FlatStyle = 'System'
  $b.Add_Click($acao); $barra.Controls.Add($b); return $b
}

$rodape = New-Object System.Windows.Forms.Label
$rodape.ForeColor = Cor '#6b7280'
$rodape.Location = New-Object System.Drawing.Point((S 16), (S ($y + 50))); $rodape.Size = New-Object System.Drawing.Size((S 590), (S 22))
$rodape.Text = 'Fechar esta janela não desliga o servidor.'
$form.Controls.Add($rodape)

# ---------- acoes ----------
function Servidor-Pid {
  try { (Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction Stop | Select-Object -First 1).OwningProcess } catch { $null }
}
function Executar-Tarefa($acao) {
  # A tarefa roda como SYSTEM: iniciar e parar pedem confirmacao de administrador (UAC).
  try { Start-Process -FilePath 'schtasks.exe' -ArgumentList "/$acao /TN `"$nomeTarefa`"" -Verb RunAs -WindowStyle Hidden -Wait }
  catch { [void][System.Windows.Forms.MessageBox]::Show('Ação cancelada: é preciso confirmar como administrador.', 'Estação') }
  $script:proxima = (Get-Date).AddSeconds(2)
}
function Iniciar-Servidor {
  if (Servidor-Pid) { return }
  if ($modoTarefa) { Executar-Tarefa 'Run'; return }
  if (-not (Test-Path $node)) { [void][System.Windows.Forms.MessageBox]::Show("Node.js não encontrado em $node.", 'Estação'); return }
  New-Item -ItemType Directory -Force -Path (Split-Path $logArq) | Out-Null
  Add-Content -Path $logArq -Encoding UTF8 -Value ("==== {0} servidor iniciado pelo painel ====" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
  $cmd = '/c ""{0}" "{1}" >> "{2}" 2>&1"' -f $node, (Join-Path $backend 'servidor.js'), $logArq
  Start-Process -FilePath $env:ComSpec -ArgumentList $cmd -WorkingDirectory $backend -WindowStyle Hidden
  Linha 'servidor' $AMARELO 'Iniciando...' 'Aguardando o servidor abrir a porta.'
  $script:proxima = (Get-Date).AddSeconds(2)
}
function Parar-Servidor {
  $id = Servidor-Pid
  if (-not $id) { return }
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if (-not $p -or $p.ProcessName -ne 'node') {
    [void][System.Windows.Forms.MessageBox]::Show("A porta $porta está com outro programa ($($p.ProcessName)). Nada foi parado.", 'Estação'); return
  }
  $ok = [System.Windows.Forms.MessageBox]::Show("Parar o servidor?`n`nEnquanto ele estiver parado, a estação guarda as leituras no cartão e envia tudo quando ele voltar.", 'Estação', 'YesNo', 'Question')
  if ($ok -ne 'Yes') { return }
  if ($modoTarefa) { Executar-Tarefa 'End'; return }
  Stop-Process -Id $id -Force
  $script:proxima = (Get-Date).AddSeconds(1)
}

$btnServidor = Botao 'Iniciar servidor' 132 { if ($script:ligado) { Parar-Servidor } else { Iniciar-Servidor } }
[void](Botao 'Abrir painel' 112 { Start-Process $base })
[void](Botao 'Página da estação' 136 { Start-Process $estacaoUrl })
[void](Botao 'Ver registro' 100 { if (Test-Path $logArq) { Start-Process notepad.exe -ArgumentList "`"$logArq`"" } else { [void][System.Windows.Forms.MessageBox]::Show($(if ($remoto) { "Registro do servidor não acessível: $logArq" } else { 'Ainda não há registro: o servidor não foi iniciado por este painel.' }), 'Estação') } })
[void](Botao 'Atualizar' 84 { $script:proxima = Get-Date })
if ($remoto) { $btnServidor.Visible = $false }  # o servidor e ligado e desligado no proprio PC servidor

# ---------- exibicao ----------
$script:ligado = $false
function Mostrar($r) {
  $script:ligado = [bool]$r.pid
  if ($remoto) {
    if ($r.cfg) {
      Linha 'servidor' $VERDE 'Respondendo' ("PC servidor em $remoto · " + $(if ($r.cfg.previsao) { 'previsão ativa' } else { 'sem coordenadas para a previsão' }))
      if ($r.cfg.nome) { $lblNome.Text = $r.cfg.nome }
      $lblSub.Text = (@($r.cfg.local, $ondeServidor) | Where-Object { $_ }) -join ' · '
    } else {
      Linha 'servidor' $VERMELHO 'Sem resposta' "O PC servidor ($remoto) não respondeu: confira se está ligado e na rede. A estação guarda as leituras no cartão enquanto isso."
    }
  }
  $btnServidor.Text = if ($r.pid) { 'Parar servidor' } else { 'Iniciar servidor' }

  # Servidor (modo local)
  if ($remoto) {
  } elseif ($r.cfg) {
    $desde = if ($r.desde) { ' · ligado ' + (Ha $r.desde) } else { '' }
    $prev = if ($r.cfg.previsao) { 'previsão ativa' } else { 'sem coordenadas para a previsão' }
    Linha 'servidor' $VERDE 'Ligado' ("Processo $($r.proc) $($r.pid)$desde · $prev")
    if ($r.cfg.nome) { $lblNome.Text = $r.cfg.nome }
    $lblSub.Text = (@($r.cfg.local, "Servidor local · $base") | Where-Object { $_ }) -join ' · '
  } elseif ($r.pid) {
    Linha 'servidor' $AMARELO 'Não responde' ("A porta $porta está aberta por $($r.proc) $($r.pid), mas a API não respondeu: $($r.erroApi)")
  } else {
    Linha 'servidor' $VERMELHO 'Desligado' 'Clique em Iniciar servidor. A estação guarda as leituras no cartão enquanto isso.'
  }

  # Recepcao
  $e = $r.estacao
  if (-not $r.cfg) {
    Linha 'recepcao' $CINZA '--' 'Sem o servidor não há como saber.'
  } elseif (-not $e) {
    Linha 'recepcao' $AMARELO 'Nenhuma estação' 'A estação ainda não enviou nada a este servidor.'
  } else {
    $contato = DeIso $e.ultimo_contato; $leitura = DeIso $e.ultima_leitura
    $min = ((Get-Date) - $contato).TotalMinutes
    $cor = if ($min -le 3) { $VERDE } elseif ($min -le 15) { $AMARELO } else { $VERMELHO }
    $tot = ([long]$e.total_leituras).ToString('N0', $culturaBr)
    Linha 'recepcao' $cor ('Último envio ' + (Ha $contato)) ("$($e.id) · firmware $($e.firmware) · $tot leituras · última leitura de " + $(if ($leitura) { $leitura.ToString('dd/MM HH:mm') } else { '--' }))
  }

  # Estacao na rede local (consulta direta, sem passar pelo servidor)
  $d = $r.est
  if ($d) {
    $envio = NomeEnvio $d.envio $d.envio_erro
    $cor = switch ($d.envio) { 'em_dia' { $VERDE } 'enviando' { $VERDE } default { $AMARELO } }
    $hw = @()
    $hw += $(if ($d.sd_ok) { 'cartão ok' } else { 'SEM CARTÃO' })
    $hw += $(if ($d.rtc_ok) { 'relógio ok' } else { 'RELÓGIO COM FALHA' })
    $hw += $(if ($d.bmp_ok) { if ($d.bmp_end -eq 119) { 'BMP280 em 0x77 (conferir SDO)' } else { 'BMP280 ok' } } elseif ($d.bmp_estado -and $d.bmp_estado -ne 'ausente') { 'BMP280 ' + $(switch ($d.bmp_estado) { 'parado' { 'PARADO (não mede)' } 'congelado' { 'CONGELADO' } 'sem_medida' { 'AGUARDANDO MEDIDA' } default { 'FORA DA FAIXA' } }) + " (modo 0x{0:X2}, $($d.bmp_reconf) reconf.)" -f [int]$d.bmp_ctrl } elseif ($null -ne $d.i2c) { 'BMP280 SEM RESPOSTA (I²C: ' + $(if ($d.i2c) { $d.i2c } else { 'nenhum' }) + ')' } else { 'BMP280 SEM RESPOSTA' })
    $hw += $(if ($d.dht_ok) { 'DHT22 ok' } else { 'DHT22 sem leitura' })
    if (-not ($d.sd_ok -and $d.rtc_ok -and $d.bmp_ok -and $d.dht_ok)) { $cor = $AMARELO }
    Linha 'rede' $cor ('Envio: ' + ($envio -split ';')[0]) ("Wi-Fi $($d.wifi_ssid) $($d.wifi_rssi) dBm ($(Sinal $d.wifi_rssi)) · IP $($d.wifi_ip) · ligada há $(Duracao $d.uptime_s) · v$($d.versao)`n" + ($hw -join ' · ') + $(if ($d.envio -notin 'em_dia', 'enviando') { " · $envio" } else { '' }))
  } else {
    Linha 'rede' $CINZA 'Sem acesso direto' "Não respondeu em $estacaoUrl. É o esperado se ela estiver em outra rede; se estiver em casa, confira se está ligada."
  }

  # Condicoes agora
  $a = $r.atual
  if ($a) {
    $m = $a.medidos; $c = $a.calculados
    $quando = DeIso $a.utc
    $velha = ((Get-Date) - $quando).TotalMinutes -gt 15
    $vento = if ($null -ne $m.vento_kmh) { "vento $(Num $m.vento_kmh) km/h $($m.direcao)" } else { 'vento --' }
    Linha 'agora' $(if ($velha) { $AMARELO } else { $AZUL }) ("$(Num $m.temp_c) °C · $(Num $m.umid_pct 0) %") `
      ($(if ($null -ne $c.pressao_mar_hpa) { "Pressão $(Num $c.pressao_mar_hpa 0) hPa ($($c.tendencia_pressao))" } else { 'Pressão: sem sensor (painel web mostra a do modelo)' }) + " · $vento · chuva hoje $(Num $c.chuva_hoje_mm) mm`nLeitura de " + $quando.ToString('dd/MM HH:mm') + $(if ($velha) { ' — desatualizada' } else { '' }))
  } else {
    Linha 'agora' $CINZA '--' 'Sem leituras nas últimas 24 h.'
  }

  # Previsao
  if (-not $r.cfg) {
    Linha 'previsao' $CINZA '--' ''
  } elseif (-not $r.cfg.previsao) {
    Linha 'previsao' $CINZA 'Desativada' 'Informe latitude e longitude em backend\config.json.'
  } elseif ($r.prev) {
    $obt = DeIso $r.prev.obtida
    $hoje = $r.prev.dias | Where-Object { -not $_.passado } | Select-Object -First 1
    $resumoHoje = if ($hoje) { "Hoje: $(Num $hoje.tmin_c 0)° a $(Num $hoje.tmax_c 0)°, chuva $(Num $hoje.chuva_mm) mm ($($hoje.prob_chuva_pct) %)" } else { '' }
    if ($r.prev.desatualizada) { Linha 'previsao' $AMARELO 'Sem atualização' ("A última consulta falhou; mostrando a de " + $obt.ToString('HH:mm') + ". $resumoHoje") }
    else { Linha 'previsao' $VERDE ('Atualizada ' + (Ha $obt)) "$resumoHoje · consulta a cada 30 min" }
  } else {
    Linha 'previsao' $VERMELHO 'Indisponível' ('O Open-Meteo não respondeu. Confira a internet ' + $(if ($remoto) { 'do PC servidor.' } else { 'deste PC.' }))
  }

  # Banco
  if ($remoto) {
    $tot = if ($r.estacao) { ([long]$r.estacao.total_leituras).ToString('N0', $culturaBr) + ' leituras' } else { '--' }
    Linha 'banco' $CINZA $tot 'No PC servidor (o tamanho do arquivo aparece no painel de lá).'
  } else {
    $mb = if ($r.bancoBytes) { (Num ($r.bancoBytes / 1MB) 1) + ' MB' } else { '--' }
    Linha 'banco' $CINZA $mb $bancoArq
  }

  $rodape.Text = 'Atualizado às ' + $r.hora.ToString('HH:mm:ss') + ' · a cada 15 s · ' + $(if ($remoto) { 'só acompanha o PC servidor.' } else { 'fechar esta janela não desliga o servidor.' })
}

# ---------- ciclo ----------
$script:tarefa = $null; $script:assinc = $null; $script:proxima = Get-Date
$relogio = New-Object System.Windows.Forms.Timer
$relogio.Interval = 500
$relogio.Add_Tick({
  if ($script:tarefa) {
    if (-not $script:assinc.IsCompleted) { return }
    try { $saida = $script:tarefa.EndInvoke($script:assinc); if ($saida.Count) { Mostrar $saida[0] } }
    catch { $rodape.Text = 'Erro ao atualizar: ' + $_.Exception.Message }
    finally { $script:tarefa.Dispose(); $script:tarefa = $null; $script:proxima = (Get-Date).AddSeconds(15) }
    return
  }
  if ((Get-Date) -lt $script:proxima) { return }
  $script:tarefa = [powershell]::Create().AddScript($coleta).AddArgument($base).AddArgument($tokenLeitura).AddArgument($porta).AddArgument($estacaoUrl).AddArgument($bancoArq).AddArgument($remoto)
  $script:assinc = $script:tarefa.BeginInvoke()
})

$form.Add_Shown({
  if (-not $remoto -and -not $modoTarefa -and -not (Servidor-Pid)) { Iniciar-Servidor }  # no PC servidor a tarefa agendada cuida disso
  $relogio.Start()
})
$form.Add_FormClosed({ $relogio.Stop(); $mutex.ReleaseMutex() })
[void]$form.ShowDialog()
