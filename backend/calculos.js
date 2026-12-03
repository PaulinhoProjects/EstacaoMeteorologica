// Valores calculados no servidor a partir dos medidos. Tudo o que sai daqui e marcado
// como calculado na API e na pagina; o banco guarda so o que a estacao mediu.
'use strict';

const fin = v => typeof v === 'number' && Number.isFinite(v);
const arred = (v, c) => (fin(v) ? Math.round(v * 10 ** c) / 10 ** c : null);

// Pressao no local com o ajuste do sensor informado no painel da estacao.
const ESTADO_PRESSAO_ESTIMADA = 0x40;

function pressaoLocal(p, meta) {
  return fin(p) ? p + (meta?.pressao_ajuste_hpa || 0) : null;
}

// Pressao ao nivel do mar pela atmosfera padrao (mesma formula do painel da estacao).
function pressaoMar(pLocal, altitude) {
  if (!fin(pLocal) || !fin(altitude) || altitude === 0) return null;
  return pLocal * Math.pow(1 - 0.0065 * altitude / 288.15, -5.255);
}

// Ponto de orvalho (Magnus, coeficientes de Sonntag 1990; -45 a 60 °C).
function pontoOrvalho(t, u) {
  if (!fin(t) || !fin(u) || u <= 0 || u > 100) return null;
  const a = 17.62, b = 243.12, g = Math.log(u / 100) + a * t / (b + t);
  return b * g / (a - g);
}

// Sensacao termica: indice de calor (NOAA) com calor e umidade, vento frio (Environment
// Canada) com frio e vento; fora dessas faixas devolve null (sensacao = temperatura).
function sensacao(t, u, v) {
  if (!fin(t)) return null;
  if (t >= 27 && fin(u) && u >= 40) {
    const f = t * 9 / 5 + 32;
    const hi = -42.379 + 2.04901523 * f + 10.14333127 * u - 0.22475541 * f * u - 6.83783e-3 * f * f
      - 5.481717e-2 * u * u + 1.22874e-3 * f * f * u + 8.5282e-4 * f * u * u - 1.99e-6 * f * f * u * u;
    return (hi - 32) * 5 / 9;
  }
  if (t <= 10 && fin(v) && v > 4.8) {
    const p = Math.pow(v, 0.16);
    return 13.12 + 0.6215 * t - 11.37 * p + 0.3965 * t * p;
  }
  return null;
}

// Tendencia barometrica: diferenca de pressao em 3 h (hPa).
function tendencia(d) {
  if (!fin(d)) return null;
  const a = Math.abs(d), sentido = d > 0 ? 'subindo' : 'caindo';
  return a < 0.5 ? 'estável' : a < 2 ? sentido + ' devagar' : a < 3.5 ? sentido : sentido + ' rápido';
}

// Risco de geada pela minima prevista do ar a 2 m (na relva pode ficar 3-5 °C mais frio
// em noites limpas e sem vento).
function riscoGeada(tmin) {
  if (!fin(tmin)) return null;
  return tmin <= 1 ? 'alto' : tmin <= 3 ? 'moderado' : tmin <= 5 ? 'baixo' : null;
}

const DIRECOES = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
const nomeDirecao = g => (fin(g) && g >= 0 ? DIRECOES[Math.round(g / 45) % 8] : null);

// Inicio do dia local (fuso em minutos, ex.: -180) que contem o instante t (s).
function inicioDia(t, fuso) {
  const f = fuso * 60;
  return Math.floor((t + f) / 86400) * 86400 - f;
}

function estatistica(vals) {
  const v = vals.filter(fin);
  if (!v.length) return { min: null, max: null, media: null };
  let s = 0, mn = Infinity, mx = -Infinity;
  for (const x of v) { s += x; if (x < mn) mn = x; if (x > mx) mx = x; }
  return { min: mn, max: mx, media: s / v.length };
}

// Direcao predominante: a mais frequente entre os minutos com vento.
function predominante(linhas) {
  const n = new Map();
  for (const l of linhas) if (fin(l.biruta_graus) && l.vento_kmh > 0) n.set(l.biruta_graus, (n.get(l.biruta_graus) || 0) + 1);
  let melhor = null, q = 0;
  for (const [g, c] of n) if (c > q) { melhor = g; q = c; }
  return melhor;
}

