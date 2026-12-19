// Resumos do clima enviados como notificacao em horarios fixos (manha, meio do dia e fim do dia).
// Juntam o que a estacao mediu com a previsao. Usam so o que /api/publico ja tem: nenhuma
// consulta extra a internet alem do proprio envio da notificacao.
'use strict';
const PADRAO = ['07:00', '12:00', '18:00'];
const PERIODOS = ['manha', 'meio', 'fim'];
const JANELA_MIN = 90;         // servidor desligado na hora: envia ao voltar, se ainda fizer sentido
const ESPERA_PREVISAO_MIN = 20; // sem previsao: espera um pouco antes de enviar so as medidas
const fin = v => typeof v === 'number' && Number.isFinite(v);
const nf = (v, c = 0) => v.toFixed(c).replace('.', ',').replace(/^-(0(?:,0+)?)$/, '$1');

// ["07:00","12:00","18:00"] -> minutos do dia, em ordem. Valor invalido: usa o padrao.
function lerHorarios(v) {
  const m = l => l.map(s => { const x = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(s)); return x ? +x[1] * 60 + +x[2] : NaN; });
  const r = Array.isArray(v) && v.length === 3 ? m(v) : [];
  return r.length === 3 && r.every(Number.isFinite) && r[0] < r[1] && r[1] < r[2] ? r : m(PADRAO);
}

// Mesma regra da pagina (chuvaDia em frontend/app.js): mediana dos modelos e o limite do europeu.
function chuvaDia(d) {
  const c = d.combinada, mm = c ? c.chuva_mm : d.chuva_mm;
  const ate = c && fin(c.europeu_mm) && c.europeu_mm >= 10 && c.europeu_mm > c.chuva_mm + 3 ? c.europeu_mm : null;
  const quanto = !fin(mm) ? '' : ate ? `${nf(mm, mm < 10 ? 1 : 0)} mm, podendo chegar a ${nf(ate)}` : mm >= 0.5 ? `cerca de ${nf(mm, mm < 10 ? 1 : 0)} mm` : '';
  if (!fin(d.prob_chuva_pct)) return quanto ? `Chuva: ${quanto}.` : '';
  if (d.prob_chuva_pct < 20 && !ate) return 'Pouca chance de chuva.';
  return `Chuva: ${d.prob_chuva_pct}% de chance${quanto ? ` (${quanto})` : ''}.`;
}
const faixa = d => (fin(d.tmin_c) && fin(d.tmax_c) ? `${nf(d.tmin_c)}° a ${nf(d.tmax_c)}°` : '');

