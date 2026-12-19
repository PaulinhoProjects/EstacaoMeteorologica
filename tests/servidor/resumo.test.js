// Testes dos resumos do dia (backend/resumo.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { criar, montar, lerHorarios } = require('../../backend/resumo');
const D0 = Date.parse('2026-12-19T03:00:00Z') / 1000;   // 0 h em Brasilia
const as = (h, m = 0) => D0 + h * 3600 + m * 60;
const dia = (n, o = {}) => ({ t: D0 + n * 86400, tmin_c: 20.6, tmax_c: 29.7, chuva_mm: 11.2, prob_chuva_pct: 88, rajada_max_kmh: 45, uv_max: 9.8,
  combinada: { chuva_mm: 0.3, europeu_mm: 11.2, modelos: 9 }, ...o });
const pub = (agora, o = {}) => ({ fuso_min: -180,
  estacao: { online: true, temp_c: 22.14, temp_min_hoje_c: 20.2, temp_max_hoje_c: 33.2, chuva_hoje_mm: 0, chovendo: false },
  previsao: { dias: [dia(0), dia(1, { prob_chuva_pct: 10, combinada: { chuva_mm: 0.2, europeu_mm: 1 } })],
    horas: Array.from({ length: 24 }, (_, i) => ({ t: Math.floor(agora / 3600) * 3600 + i * 3600, temp_c: 25, prob_chuva_pct: i === 0 ? 99 : i === 3 ? 70 : 5, codigo: i === 3 ? 95 : 1 })) },
  inmet: { avisos: [] }, ...o });

test('resumos: textos da manhã, do meio do dia e do fim do dia', () => {
  const m = montar('manha', pub(as(7)), as(7));
  assert.equal(m.titulo, 'Bom dia! Hoje: 21° a 30°');
  assert.equal(m.texto, 'Agora 22,1°. Chuva: 88% de chance (0,3 mm, podendo chegar a 11). Há previsão de trovoada. Rajadas de até 45 km/h. Sol forte: índice UV 10.');
  // A hora que ja terminou (99%) nao conta.
  assert.equal(montar('meio', pub(as(12)), as(12)).texto, 'Sem chuva até agora. Máxima prevista à tarde: 25°. Resto do dia: chance de chuva de até 70%, maior por volta das 15 h. Há previsão de trovoada.');
  const f = montar('fim', pub(as(18), { inmet: { avisos: [{ evento: 'Tempestade', severidade: 'Perigo Potencial', ativo: true }] } }), as(18));
  assert.equal(f.titulo, 'Hoje fez de 20,2° a 33,2°');
  assert.equal(f.texto, 'Não choveu. Esta noite: chance de chuva de até 70%, maior por volta das 21 h. Amanhã: 21° a 30°, pouca chance de chuva. Aviso do INMET: Tempestade (Perigo Potencial).');
});
test('resumos: sem estação ou sem previsão, envia o que tem; sem nada, não envia', () => {
  assert.match(montar('manha', pub(as(7), { estacao: { online: false } }), as(7)).texto, /A estação está sem contato\.$/);
  assert.equal(montar('fim', pub(as(18), { previsao: null }), as(18)).texto, 'Não choveu.');
  assert.equal(montar('fim', pub(as(18), { previsao: null, estacao: null }), as(18)), null);
});
test('resumos: um por período, na janela, com nova tentativa se não entregar', async () => {
  const vistos = new Set(), env = []; let r = { aparelhos: 1, entregues: 1 };
  const novo = () => criar({ enviarTodos: async (t, m, o) => { env.push([t, m.titulo, o.ttl]); return r; }, memoria: { visto: c => vistos.has(c), marcar: c => vistos.add(c) }, log() {} });
  let v = novo(); const em = (h, m, o) => v(pub(as(h, m), o), as(h, m));
  await em(6, 59); await em(7, 0); await em(7, 1);
  v = novo(); await em(7, 2);                       // reinicio nao repete
  assert.equal(env.length, 1);
  assert.deepEqual([env[0][0], env[0][2]], ['resumo', 10800]);
  r = { aparelhos: 1, entregues: 0 }; await em(12, 0);
  r = { aparelhos: 1, entregues: 1 }; await em(12, 1); await em(12, 2);
  assert.equal(env.length, 3);
  await em(18, 5, { previsao: null }); assert.equal(env.length, 3);   // espera a previsao
  await em(18, 25, { previsao: null }); assert.equal(env.length, 4);
  await em(24 + 8, 31); assert.equal(env.length, 4);                  // passou da janela
  await em(24 + 8, 0); assert.equal(env.length, 5);                   // outro dia
});
test('resumos: horários do config.json', () => {
  assert.deepEqual(lerHorarios(['06:30', '12:00', '19:15']), [390, 720, 1155]);
  for (const ruim of [undefined, ['7', '12:00', '18:00'], ['18:00', '12:00', '07:00'], ['07:00']]) assert.deepEqual(lerHorarios(ruim), [420, 720, 1080]);
});