const somaChuva = linhas => linhas.reduce((s, l) => s + (fin(l.chuva_mm) ? l.chuva_mm : 0), 0);

// Agrupa as leituras em intervalos de 'passo' segundos alinhados ao fuso local.
// Cada leitura pertence ao intervalo do instante (utc - 1): o utc marca o fim do minuto.
function agregar(linhas, passo, fuso, meta) {
  const f = fuso * 60, grupos = new Map();
  for (const l of linhas) {
    const k = Math.floor((l.utc - 1 + f) / passo);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(l);
  }
  const alt = meta?.altitude_m;
  return [...grupos.entries()].sort((a, b) => a[0] - b[0]).map(([k, g]) => {
    const t = estatistica(g.map(l => l.dht_temp_c));
    const u = estatistica(g.map(l => l.dht_umid_pct));
    const p = estatistica(g.map(l => pressaoLocal(l.bmp_pressao_hpa, meta)));
    const v = estatistica(g.map(l => l.vento_kmh));
    const pm = alt ? estatistica(g.map(l => pressaoMar(pressaoLocal(l.bmp_pressao_hpa, meta), alt))) : null;
    return {
      inicio: k * passo - f,
      fim: (k + 1) * passo - f,
      minutos: g.length,
      temp_c: { min: arred(t.min, 1), max: arred(t.max, 1), media: arred(t.media, 1) },
      umid_pct: { min: arred(u.min, 1), max: arred(u.max, 1), media: arred(u.media, 1) },
      pressao_local_hpa: { min: arred(p.min, 1), max: arred(p.max, 1), media: arred(p.media, 1) },
      pressao_mar_hpa: pm ? { min: arred(pm.min, 1), max: arred(pm.max, 1), media: arred(pm.media, 1) } : null,
      chuva_mm: arred(somaChuva(g), 2),
      vento_kmh: { media: arred(v.media, 1), max: arred(v.max, 1) },
      direcao_predominante: predominante(g),
    };
  });
}

// Situacao atual: ultima leitura, calculados e totais do dia local.
function atual(linhas, agora, fuso, meta) {
  const u = linhas[linhas.length - 1];
  if (!u) return null;
  const desde = t0 => linhas.filter(l => l.utc > t0);
  const hoje = desde(inicioDia(agora, fuso));
  const th = estatistica(hoje.map(l => l.dht_temp_c));
  const uh = estatistica(hoje.map(l => l.dht_umid_pct));
  const pl = pressaoLocal(u.bmp_pressao_hpa, meta);
  const vh = estatistica(desde(agora - 3600).map(l => l.vento_kmh));
  const c10 = somaChuva(desde(agora - 600));
  // Pressao estimada pela estacao (bit 0x40 do estado): BMP280 sem temperatura, compensado com a do DHT22.
  const estimada = l => ((l.estado || 0) & ESTADO_PRESSAO_ESTIMADA) !== 0;
  // Pressao de 3 h atras: a leitura mais proxima entre 2h50 e 3h10 antes da ultima, do mesmo tipo
  // (medida ou estimada), para a tendencia nao comparar grandezas de origens diferentes.
  let p3 = null;
  for (const l of linhas) if (Math.abs(l.utc - (u.utc - 10800)) <= 600 && fin(l.bmp_pressao_hpa) && estimada(l) === estimada(u) && (!p3 || Math.abs(l.utc - u.utc + 10800) < Math.abs(p3.utc - u.utc + 10800))) p3 = l;
  const dp = p3 && fin(u.bmp_pressao_hpa) ? u.bmp_pressao_hpa - p3.bmp_pressao_hpa : null;
  return {
    utc: u.utc,
    atraso_s: agora - u.utc,
    medidos: {
      temp_c: u.dht_temp_c, umid_pct: u.dht_umid_pct, pressao_hpa: u.bmp_pressao_hpa, vento_kmh: u.vento_kmh,
      direcao_graus: u.biruta_graus, direcao: nomeDirecao(u.biruta_graus), chuva_mm_minuto: u.chuva_mm,
      temp_caixa_c: u.bmp_temp_c, estado: u.estado,
    },
    calculados: {
      pressao_local_hpa: arred(pl, 1),
      pressao_mar_hpa: arred(pressaoMar(pl, meta?.altitude_m), 1),
      pressao_estimada: fin(pl) && estimada(u),
      ponto_orvalho_c: arred(pontoOrvalho(u.dht_temp_c, u.dht_umid_pct), 1),
      chuva_10min_mm: arred(c10, 2),
      intensidade_mm_h: arred(c10 * 6, 1),
      chuva_1h_mm: arred(somaChuva(desde(agora - 3600)), 2),
      chuva_hoje_mm: arred(somaChuva(hoje), 2),
      chuva_24h_mm: arred(somaChuva(desde(agora - 86400)), 2),
      temp_min_hoje_c: arred(th.min, 1), temp_max_hoje_c: arred(th.max, 1),
      umid_min_hoje_pct: arred(uh.min, 1), umid_max_hoje_pct: arred(uh.max, 1),
      vento_max_1h_kmh: arred(vh.max, 1),
      chovendo: c10 > 0,
      sensacao_c: arred(sensacao(u.dht_temp_c, u.dht_umid_pct, u.vento_kmh), 1),
      pressao_3h_hpa: arred(dp, 1),
      tendencia_pressao: tendencia(dp),
    },
    minutos_24h: desde(agora - 86400).length,
  };
}

