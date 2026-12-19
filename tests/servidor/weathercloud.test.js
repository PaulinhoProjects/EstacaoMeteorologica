// Testes do envio ao Weathercloud (chaves ficticias, servico falso).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { criar, montarDados, credenciaisValidas } = require('../../backend/weathercloud');
const wu = require('../../backend/wunderground');
const { iniciar } = require('../../backend/servidor');
const ID = '0123456789abcdef', CHAVE = '00112233445566778899aabbccddeeff';
const T = Date.UTC(2026, 11, 20, 3, 5) / 1000;
const atual = (m = {}, c = {}) => ({ utc: T, medidos: { temp_c: 24.56, umid_pct: 70.4, vento_kmh: 18, direcao_graus: 90, ...m },
  calculados: { ponto_orvalho_c: 18.9, pressao_mar_hpa: 1013.2, pressao_estimada: false, chuva_hoje_mm: 12.75, intensidade_mm_h: 3, ...c } });
const l = (g, v) => ({ biruta_graus: g, vento_kmh: v });

test('converte unidades e direção média', () => {
  assert.deepEqual(montarDados(atual(), [l(350, 18), l(10, 18), l(0, 36)]), { date: '20261220', time: '0305', temp: '246', hum: '70', dew: '189',
    bar: '10132', wspd: '50', wspdavg: '67', wspdhi: '100', wdir: '90', wdiravg: '0', rain: '128', rainrate: '30' });
  assert.equal(montarDados(atual({ temp_c: -0.04 }), []).temp, '0');
});
test('omite o que não foi medido', () => {
  const p = montarDados(atual({ temp_c: null, vento_kmh: null, direcao_graus: -1 }, { pressao_estimada: true }), []);
  for (const c of ['temp', 'bar', 'wspd', 'wspdavg', 'wdir', 'wdiravg']) assert.ok(!(c in p), c);
});
test('respeita 10 min, recusa medida velha e não vaza a chave', async () => {
  const logs = []; let n = 0, resp = '200', falha = false;
  const w = criar({ id: ID, chave: CHAVE, obter: () => ({ atual: atual(), ultimos10: [] }), log: x => logs.push(x),
    buscar: async u => { n++; if (falha) throw new Error('falhou ' + u); return { ok: true, status: 200, text: async () => resp }; } });
  assert.equal(await w.verificar(T + 30), true);
  assert.equal(await w.verificar(T + 120), false);
  assert.equal(n, 1);
  const velho = criar({ id: ID, chave: CHAVE, obter: () => ({ atual: atual(), ultimos10: [] }), buscar: async () => { n++; } });
  assert.equal(await velho.verificar(T + 301), false);
  assert.equal(n, 1);
  w.estado.ultima_tentativa = null; resp = '401';
  assert.equal(await w.verificar(T + 60), false);
  assert.equal(w.estado.erro, 'ID ou chave incorretos');
  w.estado.ultima_tentativa = null; falha = true;
  assert.equal(await w.verificar(T + 60), false);
  assert.ok(!JSON.stringify([logs, w.estado]).includes(CHAVE));
});
test('Weather Underground: unidades americanas, 5 min e resposta "success"', async () => {
  const p = wu.montarDados(atual({ temp_c: 25, vento_kmh: 16.09344 }, { pressao_mar_hpa: 1013.25, chuva_1h_mm: 2.54, chuva_hoje_mm: 25.4, ponto_orvalho_c: 0 }));
  assert.deepEqual(p, { dateutc: '2026-12-20 03:05:00', tempf: '77.0', humidity: '70', dewptf: '32.0', baromin: '29.921', windspeedmph: '10.0', winddir: '90', rainin: '0.100', dailyrainin: '1.000' });
  const vazio = wu.montarDados(atual({ temp_c: null, vento_kmh: null, direcao_graus: -1 }, { pressao_estimada: true }));
  for (const c of ['tempf', 'windspeedmph', 'winddir', 'baromin']) assert.ok(!(c in vazio), c);
  const urls = []; let r = { ok: true, status: 200, text: async () => 'success\n' }, t = T;
  const w = wu.criar({ id: 'ISAOTEST1', chave: 'abcd1234', obter: () => ({ atual: { ...atual(), utc: t }, ultimos10: [] }), buscar: async u => { urls.push(new URL(u)); return r; } });
  assert.equal(await w.verificar(T), true);
  assert.equal(await w.verificar(t = T + 240), false);
  assert.equal(await w.verificar(t = T + 300), true);
  assert.equal(urls.length, 2);
  assert.equal(urls[0].protocol + urls[0].hostname, 'https:weatherstation.wunderground.com');
  assert.deepEqual([urls[0].searchParams.get('ID'), urls[0].searchParams.get('PASSWORD'), urls[0].searchParams.get('action')], ['ISAOTEST1', 'abcd1234', 'updateraw']);
  r = { ok: false, status: 401 };
  assert.equal(await w.verificar(t = T + 600), false);
  assert.equal(w.estado.erro, 'ID ou chave incorretos');
});
test('valida o formato das credenciais', () => {
  assert.ok(credenciaisValidas({ id: ID, chave: CHAVE }));
  for (const x of [null, {}, { id: ID }, { id: ID, chave: 'a b' }]) assert.ok(!credenciaisValidas(x));
});
test('servidor: envia do banco e mostra o estado sem a chave', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-')), pedidos = [];
  const falso = http.createServer((q, r) => { pedidos.push(new URL(q.url, 'http://x').searchParams); r.end('200'); }).listen(0, '127.0.0.1');
  await new Promise(r => falso.once('listening', r));
  const srv = iniciar({ porta: 0, token_estacao: 'token-de-teste-123456', token_leitura: 'leitura-de-teste-123456', banco: path.join(pasta, 't.db'), fuso_min: -180,
    nome: 'T', estacao_url: '', push: false, weathercloud: { id: ID, chave: CHAVE }, weathercloud_url: `http://127.0.0.1:${falso.address().port}/v01/set` });
  try {
    await new Promise(r => srv.servidor.once('listening', r));
    const base = `http://127.0.0.1:${srv.servidor.address().port}`, utc = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString().replace('.000', '');
    const r = await fetch(base + '/api/estacao', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-de-teste-123456' },
      body: JSON.stringify({ estacao: 'estacao-abc', firmware: 'x', altitude_m: 500, pressao_ajuste_hpa: 0, leituras: [{ utc, janela_s: 60, estado: 0, bmp_temp_c: 25, bmp_pressao_hpa: 950,
        dht_temp_c: 22.5, dht_umid_pct: 80, chuva_pulsos: 0, chuva_pulsos_desde_boot: 0, chuva_mm: 0, anem_pulsos: 1, anem_hz: 1, vento_kmh: 3.6, biruta_adc: 1, biruta_mv: 1, biruta_graus: 180, uptime_s: 60 }] }) });
    assert.equal(r.status, 200);
    assert.equal(await srv.nuvens.weathercloud.verificar(), true);
    const p = pedidos[0];
    assert.deepEqual([p.get('wid'), p.get('key'), p.get('temp'), p.get('wspd'), p.get('wdir')], [ID, CHAVE, '225', '10', '180']);
    const s = await (await fetch(base + '/api/admin/servidor', { headers: { Authorization: 'Bearer leitura-de-teste-123456' } })).text();
    assert.equal(JSON.parse(s).weathercloud.enviados, 1);
    assert.ok(!s.includes(CHAVE) && !s.includes(ID));
  } finally { srv.parar(); falso.close(); fs.rmSync(pasta, { recursive: true, force: true }); }
});
