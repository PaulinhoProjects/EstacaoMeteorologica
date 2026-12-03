// Testes do servidor: node --test tests/servidor
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { iniciar, lerEstacao } = require('../../backend/servidor');
const calc = require('../../backend/calculos');

const TOKEN = 'token-de-teste-123456';
const LEITURA = 'leitura-de-teste-123456';
const SENHA = 'senha-de-teste-longa';
const SENHA_CASA = 'senha-da-casa-longa';
const { gerarHash } = require('../../backend/acesso');
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'estacao-'));
let srv, base;

test.before(async () => {
  srv = iniciar({ porta: 0, token_estacao: TOKEN, token_leitura: LEITURA, banco: path.join(pasta, 't.db'), fuso_min: -180, nome: 'Teste',
    admin_usuario: 'paulo', admin_senha: await gerarHash(SENHA), estacao_url: 'http://127.0.0.1:9',
    usuarios: [{ usuario: 'casa', senha: await gerarHash(SENHA_CASA), papel: 'leitura' },
      { usuario: 'Paulo', senha: await gerarHash('nao-deve-valer'), papel: 'leitura' }] });  // repete o admin: ignorado
  await new Promise(r => srv.servidor.once('listening', r));
  base = `http://127.0.0.1:${srv.servidor.address().port}`;
});
test.after(() => { srv.parar(); fs.rmSync(pasta, { recursive: true, force: true }); });

// Lote como o firmware envia (utc = fim do minuto).
function lote(inicio, n, chuvaEm = []) {
  const leituras = [];
  for (let i = 0; i < n; i++) {
    const t = inicio + i * 60;
    leituras.push({ utc: new Date(t * 1000).toISOString().replace('.000', ''), janela_s: 60, estado: 0,
      bmp_temp_c: 25.1, bmp_pressao_hpa: 915.2, dht_temp_c: 20 + i * 0.1, dht_umid_pct: 70,
      chuva_pulsos: chuvaEm.includes(i) ? 2 : 0, chuva_pulsos_desde_boot: 0, chuva_mm: chuvaEm.includes(i) ? 0.5 : 0,
      anem_pulsos: 12, anem_hz: 0.2, vento_kmh: 1.33 + i, biruta_adc: 3700, biruta_mv: 3100, biruta_graus: 90, uptime_s: 120 + i * 60 });
  }
  return { estacao: 'estacao-abc123', firmware: '2026.11.30', altitude_m: 520, pressao_ajuste_hpa: 1.2, leituras };
}
// API completa: outros sistemas usam Bearer token_leitura.
const ler = (u, h = {}) => fetch(base + u, { headers: { Authorization: 'Bearer ' + LEITURA, ...h } });
const postar = (corpo, token = TOKEN) => fetch(base + '/api/estacao', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(corpo) });

test('recebe lote, ignora repetidos e recusa token errado', async () => {
  const agora = Math.floor(Date.now() / 60000) * 60;
  const l = lote(agora - 29 * 60, 30, [25, 27]);
  let r = await postar(l);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { recebidas: 30, novas: 30, invalidas: 0 });
  r = await postar(l);
  assert.deepEqual(await r.json(), { recebidas: 30, novas: 0, invalidas: 0 });
  r = await postar(l, 'errado-errado-errado');
  assert.equal(r.status, 401);
});

test('linha inválida é contada e não derruba o lote', async () => {
  const l = lote(Math.floor(Date.now() / 60000) * 60 - 40 * 60, 2);
  l.leituras[1].dht_temp_c = 'x';
  const r = await postar(l);
  assert.deepEqual(await r.json(), { recebidas: 2, novas: 1, invalidas: 1 });
  assert.equal((await postar({ estacao: 'X Y', leituras: [] })).status, 400);
});

test('atual traz medidos e calculados', async () => {
  const r = await ler('/api/estacoes/estacao-abc123/atual');
  assert.equal(r.status, 200);
  const a = await r.json();
  assert.equal(a.medidos.pressao_hpa, 915.2);
  assert.equal(a.calculados.pressao_local_hpa, 916.4);
  assert.equal(a.calculados.pressao_mar_hpa, 975); // 916,4 × 1,06399 (520 m)
  assert.equal(a.calculados.chuva_10min_mm, 1);
  assert.equal(a.calculados.chovendo, true);
  assert.equal(a.altitude_m, 520);
});