// Rosa dos ventos: % do tempo por direcao (8 setores) e faixa de velocidade.
const FAIXAS_VENTO = [1, 5, 12, 20]; // km/h: calmo < 1; 1-5; 5-12; 12-20; > 20
function rosaVentos(linhas) {
  const setores = Array.from({ length: 8 }, (_, i) => ({ graus: i * 45, faixas: [0, 0, 0, 0] }));
  let calmo = 0, n = 0;
  for (const l of linhas) {
    if (!fin(l.v)) continue;
    n++;
    if (l.v < FAIXAS_VENTO[0] || !fin(l.g) || l.g < 0) { calmo++; continue; }
    const f = l.v < 5 ? 0 : l.v < 12 ? 1 : l.v < 20 ? 2 : 3;
    setores[Math.round(l.g / 45) % 8].faixas[f]++;
  }
  const pct = x => (n ? arred(100 * x / n, 1) : 0);
  return { minutos: n, faixas_kmh: FAIXAS_VENTO, calmo_pct: pct(calmo),
    setores: setores.map(s => ({ graus: s.graus, direcao: DIRECOES[s.graus / 45], pct: pct(s.faixas.reduce((a, b) => a + b, 0)), faixas_pct: s.faixas.map(pct) })) };
}

// ---------- estacao x modelo ----------
// Medido por hora, no mesmo criterio do modelo: temperatura, umidade e vento sao valores da
// hora cheia (media dos minutos a ate 30 min dela); chuva e o total da hora que termina nela.
function medidoPorHora(linhas) {
  const inst = new Map(), chuva = new Map();
  for (const l of linhas) {
    const ki = Math.round((l.utc - 30) / 3600) * 3600, kc = Math.ceil(l.utc / 3600) * 3600;
    if (!inst.has(ki)) inst.set(ki, { t: 0, nt: 0, u: 0, nu: 0, v: 0, nv: 0 });
    const a = inst.get(ki);
    if (fin(l.dht_temp_c)) { a.t += l.dht_temp_c; a.nt++; }
    if (fin(l.dht_umid_pct)) { a.u += l.dht_umid_pct; a.nu++; }
    if (fin(l.vento_kmh)) { a.v += l.vento_kmh; a.nv++; }
    if (!chuva.has(kc)) chuva.set(kc, { s: 0, n: 0 });
    const c = chuva.get(kc);
    if (fin(l.chuva_mm)) { c.s += l.chuva_mm; c.n++; }
  }
  const out = new Map(), minimo = 30;
  for (const k of new Set([...inst.keys(), ...chuva.keys()])) {
    const a = inst.get(k), c = chuva.get(k);
    out.set(k, {
      temp_c: a && a.nt >= minimo ? arred(a.t / a.nt, 1) : null,
      umid_pct: a && a.nu >= minimo ? arred(a.u / a.nu, 0) : null,
      vento_kmh: a && a.nv >= minimo ? arred(a.v / a.nv, 1) : null,
      chuva_mm: c && c.n >= 50 ? arred(c.s, 2) : null,
    });
  }
  return out;
}

