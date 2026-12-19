// Avisos oficiais do INMET que cobrem a estacao. Baixa a lista do Brasil e confere aqui, pelo
// poligono, quais incluem o local: as coordenadas nunca sao enviadas ao INMET.
// A lista tem ~460 kB e vem sem compressao; por isso a cada 10 min so se pergunta o tamanho
// (HEAD) e ela e baixada quando muda, ou a cada 3 h por garantia. Endereco usado pelo site de
// avisos do INMET, sem documentacao oficial: pode mudar. Fonte a citar: INMET.
'use strict';
const URL_PADRAO = 'https://apiprevmet3.inmet.gov.br/avisos/ativos';
const GARANTIA_S = 3 * 3600;
const VELHO_S = 12 * 3600;   // sem confirmacao ha mais que isto, nao mostra mais
const FUSO_INMET_S = -3 * 3600; // horarios do INMET: Brasilia
const NIVEIS = { 6: 'Perigo Potencial', 7: 'Perigo', 8: 'Grande Perigo' };
const ICONES = [[/tempestade|raio|granizo/i, 'raio'], [/chuva/i, 'chuva'], [/vent|vendaval/i, 'vento'], [/geada|frio|neve|temperatura/i, 'floco'], [/calor/i, 'term'], [/umidade/i, 'gota']];

const limpar = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function noAnel(anel, lat, lon) {
  let dentro = false;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
    const [x, y] = anel[i], [x2, y2] = anel[j];
    if ((y > lat) !== (y2 > lat) && lon < (x2 - x) * (lat - y) / (y2 - y) + x) dentro = !dentro;
  }
  return dentro;
}
// GeoJSON Polygon ou MultiPolygon (primeiro anel = contorno; os demais = buracos).
function cobre(geo, lat, lon) {
  const g = typeof geo === 'string' ? JSON.parse(geo) : geo;
  const pols = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return pols.some(p => noAnel(p[0], lat, lon) && !p.slice(1).some(b => noAnel(b, lat, lon)));
}

// "2026-12-19 23:59" (Brasilia) -> segundos Unix.
function instante(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/.exec(String(s || ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 1000 - FUSO_INMET_S : null;
}

// Avisos da resposta que cobrem o ponto, sem repetidos ("hoje" e "futuro" podem trazer o mesmo).
function extrair(j, lat, lon) {
  if (!j || !Array.isArray(j.hoje)) throw new Error('resposta em formato inesperado');
  const out = new Map();
  for (const a of [...j.hoje, ...(Array.isArray(j.futuro) ? j.futuro : [])]) {
    try {
      const inicio = instante(a.inicio), fim = instante(a.fim), nivel = Number(a.id_severidade);
      if (a.encerrado || !inicio || !fim || !cobre(a.poligono, lat, lon)) continue;
      out.set(a.id, { chave: `${a.id_aviso ?? a.id}:${nivel}`, evento: limpar(a.descricao, 60), nivel, severidade: limpar(a.severidade, 30) || NIVEIS[nivel] || '',
        inicio, fim, riscos: limpar([].concat(a.riscos || []).join(' '), 500) });
    } catch { /* um aviso com area ilegivel nao derruba os outros */ }
  }
  return [...out.values()].sort((a, b) => a.inicio - b.inicio || b.nivel - a.nivel);
}

// Junta avisos iguais em sequencia (o INMET publica um por dia) e tira os que ja terminaram.
function agrupar(lista, agora) {
  const out = [];
  for (const a of lista) {
    if (a.fim < agora) continue;
    const g = out.find(x => x.evento === a.evento && x.nivel === a.nivel && a.inicio <= x.fim + 3600);
    if (g) { g.fim = Math.max(g.fim, a.fim); g.chaves.push(a.chave); } else out.push({ ...a, chaves: [a.chave] });
  }
  return out.map(({ chave, ...g }) => ({ ...g, ativo: g.inicio <= agora, icone: (ICONES.find(([r]) => r.test(g.evento)) || [0, 'alerta'])[1], quando: quando(g, agora) }))
    .sort((a, b) => b.ativo - a.ativo || b.nivel - a.nivel || a.inicio - b.inicio);
}

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
function quando(a, agora) {
  const dia = t => Math.floor((t + FUSO_INMET_S) / 86400), hoje = dia(agora);
  const nome = t => { const n = dia(t) - hoje, d = new Date((t + FUSO_INMET_S) * 1000);
    return n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `${SEMANA[d.getUTCDay()]} (${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')})`; };
  const hora = t => new Date((t + FUSO_INMET_S) * 1000).toISOString().slice(11, 16);
  const ate = `até ${nome(a.fim)} às ${hora(a.fim)}`;
  return a.inicio <= agora ? `Em vigor ${ate}` : `De ${nome(a.inicio)} às ${hora(a.inicio)} ${ate}`;
}

// o: { latitude, longitude, url, buscar }
function criar(o) {
  const ativa = Number.isFinite(o.latitude) && Number.isFinite(o.longitude);
  const buscar = o.buscar || fetch, url = o.url || URL_PADRAO;
  const st = { conferido: null, baixado: null, tamanho: null, erro: null, lista: [] };
  let emCurso = false;
  async function atualizar(agora = Math.floor(Date.now() / 1000)) {
    if (!ativa || emCurso) return;
    emCurso = true;
    try {
      let tamanho = null;
      if (st.baixado && agora - st.baixado < GARANTIA_S) {
        const h = await buscar(url, { method: 'HEAD', signal: AbortSignal.timeout(20000) });
        tamanho = h.ok ? h.headers.get('content-length') : null;
        if (tamanho && tamanho === st.tamanho) { st.conferido = agora; st.erro = null; return; }
      }
      const r = await buscar(url, { signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error('respondeu ' + r.status);
      st.lista = extrair(await r.json(), o.latitude, o.longitude);
      st.tamanho = r.headers.get('content-length');
      st.baixado = st.conferido = agora;
      st.erro = null;
    } catch (e) {
      if (!st.erro) console.error(new Date().toISOString(), 'INMET indisponível:', e.message);
      st.erro = String(e.message).slice(0, 120);
    } finally { emCurso = false; }
  }
  // null: desligado ou ainda sem nenhuma resposta valida recente (nao e o mesmo que "sem avisos").
  const avisos = (agora = Math.floor(Date.now() / 1000)) => (st.conferido && agora - st.conferido < VELHO_S ? agrupar(st.lista, agora) : null);
  return { ativa, atualizar, avisos, estado: st };
}

module.exports = { criar, extrair, agrupar, cobre, instante };