test('série agrega por hora e leituras saem em CSV', async () => {
  let r = await ler('/api/estacoes/estacao-abc123/serie?passo=3600');
  const s = await r.json();
  assert.equal(s.passo_s, 3600);
  const total = s.grupos.reduce((x, g) => x + g.chuva_mm, 0);
  assert.equal(total, 1);
  assert.equal(s.grupos.reduce((x, g) => x + g.minutos, 0), 31);
  r = await ler('/api/estacoes/estacao-abc123/leituras?formato=csv');
  const csv = await r.text();
  assert.match(csv, /^utc,janela_s,estado,/);
  assert.equal(csv.trim().split('\n').length, 32);
  assert.equal((await ler('/api/estacoes/nao-existe/atual')).status, 404);
});

test('dia local: registro de 00:00 pertence ao dia anterior', () => {
  const meiaNoite = Date.UTC(2026, 10, 30, 3, 0, 0) / 1000; // 00:00 em Brasília
  const g = calc.agregar([{ utc: meiaNoite, chuva_mm: 1 }, { utc: meiaNoite + 60, chuva_mm: 2 }], 86400, -180, {});
  assert.equal(g.length, 2);
  assert.equal(g[0].chuva_mm, 1);
  assert.equal(new Date(g[0].inicio * 1000).toISOString(), '2026-11-29T03:00:00.000Z');
});

test('ponto de orvalho e pressão ao nível do mar', () => {
  assert.equal(Math.round(calc.pontoOrvalho(25, 60) * 10) / 10, 16.7);
  assert.equal(calc.pressaoMar(1013.25, 0), null);
  assert.equal(Math.round(calc.pressaoMar(954.6, 500) * 10) / 10, 1013.2);
});

test('indicadores do tempo', () => {
  assert.equal(Math.round(calc.sensacao(32, 60, 5)), 37);          // índice de calor
  assert.equal(Math.round(calc.sensacao(5, 80, 20)), 1);           // vento frio
  assert.equal(calc.sensacao(22, 60, 5), null);
  assert.equal(calc.tendencia(-2.5), 'caindo');
  assert.equal(calc.tendencia(0.2), 'estável');
  assert.equal(calc.riscoGeada(0.5), 'alto');
  assert.equal(calc.riscoGeada(8), null);
});

test('estação × modelo: viés, erro e acerto de chuva', () => {
  const h0 = Date.UTC(2026, 10, 20, 3) / 1000, leit = [], prev = [];
  for (let i = 1; i <= 48 * 60; i++) {
    const t = h0 + i * 60;
    leit.push({ utc: t, dht_temp_c: 20, dht_umid_pct: 70, vento_kmh: 2, chuva_mm: i <= 60 ? 0.1 : 0 }); // 6 mm na 1ª hora do dia 1
  }
  for (let k = 1; k <= 48; k++) {
    const alvo = h0 + k * 3600;
    prev.push({ alvo, obtida: alvo, temp_c: 21.5, umid_pct: 64, vento_kmh: 8, chuva_mm: k === 1 ? 4 : 0 });
    prev.push({ alvo, obtida: alvo - 86400, temp_c: 18, umid_pct: 70, vento_kmh: 2, chuva_mm: 0 });
  }
  const r = calc.comparar(leit, prev, -180, h0, h0 + 48 * 3600);
  const m = r.estatisticas.modelo, p = r.estatisticas.p24;
  assert.equal(m.temp_c.vies, 1.5);
  assert.equal(m.umid_pct.vies, -6);
  assert.equal(m.vento_kmh.erro_medio, 6);
  assert.equal(p.temp_c.vies, -2);
  assert.equal(m.chuva_mm.medido_total, 6);
  assert.equal(m.chuva_mm.previsto_total, 4);
  assert.deepEqual([m.chuva_mm.dias, m.chuva_mm.dias_acerto], [2, 2]);
  assert.deepEqual([p.chuva_mm.dias, p.chuva_mm.dias_acerto], [2, 1]); // 24 h antes não previu a chuva
  assert.equal(r.diario.length, 2);
  assert.equal(r.diario[0].medido.chuva_mm, 6);
});