function montar(periodo, pub, agora) {
  const f = (pub.fuso_min ?? -180) * 60, e = pub.estacao && pub.estacao.online ? pub.estacao : null, p = pub.previsao;
  const dias = (p && p.dias) || [], k = dias.findIndex(d => agora >= d.t && agora < d.t + 86400);
  const hoje = dias[k] || null, amanha = k >= 0 ? dias[k + 1] : null;
  if (!e && !hoje) return null;
  const hora = t => `${new Date((t + f) * 1000).getUTCHours()} h`;
  const meiaNoite = (Math.floor((agora + f) / 86400) + 1) * 86400 - f;
  const entre = (de, ate) => ((p && p.horas) || []).filter(h => h.t > de && h.t <= ate);
  // Maior chance de chuva por hora no intervalo.
  const chance = (de, ate, nome) => {
    const h = entre(de, ate).filter(x => fin(x.prob_chuva_pct)).sort((a, b) => b.prob_chuva_pct - a.prob_chuva_pct || a.t - b.t)[0];
    if (!h) return '';
    return h.prob_chuva_pct < 20 ? `${nome}: pouca chance de chuva.` : `${nome}: chance de chuva de até ${h.prob_chuva_pct}%, maior por volta das ${hora(h.t)}.`;
  };
  const trovoada = (de, ate) => entre(de, ate).some(h => h.codigo >= 95);
  const t = [];
  let titulo;
  if (periodo === 'manha') {
    titulo = hoje && faixa(hoje) ? `Bom dia! Hoje: ${faixa(hoje)}` : 'Bom dia!';
    if (e && fin(e.temp_c)) t.push(`Agora ${nf(e.temp_c, 1)}°.`);
    if (hoje) {
      t.push(chuvaDia(hoje));
      if (trovoada(agora, meiaNoite)) t.push('Há previsão de trovoada.');
      if (fin(hoje.rajada_max_kmh) && hoje.rajada_max_kmh >= 40) t.push(`Rajadas de até ${nf(hoje.rajada_max_kmh)} km/h.`);
      if (fin(hoje.uv_max) && hoje.uv_max >= 8) t.push(`Sol forte: índice UV ${nf(hoje.uv_max)}.`);
    }
  } else if (periodo === 'meio') {
    titulo = e && fin(e.temp_c) ? `Boa tarde! Agora ${nf(e.temp_c, 1)}°` : 'Boa tarde!';
    if (e) t.push(e.chovendo ? 'Está chovendo na estação.' : '', fin(e.chuva_hoje_mm) && e.chuva_hoje_mm > 0 ? `Choveu ${nf(e.chuva_hoje_mm, 1)} mm hoje.` : 'Sem chuva até agora.');
    const temps = entre(agora, agora + 6 * 3600).map(h => h.temp_c).filter(fin);
    if (temps.length) t.push(`Máxima prevista à tarde: ${nf(Math.max(...temps))}°.`);
    t.push(chance(agora, meiaNoite, 'Resto do dia'));
    if (trovoada(agora, meiaNoite)) t.push('Há previsão de trovoada.');
  } else {
    titulo = e && fin(e.temp_min_hoje_c) && fin(e.temp_max_hoje_c) ? `Hoje fez de ${nf(e.temp_min_hoje_c, 1)}° a ${nf(e.temp_max_hoje_c, 1)}°` : 'Boa noite!';
    if (e && fin(e.chuva_hoje_mm)) t.push(e.chuva_hoje_mm > 0 ? `Choveu ${nf(e.chuva_hoje_mm, 1)} mm.` : 'Não choveu.');
    t.push(chance(agora, meiaNoite + 6 * 3600, 'Esta noite'));
    if (amanha) t.push(`Amanhã: ${[faixa(amanha), chuvaDia(amanha).replace(/^(Chuva|Pouca)/, x => x.toLowerCase())].filter(Boolean).join(', ')}`);
  }
  const avisos = ((pub.inmet && pub.inmet.avisos) || []).filter(a => a.ativo || a.inicio < agora + 86400);
  if (avisos.length) t.push(`Aviso do INMET: ${avisos.map(a => `${a.evento} (${a.severidade})`).join(', ')}.`);
  if (!e) t.push('A estação está sem contato.');
  return { titulo, texto: t.filter(Boolean).join(' '), tag: 'resumo', nivel: 'info', url: '/' };
}

// o: { horarios, enviarTodos(tipo, msg, opc), memoria: { visto, marcar }, log }
function criar(o) {
  const horarios = lerHorarios(o.horarios);
  return async function verificar(pub, agora = Math.floor(Date.now() / 1000)) {
    if (!pub) return null;
    const local = agora + (pub.fuso_min ?? -180) * 60, min = Math.floor((local % 86400) / 60);
    const i = horarios.findIndex(h => min >= h && min < h + JANELA_MIN);
    if (i < 0) return null;
    const chave = `resumo:${new Date(local * 1000).toISOString().slice(0, 10)}:${PERIODOS[i]}`;
    if (o.memoria.visto(chave)) return null;
    if (!(pub.previsao && pub.previsao.dias) && min < horarios[i] + ESPERA_PREVISAO_MIN) return null;
    const m = montar(PERIODOS[i], pub, agora);
    if (!m) return null;
    const r = await o.enviarTodos('resumo', m, { ttl: 3 * 3600, urgencia: 'normal' }).catch(x => { o.log('push: ' + x.message); return null; });
    if (!r || (r.aparelhos > 0 && !r.entregues)) return null; // sem internet: tenta no proximo minuto
    o.memoria.marcar(chave, agora);
    return m;
  };
}
module.exports = { criar, montar, lerHorarios };
