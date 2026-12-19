// Envia as medidas para o Weather Underground (PWS) a cada 5 minutos. Protocolo "updateraw":
// unidades americanas, hora em UTC, resposta "success" no corpo (HTTP 401: ID ou chave errados).
// O ciclo de envio (intervalo, medida velha, registro sem a chave) e o mesmo de weathercloud.js.
// ID e chave: backend/configurar-wunderground.js.
'use strict';
const base = require('./weathercloud');
const URL_PADRAO = 'https://weatherstation.wunderground.com/weatherstation/updateweatherstation.php';
const fin = v => typeof v === 'number' && Number.isFinite(v);

const credenciaisValidas = w => !!w && /^[0-9a-z]{5,20}$/i.test(w.id || '') && /^[!-~]{6,64}$/.test(w.chave || '');

// So campos com valor medido. Rajada (windgustmph) nao vai: a estacao mede media de 1 min.
function montarDados(atual) {
  const m = atual.medidos, c = atual.calculados, p = {};
  const por = (nome, v, casas, f) => { if (fin(v)) p[nome] = f(v).toFixed(casas); };
  const fahrenheit = x => x * 9 / 5 + 32, mph = x => x / 1.609344, pol = x => x / 25.4;
  p.dateutc = new Date(atual.utc * 1000).toISOString().slice(0, 19).replace('T', ' ');
  por('tempf', m.temp_c, 1, fahrenheit);
  por('humidity', m.umid_pct, 0, x => x);
  por('dewptf', c.ponto_orvalho_c, 1, fahrenheit);
  if (!c.pressao_estimada) por('baromin', c.pressao_mar_hpa, 3, x => x / 33.86389);
  por('windspeedmph', m.vento_kmh, 1, mph);
  if (fin(m.direcao_graus) && m.direcao_graus >= 0) p.winddir = String(Math.round(m.direcao_graus) % 360);
  por('rainin', c.chuva_1h_mm, 3, pol);         // chuva dos ultimos 60 min
  por('dailyrainin', c.chuva_hoje_mm, 3, pol);  // desde a meia-noite local
  return p;
}

const SERVICO = {
  nome: 'wunderground', titulo: 'Weather Underground', url: URL_PADRAO, intervalo_s: 290,  // conferido a cada 60 s: sai de 5 em 5 min
  parametros: (r, o) => ({ ID: o.id, PASSWORD: o.chave, action: 'updateraw', softwaretype: 'estacao-propria', ...montarDados(r.atual) }),
  aceito: 'success', erros: { 400: 'dados recusados', 401: 'ID ou chave incorretos', 429: 'envios demais' },
};
const criar = o => base.criar({ ...o, servico: SERVICO });

module.exports = { criar, montarDados, credenciaisValidas };