test('previsão: normaliza a resposta do Open-Meteo e guarda a resposta por 30 min', async () => {
  const { criar, normalizar, linhasParaGravar } = require('../../backend/previsao');
  const agora = 1796000000;
  const j = { timezone: 'America/Sao_Paulo', utc_offset_seconds: -10800, elevation: 800,
    current: { time: agora, temperature_2m: 22.1, weather_code: 2, is_day: 1, cloud_cover: 40, pressure_msl: 1012.3, surface_pressure: 925.04 },
    hourly: { time: [agora, agora + 3600], temperature_2m: [22, 23], relative_humidity_2m: [60, 55], precipitation_probability: [0, 70],
      precipitation: [0, 1.2], weather_code: [2, 61], wind_speed_10m: [6, 8], wind_gusts_10m: [15, 20], wind_direction_10m: [90, 100], is_day: [1, 1],
      pressure_msl: [1012.34, 1011.8] },
    daily: { time: [agora - 86400 * 2, agora - 3600], temperature_2m_min: [2.5, 12], temperature_2m_max: [20, 25], precipitation_sum: [0, 3],
      weather_code: [0, 61], et0_fao_evapotranspiration: [4, 5] } };
  const n = normalizar(j, agora);
  assert.equal(n.horas[1].prob_chuva_pct, 70);
  assert.equal(n.horas[0].pressao_mar_hpa, 1012.3);
  assert.equal(n.atual.pressao_local_hpa, 925);
  assert.equal(n.dias[0].passado, true);
  assert.equal(n.dias[0].geada, 'moderado');
  assert.equal(n.dias[1].passado, false);
  let chamadas = 0;
  const p = criar({ latitude: -15, longitude: -47 }, async () => { chamadas++; return { ok: true, json: async () => j }; });
  assert.equal((await p.obter()).atual.temp_c, 22.1);
  await p.obter();
  assert.equal(chamadas, 1); // guardada por 30 min
  assert.equal(criar({}).ativa, false);
  // grava cada hora futura com a hora da consulta e as antigas como valor do modelo para a propria hora
  const g = linhasParaGravar({ horas: [{ t: agora - 7200 * 3 }, { t: agora - 7200 * 3 + 3600 * 5 }, { t: agora + 7200 }, { t: agora + 100 * 3600 }] }, agora);
  const hora = Math.floor(agora / 3600) * 3600;
  assert.equal(g.length, 3);
  assert.equal(g[0].obtida, g[0].alvo);
  assert.equal(g[2].obtida, hora);
});

test('resumo traz acumulados, última chuva e rosa dos ventos', async () => {
  const r = await (await ler('/api/estacoes/estacao-abc123/resumo')).json();
  assert.equal(r.chuva_mm.hoje >= 0, true);
  assert.equal(r.chuva_mm.dias_7, 1);
  assert.ok(r.ultima_chuva.utc);
  assert.equal(r.rosa_7d.setores.length, 8);
  assert.equal(r.rosa_7d.setores[2].pct, 100); // todo o vento de leste (90°)
  assert.equal(r.mes.temp_max.valor >= 20, true);
  assert.equal((await ler('/api/previsao')).status, 404); // sem coordenadas
  const c = await (await ler('/api/estacoes/estacao-abc123/comparacao')).json();
  assert.equal(c.previsao, false);
  assert.deepEqual(c.horas, []);
});

test('pressão estimada (bit 0x40): marcada e sem tendência contra pressão medida', () => {
  const t = 1796000000, meta = { altitude_m: 785, pressao_ajuste_hpa: 0 };
  const l = (utc, p, estado) => ({ utc, estado, bmp_pressao_hpa: p, dht_temp_c: 25, dht_umid_pct: 60, chuva_mm: 0, vento_kmh: 0 });
  // 3 h antes so ha pressao medida: a tendencia nao pode misturar medida com estimada.
  let a = calc.atual([l(t - 10800, 916, 0), l(t, 920, 0x44)], t, -180, meta);
  assert.equal(a.calculados.pressao_estimada, true);
  assert.equal(a.calculados.pressao_3h_hpa, null);
  // Com estimada 3 h antes, a tendencia sai entre estimadas.
  a = calc.atual([l(t - 10800, 916, 0), l(t - 10790, 919, 0x44), l(t, 920, 0x44)], t, -180, meta);
  assert.equal(a.calculados.pressao_3h_hpa, 1);
  // Medida comum continua sem marca.
  a = calc.atual([l(t - 10800, 916, 0), l(t, 917, 0)], t, -180, meta);
  assert.equal(a.calculados.pressao_estimada, false);
  assert.equal(a.calculados.pressao_3h_hpa, 1);
});