const VARS_COMP = ['temp_c', 'umid_pct', 'vento_kmh', 'chuva_mm'];
const pegar = r => (r ? Object.fromEntries(VARS_COMP.map(v => [v, r[v] ?? null])) : null);

// Compara as leituras com as previsoes gravadas. 'modelo' = valor do modelo para a propria
// hora; 'p24' = previsao emitida cerca de 24 h antes (21 a 27 h).
function comparar(leituras, previsoes, fuso, de, ate) {
  const med = medidoPorHora(leituras), porAlvo = new Map();
  for (const p of previsoes) { if (!porAlvo.has(p.alvo)) porAlvo.set(p.alvo, []); porAlvo.get(p.alvo).push(p); }
  const horas = [];
  for (const [alvo, ps] of [...porAlvo.entries()].sort((a, b) => a[0] - b[0])) {
    if (alvo <= de || alvo > ate) continue;
    const m = med.get(alvo);
    if (!m) continue;
    let modelo = ps.find(p => p.obtida === alvo) || null;
    if (!modelo) modelo = ps.filter(p => alvo - p.obtida >= 0 && alvo - p.obtida <= 3 * 3600).sort((a, b) => a.obtida - b.obtida).pop() || null;
    let p24 = null;
    for (const p of ps) {
      const d = alvo - p.obtida;
      if (d >= 21 * 3600 && d <= 27 * 3600 && (!p24 || Math.abs(d - 86400) < Math.abs(alvo - p24.obtida - 86400))) p24 = p;
    }
    horas.push({ t: alvo, medido: m, modelo: pegar(modelo), p24: pegar(p24) });
  }
  const f = fuso * 60, diaDe = t => Math.floor((t - 1 + f) / 86400);
  const estat = fonte => {
    const r = {};
    for (const v of ['temp_c', 'umid_pct', 'vento_kmh']) {
      let n = 0, s = 0, sa = 0;
      for (const h of horas) { const a = h[fonte]?.[v], b = h.medido[v]; if (fin(a) && fin(b)) { n++; s += a - b; sa += Math.abs(a - b); } }
      const c = v === 'umid_pct' ? 0 : 1;
      r[v] = { horas: n, vies: n ? arred(s / n, c) : null, erro_medio: n ? arred(sa / n, c) : null };
    }
    // Chuva por dia local: totais e acerto de "choveu ou nao" (1 mm ou mais), em dias com 20 h ou mais.
    const dias = new Map();
    for (const h of horas) {
      const a = h[fonte]?.chuva_mm, b = h.medido.chuva_mm;
      if (!fin(a) || !fin(b)) continue;
      const k = diaDe(h.t);
      if (!dias.has(k)) dias.set(k, { m: 0, p: 0, n: 0 });
      const d = dias.get(k); d.m += b; d.p += a; d.n++;
    }
    let completos = 0, acertos = 0, tm = 0, tp = 0;
    for (const d of dias.values()) { tm += d.m; tp += d.p; if (d.n >= 20) { completos++; if ((d.m >= 1) === (d.p >= 1)) acertos++; } }
    r.chuva_mm = { medido_total: arred(tm, 1), previsto_total: arred(tp, 1), dias: completos, dias_acerto: acertos };
    return r;
  };
  // Resumo diario: chuva e extremos de temperatura medidos x modelo x previsao de 24 h.
  const dm = new Map();
  for (const h of horas) {
    const k = diaDe(h.t);
    if (!dm.has(k)) dm.set(k, { inicio: k * 86400 - f, medido: [], modelo: [], p24: [] });
    const d = dm.get(k);
    for (const fo of ['medido', 'modelo', 'p24']) if (h[fo]) d[fo].push(h[fo]);
  }
  const resumoDia = l => {
    if (!l.length) return null;
    const t = l.map(x => x.temp_c).filter(fin), c = l.map(x => x.chuva_mm).filter(fin);
    return { tmin_c: t.length ? Math.min(...t) : null, tmax_c: t.length ? Math.max(...t) : null,
      chuva_mm: c.length ? arred(c.reduce((a, b) => a + b, 0), 1) : null, horas: l.length };
  };
  const diario = [...dm.values()].sort((a, b) => a.inicio - b.inicio)
    .map(d => ({ inicio: d.inicio, medido: resumoDia(d.medido), modelo: resumoDia(d.modelo), p24: resumoDia(d.p24) }));
  return { horas, diario, estatisticas: { modelo: estat('modelo'), p24: estat('p24') } };
}

