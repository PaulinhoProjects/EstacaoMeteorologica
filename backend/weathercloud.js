// Envia as medidas da estacao para o Weathercloud (weathercloud.net), a cada 10 minutos.
// Formato conferido nos clientes abertos weewx-wcloud e pywws: GET /v01/set, hora em UTC,
// vento em m/s e valores x10 (umidade e direcao sem multiplicar). A resposta vem no corpo
// ("200", "401", "429"...), com HTTP 200 sempre. So vao dados MEDIDOS ou calculados deles:
// pressao estimada e medida velha nao sao enviadas. ID e chave: backend/configurar-weathercloud.js.
'use strict';
const URL_PADRAO = 'https://api.weathercloud.net/v01/set';
const INTERVALO_S = 600;   // minimo do plano gratuito
const ATRASO_MAX_S = 300;  // medida mais velha que isto nao e enviada como "agora"
const fin = v => typeof v === 'number' && Number.isFinite(v);
const ERROS = { 400: 'dados recusados', 401: 'ID ou chave incorretos', 429: 'envios demais; o próximo sai em 10 min', 500: 'erro no Weathercloud' };

const credenciaisValidas = w => !!w && /^[0-9a-z]{8,40}$/i.test(w.id || '') && /^[0-9a-z]{16,80}$/i.test(w.chave || '');

// atual = calc.atual(); ultimos10 = leituras dos ultimos 10 min. Retorna so os campos com valor.
function montarDados(atual, ultimos10) {
  const m = atual.medidos, c = atual.calculados, d = new Date(atual.utc * 1000).toISOString(), p = {};
  const por = (nome, v, fator = 1) => { if (fin(v)) p[nome] = String(Math.round(v * fator)); };
  const ventos = ultimos10.map(l => l.vento_kmh).filter(fin);
  p.date = d.slice(0, 10).replace(/-/g, '');
  p.time = d.slice(11, 16).replace(':', '');
  por('temp', m.temp_c, 10);
  por('hum', m.umid_pct);
  por('dew', c.ponto_orvalho_c, 10);
  if (!c.pressao_estimada) por('bar', c.pressao_mar_hpa, 10);
  por('wspd', m.vento_kmh / 3.6, 10);
  if (!fin(m.vento_kmh)) delete p.wspd;
  if (ventos.length) {
    por('wspdavg', ventos.reduce((s, v) => s + v, 0) / ventos.length / 3.6, 10);
    por('wspdhi', Math.max(...ventos) / 3.6, 10);   // maior media de 1 min; a estacao nao mede rajada de 3 s
  }
  if (fin(m.direcao_graus) && m.direcao_graus >= 0) por('wdir', m.direcao_graus % 360);
  // Direcao media: soma de vetores (a media simples de 350 e 10 daria 180).
  let x = 0, y = 0;
  for (const l of ultimos10) if (fin(l.biruta_graus) && l.biruta_graus >= 0 && l.vento_kmh > 0) {
    const r = l.biruta_graus * Math.PI / 180; x += Math.cos(r) * l.vento_kmh; y += Math.sin(r) * l.vento_kmh;
  }
  if (Math.hypot(x, y) > 0.01) p.wdiravg = String(Math.round(Math.atan2(y, x) * 180 / Math.PI + 360) % 360);
  por('rain', c.chuva_hoje_mm, 10);
  por('rainrate', c.intensidade_mm_h, 10);
  return p;
}

const SERVICO = {
  nome: 'weathercloud', titulo: 'Weathercloud', url: URL_PADRAO, intervalo_s: INTERVALO_S, aceito: '200', erros: ERROS,
  parametros: (r, o) => ({ wid: o.id, key: o.chave, ver: '1', ...montarDados(r.atual, r.ultimos10) }),
};

// Ciclo de envio, usado tambem por wunderground.js (o.servico).
// o: { id, chave, obter() -> { atual, ultimos10 } | null, url, buscar, log }
function criar(o) {
  const sv = o.servico || SERVICO;
  const buscar = o.buscar || fetch, log = o.log || (() => {});
  const estado = { ultimo_envio: null, ultima_tentativa: null, erro: null, enviados: 0 };
  let emCurso = false;
  async function verificar(agora = Math.floor(Date.now() / 1000)) {
    if (emCurso || (estado.ultima_tentativa && agora - estado.ultima_tentativa < sv.intervalo_s)) return false;
    const r = o.obter(agora);
    if (!r || !r.atual || agora - r.atual.utc > ATRASO_MAX_S) { estado.erro = 'sem medida recente da estação'; return false; }
    emCurso = true;
    estado.ultima_tentativa = agora;
    const antes = estado.erro;
    try {
      const q = new URLSearchParams(sv.parametros(r, o));
      const resp = await buscar(`${o.url || sv.url}?${q}`, { signal: AbortSignal.timeout(20000) });
      const codigo = resp.ok ? (await resp.text()).trim().slice(0, 40) : String(resp.status);
      if (codigo !== sv.aceito) throw Object.assign(new Error(sv.erros[codigo] || `resposta inesperada (${codigo})`), { conhecido: true });
      if (!estado.enviados || antes) log(sv.nome + ': envio aceito');
      Object.assign(estado, { ultimo_envio: agora, erro: null, enviados: estado.enviados + 1 });
      return true;
    } catch (e) {
      // Nunca registra a URL nem a mensagem bruta: elas poderiam conter a chave.
      estado.erro = e.conhecido ? e.message : 'sem resposta do ' + sv.titulo;
      if (estado.erro !== antes) log(sv.nome + ': ' + estado.erro);
      return false;
    } finally { emCurso = false; }
  }
  return { estado, verificar };
}

module.exports = { criar, montarDados, credenciaisValidas, INTERVALO_S };