// ---------- area publica x privada ----------

const entrar = (dados, h = {}) => fetch(base + '/api/entrar', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(dados) });

test('público vê só o resumo; o resto exige login ou chave', async () => {
  const p = await (await fetch(base + '/api/publico')).json();
  assert.equal(p.nome, 'Teste');
  assert.ok(p.estacao && Number.isFinite(p.estacao.temp_c));
  assert.equal(p.estacao.firmware, undefined);
  assert.equal(p.estacao.estado, undefined);
  for (const u of ['/api/estacoes', '/api/estacoes/estacao-abc123/atual', '/api/admin/servidor', '/api/admin/log', '/api/previsao']) {
    assert.equal((await fetch(base + u)).status, 401, u);
  }
  assert.equal((await ler('/api/estacoes')).status, 200);
  assert.equal((await fetch(base + '/api/estacoes', { headers: { Authorization: 'Bearer errado' } })).status, 401);
  const s = await (await fetch(base + '/api/sessao')).json();
  assert.deepEqual(s, { logado: false, configurado: true });
});

test('login cria sessão HttpOnly/SameSite e logout encerra', async () => {
  assert.equal((await entrar({ usuario: 'paulo', senha: 'errada-errada' })).status, 401);
  let r = await entrar({ usuario: 'Paulo', senha: SENHA, lembrar: true });
  assert.equal(r.status, 200);
  const ck = r.headers.get('set-cookie');
  assert.match(ck, /^sessao=[A-Za-z0-9_-]{40,};/);
  assert.match(ck, /HttpOnly/);
  assert.match(ck, /SameSite=Strict/);
  assert.match(ck, /Max-Age=2592000/);
  assert.doesNotMatch(ck, /Secure/);  // http local; pelo tunel (https) vai Secure
  const cookie = ck.split(';')[0];
  const comCookie = u => fetch(base + u, { headers: { Cookie: cookie } });
  const sessao = await (await comCookie('/api/sessao')).json();
  assert.deepEqual(Object.keys(sessao).sort(), ['expira', 'logado', 'papel', 'usuario']);
  assert.equal(sessao.papel, 'admin');
  assert.equal((await comCookie('/api/estacoes/estacao-abc123/atual')).status, 200);
  const sv = await (await comCookie('/api/admin/servidor')).json();
  assert.ok(sv.banco.leituras > 0 && sv.node && sv.acesso);
  const ses = await (await comCookie('/api/admin/sessoes')).json();
  assert.ok(ses.some(x => x.atual));
  const est = await (await comCookie('/api/admin/estacao')).json();
  assert.equal(est.dados, null);  // estacao_url sem nada escutando
  r = await fetch(base + '/api/sair', { method: 'POST', headers: { Cookie: cookie } });
  assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await comCookie('/api/admin/servidor')).status, 401);
});

test('usuário só leitura vê o painel, mas não log, sessões, coordenadas nem encerra sessões', async () => {
  assert.equal((await entrar({ usuario: 'casa', senha: SENHA })).status, 401);          // senha do admin não serve
  assert.equal((await entrar({ usuario: 'paulo', senha: 'nao-deve-valer' })).status, 401);  // nome repetido na lista é ignorado
  const r = await entrar({ usuario: 'CASA', senha: SENHA_CASA });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { usuario: 'casa', papel: 'leitura' });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const comCookie = (u, o = {}) => fetch(base + u, { ...o, headers: { Cookie: cookie, ...(o.headers || {}) } });
  assert.equal((await (await comCookie('/api/sessao')).json()).papel, 'leitura');
  for (const u of ['/api/estacoes', '/api/estacoes/estacao-abc123/atual', '/api/estacoes/estacao-abc123/resumo',
    '/api/estacoes/estacao-abc123/comparacao', '/api/admin/estacao', '/api/admin/pluviometro']) {
    assert.equal((await comCookie(u)).status, 200, u);
  }
  const sv = await (await comCookie('/api/admin/servidor')).json();
  assert.equal(sv.papel, 'leitura');
  assert.equal(sv.log, false);
  for (const u of ['/api/admin/log', '/api/admin/sessoes']) assert.equal((await comCookie(u)).status, 403, u);
  assert.equal((await comCookie('/api/admin/sessoes/encerrar', { method: 'POST' })).status, 403);
  // o admin vê quem está conectado e com qual papel
  const adm = (await entrar({ usuario: 'paulo', senha: SENHA })).headers.get('set-cookie').split(';')[0];
  const ses = await (await fetch(base + '/api/admin/sessoes', { headers: { Cookie: adm } })).json();
  assert.ok(ses.some(s => s.usuario === 'casa' && s.papel === 'leitura'));
  assert.equal((await comCookie('/api/sair', { method: 'POST' })).status, 200);
});