// ---------- disponibilidade ----------
// A estacao grava um registro por minuto no cartao e envia ao servidor; se o servidor ou a
// rede caem, ela envia depois o que ficou guardado. Por isso:
//  - minuto sem registro no banco = dado perdido (a estacao estava desligada ou travada);
//  - registro recebido muito depois da hora dele = recuperado do cartao (nada perdido);
//  - tempo ligada (uptime) menor que no registro anterior = a estacao reiniciou.
const LACUNA_S = 90;        // intervalo normal entre registros: 60 s
const ATRASO_S = 300;       // recebido mais de 5 min depois: veio do cartao
function disponibilidade(linhas, de, ate, primeiraDeTodas) {
  const eventos = [];
  let perdidosMin = 0, reinicios = 0, recuperados = 0;
  for (let i = 1; i < linhas.length; i++) {
    const a = linhas[i - 1], b = linhas[i];
    const perdidos = Math.max(0, Math.round((b.utc - a.utc) / 60) - 1);
    perdidosMin += perdidos;
    if (fin(a.uptime_s) && fin(b.uptime_s) && b.uptime_s < a.uptime_s) {
      reinicios++;
      const ligou = b.utc - b.uptime_s;
      eventos.push({ tipo: 'reinicio', utc: ligou, desligada_s: Math.max(0, ligou - a.utc), perdidos });
    } else if (b.utc - a.utc > LACUNA_S) {
      eventos.push({ tipo: 'lacuna', utc: a.utc, fim: b.utc, perdidos });
    }
  }
  let ep = null;
  for (const l of linhas) {
    if (!fin(l.recebido) || l.recebido - l.utc <= ATRASO_S) continue;
    recuperados++;
    if (ep && l.utc - ep.fim <= ATRASO_S) { ep.fim = l.utc; ep.registros++; ep.entregue = Math.max(ep.entregue, l.recebido); }
    else { ep = { tipo: 'recuperado', utc: l.utc, fim: l.utc, registros: 1, entregue: l.recebido }; eventos.push(ep); }
  }
  // Periodo esperado: do inicio da janela (ou do primeiro registro de todos) ate agora.
  const ult = linhas[linhas.length - 1];
  const inicio = Math.max(de, fin(primeiraDeTodas) ? primeiraDeTodas - 60 : (linhas[0] ? linhas[0].utc - 60 : ate));
  if (ult && ate - ult.utc > 180) {
    const semDados = Math.floor((ate - ult.utc) / 60);
    perdidosMin += semDados;
    eventos.push({ tipo: 'sem_dados', utc: ult.utc, fim: ate, perdidos: semDados });
  }
  // Inicio da janela sem registros (a estacao ja estava parada antes dela).
  if (linhas[0] && linhas[0].utc - inicio > LACUNA_S) {
    const antes = Math.round((linhas[0].utc - inicio) / 60) - 1;
    perdidosMin += antes;
    eventos.push({ tipo: 'lacuna', utc: inicio, fim: linhas[0].utc, perdidos: antes });
  }
  const esperados = Math.max(0, Math.round((ate - inicio) / 60));
  eventos.sort((x, y) => y.utc - x.utc);
  return {
    de: inicio, ate, esperados, registrados: linhas.length, perdidos_min: perdidosMin, reinicios, recuperados,
    cobertura_pct: esperados ? arred(Math.min(100, (linhas.length / esperados) * 100), 2) : null,
    ultimo_registro: ult ? ult.utc : null, eventos,
  };
}

