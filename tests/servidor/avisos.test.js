// Testes dos avisos do INMET (backend/inmet.js) e da chuva combinada (backend/conjunto.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const inmet = require('../../backend/inmet');
const conj = require('../../backend/conjunto');
const { criarMonitor } = require('../../backend/push');
const { abrir } = require('../../backend/banco');

const quad = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
const LAT = -10, LON = -50;
const perto = JSON.stringify({ type: 'Polygon', coordinates: [quad(-51, -11, -49, -9)] });
const longe = JSON.stringify({ type: 'Polygon', coordinates: [quad(-41, -11, -39, -9)] });
const aviso = (id, o = {}) => ({ id, id_aviso: id, id_severidade: 6, severidade: 'Perigo Potencial', descricao: 'Tempestade', inicio: '2026-12-19 08:40', fim: '2026-12-19 23:59',
  riscos: ['Chuva  forte.'], encerrado: false, poligono: perto, ...o });
const AGORA = Date.parse('2026-12-19T19:00:00Z') / 1000;  // 16:00 em Brasilia

test('INMET: área com buraco e várias partes; horário de Brasília', () => {
  assert.ok(inmet.cobre(perto, LAT, LON));
  assert.ok(!inmet.cobre(longe, LAT, LON));
  assert.ok(!inmet.cobre({ type: 'Polygon', coordinates: [quad(-51, -11, -49, -9), quad(-50.5, -10.5, -49.5, -9.5)] }, LAT, LON));
  assert.ok(inmet.cobre({ type: 'MultiPolygon', coordinates: [[quad(-41, -11, -39, -9)], [quad(-51, -11, -49, -9)]] }, LAT, LON));
  assert.equal(inmet.instante('2026-12-19 23:59'), Date.parse('2026-12-20T02:59:00Z') / 1000);
});
test('INMET: só o que cobre o local, sem repetir, sequência junta', () => {
  const j = { hoje: [aviso(1), aviso(2, { poligono: longe }), aviso(3, { encerrado: true }), aviso(4, { poligono: 'lixo' }), aviso(5, { id_severidade: 7, severidade: 'Perigo', descricao: 'Vendaval' })],
    futuro: [aviso(1), aviso(6, { inicio: '2026-12-20 00:00', fim: '2026-12-20 23:59' })] };
  const g = inmet.agrupar(inmet.extrair(j, LAT, LON), AGORA);
  assert.deepEqual(g.map(x => [x.evento, x.chaves, x.quando, x.ativo]), [['Vendaval', ['5:7'], 'Em vigor até hoje às 23:59', true], ['Tempestade', ['1:6', '6:6'], 'Em vigor até amanhã às 23:59', true]]);
  assert.equal(g[1].riscos, 'Chuva forte.');
  assert.deepEqual(inmet.agrupar(inmet.extrair(j, LAT, LON), AGORA + 5 * 86400), []);
  assert.throws(() => inmet.extrair({ erro: 1 }, LAT, LON));
});
test('INMET: baixa a lista só quando o tamanho muda; não envia as coordenadas; falha não é "sem avisos"', async () => {
  const pedidos = []; let tam = '100', cai = false;
  const x = inmet.criar({ latitude: LAT, longitude: LON, buscar: async (u, o = {}) => { pedidos.push((o.method || 'GET') + ' ' + u); if (cai) throw new Error('fora');
    return { ok: true, status: 200, headers: new Headers({ 'content-length': tam }), json: async () => ({ hoje: [aviso(1)], futuro: [] }) }; } });
  assert.equal(x.avisos(AGORA), null);
  await x.atualizar(AGORA); await x.atualizar(AGORA + 600);
  tam = '101'; await x.atualizar(AGORA + 1200);
  await x.atualizar(AGORA + 1200 + 3 * 3600);
  assert.deepEqual(pedidos.map(p => p.split(' ')[0]), ['GET', 'HEAD', 'HEAD', 'GET', 'GET']);
  assert.ok(pedidos.every(p => !p.includes('50') && !p.includes('-10')));
  cai = true; await x.atualizar(AGORA + 14400);
  assert.equal(x.avisos(AGORA + 14400).length, 1);
  assert.equal(x.avisos(AGORA + 14400 + 13 * 3600), null);
});
test('notificação do INMET: amarelo uma vez por sequência e de dia; laranja na hora; nova tentativa sem internet', async () => {
  const env = []; let r = { aparelhos: 1, entregues: 1 };
  const monitor = criarMonitor(async (tipo, m) => { env.push(m.titulo); return r; }, () => {});
  const pub = (lista, t) => ({ fuso_min: -180, estacao: null, sinais: [], inmet: { avisos: inmet.agrupar(inmet.extrair({ hoje: lista }, LAT, LON), t) } });
  const amanha = aviso(2, { inicio: '2026-12-20 00:00', fim: '2026-12-20 23:59' });
  await monitor(pub([], AGORA), AGORA);
  await monitor(pub([aviso(1)], AGORA), AGORA);
  await monitor(pub([aviso(1)], AGORA), AGORA + 60);
  await monitor(pub([aviso(1), amanha], AGORA), AGORA + 120);
  assert.deepEqual(env, ['Aviso do INMET: Tempestade (Perigo Potencial)']);
  const noite = AGORA + 7 * 3600;  // 23 h
  await monitor(pub([aviso(1), amanha, aviso(3, { descricao: 'Chuvas Intensas', inicio: '2026-12-19 22:00', fim: '2026-12-20 10:00' })], noite), noite);
  assert.equal(env.length, 1);
  r = { aparelhos: 1, entregues: 0 };
  const laranja = [aviso(1, { id_severidade: 7, severidade: 'Perigo' })];
  await monitor(pub(laranja, noite), noite + 60);
  r = { aparelhos: 1, entregues: 1 };
  await monitor(pub(laranja, noite), noite + 120);
  await monitor(pub(laranja, noite), noite + 180);
  assert.deepEqual(env.slice(1), ['Aviso do INMET: Tempestade (Perigo)', 'Aviso do INMET: Tempestade (Perigo)']);
  // Aviso amarelo trocado por outro (id novo) no dia seguinte, depois do laranja: fica quieto.
  const dia2 = AGORA + 86400;
  await monitor(pub([aviso(9, { inicio: '2026-12-20 08:00', fim: '2026-12-20 23:59' })], dia2), dia2);
  assert.equal(env.length, 3);
  // Dois dias depois sem notificar o evento: volta a avisar.
  const dia4 = AGORA + 3 * 86400;
  await monitor(pub([aviso(10, { inicio: '2026-12-22 08:00', fim: '2026-12-22 23:59' })], dia4), dia4);
  assert.equal(env.length, 4);
});