test('coordenadas só para o administrador; usuário removido perde a sessão', async () => {
  const { criarAcesso } = require('../../backend/acesso');
  const { abrir } = require('../../backend/banco');
  const banco = abrir(path.join(pasta, 'acesso.db'));
  const cfg = { admin_usuario: 'paulo', admin_senha: await gerarHash(SENHA), usuarios: [{ usuario: 'casa', senha: await gerarHash(SENHA_CASA), papel: 'qualquer' }] };
  const req = (h = {}) => ({ headers: { host: 'x', ...h }, socket: { remoteAddress: '127.0.0.1' } });
  const r = await criarAcesso(cfg, banco).entrar(req(), { usuario: 'casa', senha: SENHA_CASA });
  assert.equal(r.corpo.papel, 'leitura');  // papel desconhecido vira o mais restrito
  const ck = { cookie: r.extras['Set-Cookie'].split(';')[0] };
  assert.equal(criarAcesso(cfg, banco).autorizado(req(ck)), 'leitura');
  // config sem o usuario (como depois de --remover e reiniciar): a sessao deixa de valer
  assert.equal(criarAcesso({ ...cfg, usuarios: [] }, banco).autorizado(req(ck)), null);
  assert.equal(criarAcesso(cfg, banco).autorizado(req(ck)), null);  // e foi apagada
  banco.fechar();

  const j = { timezone: 'America/Sao_Paulo', utc_offset_seconds: -10800, elevation: 800,
    current: { time: 1796000000, temperature_2m: 22, weather_code: 2, is_day: 1, cloud_cover: 40, pressure_msl: 1012, surface_pressure: 925 },
    hourly: { time: [], temperature_2m: [], relative_humidity_2m: [], precipitation_probability: [], precipitation: [], weather_code: [],
      wind_speed_10m: [], wind_gusts_10m: [], wind_direction_10m: [], is_day: [], pressure_msl: [] },
    daily: { time: [], temperature_2m_min: [], temperature_2m_max: [], precipitation_sum: [], weather_code: [], et0_fao_evapotranspiration: [] } };
  const s2 = iniciar({ porta: 0, token_estacao: TOKEN, token_leitura: LEITURA, banco: path.join(pasta, 'coord.db'), fuso_min: -180,
    admin_usuario: 'paulo', admin_senha: cfg.admin_senha, usuarios: cfg.usuarios, latitude: -20.5, longitude: -45.1,
    coletar_pluviometro: false, buscar: async () => ({ ok: true, json: async () => j }) });
  await new Promise(ok => s2.servidor.once('listening', ok));
  const b2 = `http://127.0.0.1:${s2.servidor.address().port}`;
  const login = async (usuario, senha) => (await fetch(b2 + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario, senha }) })).headers.get('set-cookie').split(';')[0];
  const servidor = async c => (await (await fetch(b2 + '/api/admin/servidor', { headers: { Cookie: c } })).json()).previsao;
  try {
    const pa = await servidor(await login('paulo', SENHA));
    assert.equal(pa.latitude, -20.5);
    const pl = await servidor(await login('casa', SENHA_CASA));
    assert.equal(pl.fonte, pa.fonte);
    assert.equal(pl.latitude, undefined);
    assert.equal(pl.longitude, undefined);
  } finally { s2.parar(); }
});

test('https pelo túnel: cookie Secure e HSTS', async () => {
  const r = await entrar({ usuario: 'paulo', senha: SENHA }, { 'Cf-Visitor': '{"scheme":"https"}', 'Cf-Connecting-Ip': '203.0.113.9' });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /Secure/);
  assert.doesNotMatch(r.headers.get('set-cookie'), /Max-Age/);  // sem "manter conectado": some ao fechar o navegador
  assert.match(r.headers.get('strict-transport-security') || '', /max-age=/);
});

