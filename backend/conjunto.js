// Previsao de chuva combinada: pede varios modelos ao Open-Meteo e usa a mediana de cada hora,
// somada no dia. Regra escolhida comparando a previsao de 1 dia antes com 18 dias medidos por esta
// estacao (30/11 a 18/12/2026): acertou "choveu 1 mm ou mais" em 16 dias, contra 13 do modelo
// europeu sozinho, e errou 3,7 mm/dia contra 5,4. Ela subestima chuva forte (2 de 5 dias com
// 10 mm ou mais, contra 5 de 5 do europeu): por isso o valor do europeu continua como "ate".
'use strict';
const { comTentativas } = require('./rede');
const URL_PADRAO = 'https://api.open-meteo.com/v1/forecast';
const EUROPEU = 'ecmwf_ifs';
const MODELOS = [EUROPEU, 'ecmwf_aifs025_single', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'meteofrance_seamless', 'ukmo_seamless', 'jma_seamless', 'cma_grapes_global'];
const MINIMO = 5;                  // menos modelos que isto: nao combina
const VELHO_S = 12 * 3600;
const fin = v => typeof v === 'number' && Number.isFinite(v);
const r1 = v => Math.round(v * 10) / 10;
function mediana(a) {
  const s = a.filter(fin).sort((x, y) => x - y), m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null;
}

// Hora t = chuva da hora que TERMINA em t; o dia local vai de 1h a 24h (0h do dia seguinte).
function combinar(j, fusoMin) {
  const h = j.hourly || {}, t = h.time || [], f = fusoMin * 60;
  const series = MODELOS.map(m => [m, h[`precipitation_${m}`] || []]);
  const horas = t.map((x, i) => { const v = series.map(([, s]) => s[i]).filter(fin); return { t: x, n: v.length, chuva_mm: v.length >= MINIMO ? mediana(v) : null }; });
  const porDia = new Map();
  t.forEach((x, i) => { const d = Math.floor((x - 1 + f) / 86400); if (!porDia.has(d)) porDia.set(d, []); porDia.get(d).push(i); });
  const dias = [];
  for (const [d, idx] of porDia) {
    if (idx.length < 23) continue;  // a primeira hora do primeiro dia pertence a vespera
    const totais = series.map(([m, s]) => { const v = idx.map(i => s[i]).filter(fin); return [m, v.length >= 23 ? v.reduce((a, b) => a + b, 0) : null]; }).filter(x => x[1] != null);
    const med = idx.map(i => horas[i].chuva_mm);
    if (totais.length < MINIMO || med.filter(fin).length < 23) continue;
    const europeu = totais.find(x => x[0] === EUROPEU);
    dias.push({ t: d * 86400 - f, chuva_mm: r1(med.filter(fin).reduce((a, b) => a + b, 0)), modelos: totais.length,
      com_chuva: totais.filter(x => x[1] >= 1).length, com_10mm: totais.filter(x => x[1] >= 10).length, europeu_mm: europeu ? r1(europeu[1]) : null });
  }
  return { dias, horas: horas.filter(x => x.chuva_mm != null) };
}

// cfg: latitude, longitude, fuso_min. aoAtualizar(horas, agora): grava para medir o acerto depois.
function criar(cfg, buscar = fetch, aoAtualizar = null) {
  const ativa = Number.isFinite(cfg.latitude) && Number.isFinite(cfg.longitude);
  const st = { obtida: null, erro: null, modelos: 0, dias: [], horas: [] };
  async function atualizar(agora = Math.floor(Date.now() / 1000)) {
    if (!ativa) return;
    const q = new URLSearchParams({ latitude: cfg.latitude, longitude: cfg.longitude, timezone: 'auto', timeformat: 'unixtime', forecast_days: 11,
      hourly: 'precipitation', models: MODELOS.join(',') });
    try {
      const r = await comTentativas(buscar, `${cfg.conjunto_url || URL_PADRAO}?${q}`);
      if (!r.ok) throw new Error('respondeu ' + r.status);
      const c = combinar(await r.json(), cfg.fuso_min);
      if (!c.dias.length) throw new Error('poucos modelos na resposta');
      Object.assign(st, { obtida: agora, erro: null, dias: c.dias, horas: c.horas, modelos: Math.max(...c.dias.map(d => d.modelos)) });
      if (aoAtualizar) try { aoAtualizar(c.horas, agora); } catch (e) { console.error(new Date().toISOString(), 'Previsão combinada não gravada:', e.message); }
    } catch (e) {
      if (!st.erro) console.error(new Date().toISOString(), 'Previsão combinada indisponível:', e.message);
      st.erro = String(e.message).slice(0, 120);
    }
  }
  const dias = (agora = Math.floor(Date.now() / 1000)) => (st.obtida && agora - st.obtida < VELHO_S ? st.dias : []);
  // Mediana de cada hora (t = fim da hora), para o detalhe do dia.
  const horas = (agora = Math.floor(Date.now() / 1000)) => (st.obtida && agora - st.obtida < VELHO_S ? st.horas : []);
  return { ativa, atualizar, dias, horas, estado: st };
}

module.exports = { criar, combinar, mediana, MODELOS };