// 2 dias locais (fuso -3 h) em horas: a chuva de cada modelo numa hora do primeiro dia.
function resposta(chuvas, hora = 15) {
  const t0 = Date.parse('2026-12-19T03:00:00Z') / 1000, time = Array.from({ length: 48 }, (_, i) => t0 + i * 3600), hourly = { time };
  conj.MODELOS.forEach((m, k) => { hourly['precipitation_' + m] = time.map((_, i) => (chuvas[k] === null ? null : i === hora ? chuvas[k] : 0)); });
  return { hourly };
}
test('chuva combinada: mediana por hora, contagem e valor do europeu', () => {
  const { dias } = conj.combinar(resposta([14, 2, 3, 0, 12, 3, 4, null, 0]), -180);
  assert.deepEqual(dias[0], { t: Date.parse('2026-12-19T03:00:00Z') / 1000, chuva_mm: 3, modelos: 8, com_chuva: 6, com_10mm: 2, europeu_mm: 14 });
  // A hora que termina a meia-noite (00h do dia seguinte) conta no dia que acabou.
  assert.equal(conj.combinar(resposta(Array(9).fill(5), 24), -180).dias[0].chuva_mm, 5);
  assert.deepEqual(conj.combinar(resposta([1, 1, 1, 1, null, null, null, null, null]), -180).dias, []);
  assert.equal(conj.mediana([4, 1, null, 3]), 3);
});
test('rede: insiste na falha de conexão, não na recusa; página não espera a previsão nova', async () => {
  const { comTentativas } = require('../../backend/rede');
  let n = 0;
  assert.equal(await comTentativas(async () => { if (++n < 3) throw new Error('rede'); return 'ok'; }, 'u'), 'ok');
  n = 0;
  await assert.rejects(comTentativas(async () => { n++; throw new Error('rede'); }, 'u', { tentativas: 2 }));
  assert.equal(n, 2);
  n = 0;
  assert.equal((await comTentativas(async () => { n++; return { ok: false, status: 503 }; }, 'u')).status, 503);
  assert.equal(n, 1);
  n = 0;
  const p = require('../../backend/previsao').criar({ latitude: LAT, longitude: LON }, async () => (n++ ? new Promise(() => {}) : { ok: true, json: async () => ({ current: { temperature_2m: 20 } }) }));
  await p.obter();
  const real = Date.now;
  try {
    Date.now = () => real() + 31 * 60000;
    assert.equal((await p.obter()).desatualizada, undefined);
    Date.now = () => real() + 121 * 60000;
    assert.equal((await p.obter()).desatualizada, true);
  } finally { Date.now = real; }
});
test('chuva combinada: grava o previsto e sobrevive a falha', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'conj-')), banco = abrir(path.join(pasta, 't.db')); let ok = true;
  try {
    const x = conj.criar({ latitude: LAT, longitude: LON, fuso_min: -180 }, async () => ({ ok, status: 500, json: async () => resposta(Array(9).fill(5)) }), (h, a) => banco.gravarConjunto(h, a));
    await x.atualizar(AGORA); await x.atualizar(AGORA + 60);
    const l = banco.db.prepare('SELECT COUNT(*) n, MIN(alvo) a FROM conjunto_horas').get();
    assert.ok(l.n > 20 && l.n < 48 && l.a > AGORA);
    ok = false; await x.atualizar(AGORA + 3600);
    assert.equal(x.estado.erro, 'respondeu 500');
    assert.equal(x.dias(AGORA + 3600)[0].chuva_mm, 5);
    assert.deepEqual(x.dias(AGORA + 13 * 3600), []);
    assert.equal(banco.inmetAvisado('1:6'), false); banco.marcarInmet('1:6', AGORA); assert.equal(banco.inmetAvisado('1:6'), true);
  } finally { banco.fechar(); fs.rmSync(pasta, { recursive: true, force: true }); }
});
test('chuva combinada: guarda a mediana de cada hora para o detalhe do dia', async () => {
  const x = conj.criar({ latitude: LAT, longitude: LON, fuso_min: -180 }, async () => ({ ok: true, json: async () => resposta(Array(9).fill(5)) }));
  assert.deepEqual(x.horas(AGORA), []);
  await x.atualizar(AGORA);
  const h = x.horas(AGORA).find(v => v.chuva_mm > 0);
  assert.equal(h.chuva_mm, 5);
  assert.equal(h.n, 9);
});