test('origem de outro site e tentativas repetidas são barradas', async () => {
  assert.equal((await entrar({ usuario: 'paulo', senha: SENHA }, { Origin: 'https://site-malicioso.example' })).status, 403);
  const ip = { 'Cf-Connecting-Ip': '198.51.100.7' };
  for (let i = 0; i < 5; i++) assert.equal((await entrar({ usuario: 'paulo', senha: 'x' + i }, ip)).status, 401);
  const r = await entrar({ usuario: 'paulo', senha: SENHA }, ip);
  assert.equal(r.status, 429);  // bloqueado mesmo com a senha certa
  assert.ok(Number(r.headers.get('retry-after')) > 0);
  assert.equal((await fetch(base + '/api/entrar', { method: 'POST', body: 'usuario=paulo' })).status, 415);
});

test('página com cabeçalhos de segurança', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal((await fetch(base + '/../backend/config.json')).status, 404);
});

test('guarda os eventos do pluviômetro lidos da estação, sem repetir', async () => {
  const http = require('node:http');
  const agora = Math.floor(Date.now() / 1000);
  let dados = { id: 'estacao-pluv01', epoch: agora, uptime_s: 1000, chuva_rejeitados: 1,
    chuva_eventos: [[990, 1, 61234], [700, 2, 40], [500, 3, 0]], token: 'nao-pode-sair' };
  const est = http.createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(dados)); });
  await new Promise(r => est.listen(0, '127.0.0.1', r));
  const pasta2 = fs.mkdtempSync(path.join(os.tmpdir(), 'estacao-pluv-'));
  const s2 = iniciar({ porta: 0, token_estacao: TOKEN, token_leitura: LEITURA, banco: path.join(pasta2, 't.db'), fuso_min: -180,
    estacao_url: `http://127.0.0.1:${est.address().port}`, coletar_pluviometro: false });
  await new Promise(r => s2.servidor.once('listening', r));
  try {
    assert.equal(await s2.coletarPluviometro(), 3);
    // mesma estação 2 s depois: hora calculada muda 1 a 2 s, eventos são os mesmos
    dados = { ...dados, epoch: agora + 32, uptime_s: 1031, chuva_eventos: [[1020, 1, 70000], ...dados.chuva_eventos] };
    assert.equal(await s2.coletarPluviometro(), 1);
    s2.banco.gravarLote('estacao-pluv01', {}, [], null);
    const r = await fetch(`http://127.0.0.1:${s2.servidor.address().port}/api/admin/pluviometro`, { headers: { Authorization: 'Bearer ' + LEITURA } });
    assert.equal(r.status, 200);
    const p = await r.json();
    assert.equal(p.eventos.length, 4);
    assert.deepEqual(p.eventos.map(e => e.tipo), ['valido', 'valido', 'curto', 'pico']);
    assert.equal(p.eventos[0].dur_ms, 70);
    assert.equal(p.eventos[1].utc, new Date((agora - 10) * 1000).toISOString().replace('.000', ''));
    assert.equal(p.h24.validos, 2);
    assert.equal(p.h24.rejeitados, 2);
    assert.equal(p.coleta.rejeitados_desde_que_ligou, 1);
    assert.equal((await fetch(`http://127.0.0.1:${s2.servidor.address().port}/api/admin/pluviometro`)).status, 401);
  } finally {
    s2.parar(); est.close(); fs.rmSync(pasta2, { recursive: true, force: true });
  }
});

test('estação por nome: guarda o IP e procura de novo se ela mudar de endereço', async () => {
  const http = require('node:http');
  const subir = ip => new Promise(ok => { const s = http.createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify({ ip, senha_padrao: true, srv_token: 'segredo' })); }); s.listen(porta, ip, () => ok(s)); });
  let porta = 0;
  let est = await subir('127.0.0.1');
  porta = est.address().port;
  const respostas = ['127.0.0.1', '127.0.0.2'];
  let buscas = 0;
  const procurar = async () => respostas[Math.min(buscas++, respostas.length - 1)];
  const url = `http://estacao-teste.local:${porta}`;
  try {
    let d = await lerEstacao(url, procurar);
    assert.equal(d.ip, '127.0.0.1');
    assert.equal(d.srv_token, undefined);      // chaves não saem da estação
    assert.equal(d.senha_padrao, true);        // sim/não pode
    await lerEstacao(url, procurar);
    assert.equal(buscas, 1);                   // segunda leitura usou o IP guardado
    await new Promise(ok => est.close(ok));
    est = await subir('127.0.0.2');            // a estação mudou de IP
    d = await lerEstacao(url, procurar);
    assert.equal(d.ip, '127.0.0.2');
    assert.equal(buscas, 2);                   // procurou o nome de novo na mesma leitura
  } finally { est.close(); }
});