// ---------- sinais de mudanca do tempo ----------
// Avisos tirados das medidas da propria estacao, com o modelo como apoio. Uma estacao
// sozinha nao ve a chuva chegando de longe (isso exige radar): os sinais abaixo valem
// para os proximos minutos (frente de temporal) ou para as proximas horas (pressao).
// A pressao tem uma "mare" diaria (cai a tarde e sobe a noite, 2-3 hPa nos tropicos):
// a queda so conta quando passa do normal para o horario nos dias anteriores.
function sinais(linhas, porHora, agora, meta, horasPrev) {
  const out = [];
  const u = linhas[linhas.length - 1];
  if (!u || agora - u.utc > 900) return out;
  const janela = (de, ate) => linhas.filter(l => l.utc > u.utc - de && l.utc <= u.utc - ate);
  const media = (a, f) => { const v = a.map(f).filter(fin); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const max = (a, f) => { const v = a.map(f).filter(fin); return v.length ? Math.max(...v) : null; };
  const medida = l => fin(l.bmp_pressao_hpa) && ((l.estado || 0) & ESTADO_PRESSAO_ESTIMADA) === 0 ? l.bmp_pressao_hpa : null;
  const chovendo = somaChuva(janela(600, 0)) > 0;
  const choveuHaPouco = somaChuva(janela(1800, 0)) > 0;  // esfriamento depois da chuva nao e aviso
  const prevChuva = (horasPrev || []).filter(h => h.t > agora - 3600 && h.t <= agora + 3 * 3600 && fin(h.prob_chuva_pct))
    .sort((a, b) => b.prob_chuva_pct - a.prob_chuva_pct)[0] || null;
  const apoioModelo = prevChuva && prevChuva.prob_chuva_pct >= 40
    ? ` O modelo também prevê chuva (${prevChuva.prob_chuva_pct}% na hora das ${horaLocal(prevChuva.t, meta)}).` : '';

  // 1) Frente de temporal (rajada de saida de uma nuvem de chuva): o ar frio chega alguns
  // minutos antes da chuva, com queda brusca de temperatura, vento forte de repente e
  // pequeno salto de pressao. "Antes" = maximo entre 60 e 5 min atras; "agora" = ultimos 2 min.
  const agoraT = media(janela(120, 0), l => l.dht_temp_c);
  const antesT = max(janela(3600, 300), l => l.dht_temp_c);
  const agoraP = media(janela(120, 0), medida), antesP = media(janela(3600, 300), medida);
  const agoraU = media(janela(120, 0), l => l.dht_umid_pct), antesU = media(janela(3600, 300), l => l.dht_umid_pct);
  const v10 = max(janela(600, 0), l => l.vento_kmh), vAntes = media(janela(3600, 600), l => l.vento_kmh);
  const queda = fin(agoraT) && fin(antesT) ? antesT - agoraT : null;
  const salto = fin(agoraP) && fin(antesP) ? agoraP - antesP : null;
  const rajada = fin(v10) && v10 >= Math.max(18, 2 * (vAntes || 0));
  if (!choveuHaPouco && fin(queda) && queda >= 2 && ((fin(salto) && salto >= 0.7) || rajada)) {
    out.push({ nivel: 'perigo', icone: 'raio', fonte: 'estação', titulo: 'Frente de temporal chegando',
      texto: `A temperatura caiu ${num(queda, 1)} °C de repente${fin(salto) && salto >= 0.7 ? `, a pressão subiu ${num(salto, 1)} hPa` : ''}${rajada ? ` e o vento chegou a ${num(v10, 0)} km/h` : ''}. Chuva forte e rajadas podem começar nos próximos minutos.${apoioModelo}` });
  } else if (!choveuHaPouco && fin(queda) && queda >= 2.5 && fin(agoraU) && fin(antesU) && agoraU - antesU >= 8) {
    out.push({ nivel: 'aviso', icone: 'chuva', fonte: 'estação', titulo: 'Ar frio e úmido chegando',
      texto: `A temperatura caiu ${num(queda, 1)} °C e a umidade subiu ${num(agoraU - antesU, 0)} pontos na última hora: sinal comum antes de chuva.${apoioModelo}` });
  }

  // 2) Pressao caindo mais que o normal para o horario (3 h).
  const p3 = linhas.filter(l => fin(medida(l)) && Math.abs(l.utc - (u.utc - 10800)) <= 600)
    .sort((a, b) => Math.abs(a.utc - u.utc + 10800) - Math.abs(b.utc - u.utc + 10800))[0];
  const dp = p3 && fin(medida(u)) ? medida(u) - medida(p3) : null;
  if (fin(dp)) {
    const ph = new Map((porHora || []).filter(h => h.n >= 30).map(h => [h.hora, h.p]));
    const hora = Math.floor((u.utc - 1) / 3600) * 3600, normais = [];
    for (let k = 1; k <= 7; k++) {
      const a = ph.get(hora - k * 86400), b = ph.get(hora - k * 86400 - 10800);
      if (fin(a) && fin(b)) normais.push(a - b);
    }
    const normal = normais.length >= 2 ? normais.reduce((s, x) => s + x, 0) / normais.length : null;
    const anomalia = fin(normal) ? dp - normal : null;
    if ((fin(anomalia) && anomalia <= -1.5 && dp <= -1) || (!fin(normal) && dp <= -3.5)) {
      out.push({ nivel: 'aviso', icone: 'pres', fonte: apoioModelo ? 'estação e modelo' : 'estação', titulo: 'Pressão caindo além do normal',
        texto: `${num(dp, 1)} hPa em 3 h${fin(normal) ? ` (nos dias anteriores, neste horário: ${normal > 0 ? '+' : ''}${num(normal, 1)} hPa)` : ''}. Sinal de mudança do tempo nas próximas horas: mais nuvens, chuva ou vento.${apoioModelo}` });
    }
  }

  // 3) Vento forte agora (media de 1 min), quando a frente de temporal ja nao avisou.
  if (fin(v10) && v10 >= 35 && !out.some(x => x.icone === 'raio')) out.push({ nivel: 'aviso', icone: 'vento', fonte: 'estação', titulo: 'Vento forte agora',
    texto: `Média de ${num(v10, 0)} km/h em 1 minuto nos últimos 10 min; as rajadas são maiores.` });

  // 4) Ar saturado e calmo: neblina ou garoa.
  const td = pontoOrvalho(u.dht_temp_c, u.dht_umid_pct);
  if (!chovendo && fin(td) && u.dht_temp_c - td <= 1 && u.dht_umid_pct >= 96 && (u.vento_kmh || 0) < 4) {
    out.push({ nivel: 'info', icone: 'nuvem', fonte: 'estação', titulo: 'Ar saturado',
      texto: `Umidade de ${num(u.dht_umid_pct, 0)}% com vento fraco: neblina ou garoa fina são prováveis.` });
  }

  // 5) Sem sinal da estacao, mas o modelo preve chuva muito provavel nas proximas horas.
  if (!chovendo && !out.length && prevChuva && prevChuva.prob_chuva_pct >= 70 && prevChuva.t > agora - 3600) {
    out.push({ nivel: 'info', icone: 'chuva', fonte: 'modelo', titulo: 'Chuva provável nas próximas horas',
      texto: `${prevChuva.prob_chuva_pct}% de chance na hora das ${horaLocal(prevChuva.t, meta)}, segundo o modelo. A estação ainda não mostra sinais.` });
  }
  return out;
}
// Numero com virgula decimal para os textos.
const num = (v, c) => (fin(v) ? arred(v, c).toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c }) : '--');
// Hora local "HH h" para os textos (fuso em meta.fuso_min; padrao -180).
function horaLocal(t, meta) {
  const f = fin(meta?.fuso_min) ? meta.fuso_min : -180;
  return String(new Date((t + f * 60) * 1000).getUTCHours()).padStart(2, '0') + ' h';
}

module.exports = { comparar, medidoPorHora, rosaVentos, pressaoLocal, pressaoMar, pontoOrvalho, sensacao, tendencia, riscoGeada,
  agregar, atual, inicioDia, nomeDirecao, arred, fin, disponibilidade, sinais };