test('disponibilidade: perdidos, reinício e registros recuperados do cartão', () => {
  const t0 = 1796000000, l = [];
  let up = 600;
  for (let i = 0; i < 120; i++) {
    const utc = t0 + i * 60;
    if (i >= 40 && i < 45) continue;                       // 5 min sem registro: estação desligada
    if (i === 45) up = 30;                                  // voltou: reiniciou
    l.push({ utc, uptime_s: up, recebido: i >= 80 && i < 100 ? t0 + 110 * 60 : utc + 5 });  // 80-99: servidor fora
    up += 60;
  }
  const d = calc.disponibilidade(l, t0 - 60, t0 + 119 * 60 + 30, t0);
  assert.equal(d.registrados, 115);
  assert.equal(d.perdidos_min, 5);
  assert.equal(d.reinicios, 1);
  assert.equal(d.recuperados, 20);
  const tipos = d.eventos.map(e => e.tipo);
  assert.deepEqual(tipos, ['recuperado', 'reinicio']);
  assert.equal(d.eventos[1].perdidos, 5);
  assert.equal(d.eventos[0].registros, 20);
  assert.ok(d.cobertura_pct > 95 && d.cobertura_pct < 97);
  // parada agora: conta como sem dados
  const p = calc.disponibilidade(l, t0 - 60, t0 + 140 * 60, t0);
  assert.equal(p.eventos[0].tipo, 'sem_dados');
});

test('sinais: frente de temporal, pressão além do normal e nada em tempo calmo', () => {
  const t0 = 1796000000;
  const base = (i, extra = {}) => ({ utc: t0 + i * 60, dht_temp_c: 30, dht_umid_pct: 55, vento_kmh: 6, chuva_mm: 0, bmp_pressao_hpa: 920, estado: 0, ...extra });
  const calmo = Array.from({ length: 240 }, (_, i) => base(i));
  assert.deepEqual(calc.sinais(calmo, [], t0 + 239 * 60, {}, []), []);
  // frente: últimos 3 min com 2,5 °C a menos e vento de 25 km/h
  const frente = calmo.map((l, i) => (i >= 237 ? { ...l, dht_temp_c: 27.5, vento_kmh: 25, dht_umid_pct: 66 } : l));
  const s = calc.sinais(frente, [], t0 + 239 * 60, {}, [{ t: t0 + 240 * 60, prob_chuva_pct: 80 }]);
  assert.equal(s[0].titulo, 'Frente de temporal chegando');
  assert.match(s[0].texto, /2,5 °C/);
  assert.match(s[0].texto, /modelo também prevê chuva \(80%/);
  // depois de chover: o esfriamento não vira aviso
  const depois = frente.map((l, i) => (i === 220 ? { ...l, chuva_mm: 0.25 } : l));
  assert.equal(calc.sinais(depois, [], t0 + 239 * 60, {}, []).some(x => x.icone === 'raio'), false);
  // pressão: queda de 2 hPa em 3 h quando o normal do horário é +0,5
  const queda = calmo.map((l, i) => ({ ...l, bmp_pressao_hpa: 920 - Math.max(0, i - 59) * (2 / 180) }));
  const hora = Math.floor((t0 + 239 * 60 - 1) / 3600) * 3600, ph = [];
  for (let k = 1; k <= 3; k++) ph.push({ hora: hora - k * 86400, p: 915.5, n: 60 }, { hora: hora - k * 86400 - 10800, p: 915, n: 60 });
  const sp = calc.sinais(queda, ph, t0 + 239 * 60, {}, []);
  assert.equal(sp[0].titulo, 'Pressão caindo além do normal');
  assert.match(sp[0].texto, /-2,0 hPa em 3 h.*\+0,5 hPa/);
  // a mesma queda é normal se a "maré" do horário também cai 2 hPa
  const phMare = ph.map(h => ({ ...h, p: h.p === 915.5 ? 913 : 915 }));
  assert.deepEqual(calc.sinais(queda, phMare, t0 + 239 * 60, {}, []), []);
});
