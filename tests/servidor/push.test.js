// Testes das notificacoes (backend/push.js): node --test tests/servidor
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { iniciar } = require('../../backend/servidor');
const { gerarHash } = require('../../backend/acesso');
const { cifrar, jwtVapid, carregarChaves, enderecoValido } = require('../../backend/push');

const b64u = b => Buffer.from(b).toString('base64url');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

// "Celular": par de chaves e segredo, como o navegador gera na inscricao.
function aparelho() {
  const ecdh = crypto.createECDH('prime256v1');
  const pub = ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, pub, auth, keys: { p256dh: b64u(pub), auth: b64u(auth) } };
}

// Decifra como o navegador (RFC 8291 passo a passo com HMAC, sem hkdfSync).
function decifrar(corpo, ap) {
  const sal = corpo.subarray(0, 16), rs = corpo.readUInt32BE(16), n = corpo[20];
  const as = corpo.subarray(21, 21 + n), cifrado = corpo.subarray(21 + n);
  assert.equal(rs, 4096);
  assert.equal(n, 65);
  const ecdh = ap.ecdh.computeSecret(as);
  const prkKey = hmac(ap.auth, ecdh);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), ap.pub, as, Buffer.from([1])]));
  const prk = hmac(sal, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cifrado.subarray(cifrado.length - 16));
  const claro = Buffer.concat([d.update(cifrado.subarray(0, cifrado.length - 16)), d.final()]);
  assert.equal(claro[claro.length - 1], 2, 'delimitador do ultimo registro');
  return claro.subarray(0, claro.length - 1).toString();
}

// Confere o JWT VAPID com a chave publica (formato bruto de 65 bytes).
function conferirJwt(jwt, publica) {
  const [c, p, a] = jwt.split('.');
  const raw = Buffer.from(publica, 'base64url');
  const chave = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${c}.${p}`), { key: chave, dsaEncoding: 'ieee-p1363' }, Buffer.from(a, 'base64url')), 'assinatura VAPID');
  assert.deepEqual(JSON.parse(Buffer.from(c, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  return JSON.parse(Buffer.from(p, 'base64url'));
}

test('cifragem aes128gcm decifra como no navegador', () => {
  const ap = aparelho();
  const texto = JSON.stringify({ titulo: 'Frente de temporal chegando', texto: 'ção ãé' });
  const corpo = cifrar(texto, ap.keys.p256dh, ap.keys.auth);
  assert.equal(decifrar(corpo, ap), texto);
  // Duas cifragens do mesmo texto nunca sao iguais (sal e chave efemera novos).
  assert.notDeepEqual(cifrar(texto, ap.keys.p256dh, ap.keys.auth), corpo);
});

test('chaves VAPID são criadas uma vez e o JWT é válido', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'));
  const arq = path.join(pasta, 'chaves.json');
  const k1 = carregarChaves(arq), k2 = carregarChaves(arq);
  assert.equal(k1.publica, k2.publica);
  assert.equal(Buffer.from(k1.publica, 'base64url').length, 65);
  const agora = 1800000000;
  const c = conferirJwt(jwtVapid('https://fcm.googleapis.com', 'https://exemplo.site', k2.privada, agora), k1.publica);
  assert.deepEqual(c, { aud: 'https://fcm.googleapis.com', exp: agora + 12 * 3600, sub: 'https://exemplo.site' });
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('só aceita serviços de envio conhecidos, em https', () => {
  assert.ok(enderecoValido('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(enderecoValido('https://web.push.apple.com/QGx'));
  assert.ok(enderecoValido('https://updates.push.services.mozilla.com/wpush/v2/x'));
  assert.ok(enderecoValido('https://wns2-bl2p.notify.windows.com/w/?token=x'));
  assert.ok(!enderecoValido('http://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(!enderecoValido('https://192.168.0.1/x'));
  assert.ok(!enderecoValido('https://fcm.googleapis.com.mal.site/x'));
  assert.ok(!enderecoValido('lixo'));
});

// ---------- servidor + servico de envio falso ----------

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'push-srv-'));
const recebidos = [];
let respostaFalso = 201, falso, base, srv, cookieAdmin, cookieCasa;

test.before(async () => {
  falso = http.createServer((req, res) => {
    const partes = [];
    req.on('data', p => partes.push(p));
    req.on('end', () => { recebidos.push({ url: req.url, headers: req.headers, corpo: Buffer.concat(partes) }); res.writeHead(respostaFalso); res.end(); });
  }).listen(0, '127.0.0.1');
  await new Promise(r => falso.once('listening', r));
  srv = iniciar({ porta: 0, token_estacao: 'token-de-teste-123456', token_leitura: '', banco: path.join(pasta, 't.db'), fuso_min: -180, nome: 'Teste',
    admin_usuario: 'paulo', admin_senha: await gerarHash('senha-de-teste-longa'), estacao_url: 'http://127.0.0.1:9', coletar_pluviometro: false,
    usuarios: [{ usuario: 'casa', senha: await gerarHash('senha-da-casa-longa'), papel: 'leitura' }],
    push_chaves: path.join(pasta, 'push-chaves.json'), push_monitor: false, push_contato: 'https://exemplo.site',
    push_endereco_valido: u => u.startsWith(`http://127.0.0.1:${falso.address().port}/`) });
  await new Promise(r => srv.servidor.once('listening', r));
  base = `http://127.0.0.1:${srv.servidor.address().port}`;
  const entrar = async (usuario, senha) => {
    const r = await fetch(base + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, senha }) });
    assert.equal(r.status, 200);
    return r.headers.get('set-cookie').split(';')[0];
  };
  cookieAdmin = await entrar('paulo', 'senha-de-teste-longa');
  cookieCasa = await entrar('casa', 'senha-da-casa-longa');
});
test.after(() => { srv.parar(); falso.close(); fs.rmSync(pasta, { recursive: true, force: true }); });

const postar = (rota, corpo, cookie, extras = {}) => fetch(base + '/api/push/' + rota, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...extras }, body: JSON.stringify(corpo) });
const ep = n => `http://127.0.0.1:${falso.address().port}/envio/${n}`;

test('inscrição: exige login, valida endereço e chaves, guarda preferências', async () => {
  const ap = aparelho();
  const r0 = await fetch(base + '/api/push/chave');
  assert.equal((await r0.json()).chave.length, 87);
  assert.equal((await postar('inscrever', { inscricao: { endpoint: ep(1), keys: ap.keys } })).status, 401);
  assert.equal((await postar('inscrever', { inscricao: { endpoint: 'https://192.168.0.5/x', keys: ap.keys } }, cookieAdmin)).status, 400);
  assert.equal((await postar('inscrever', { inscricao: { endpoint: ep(1), keys: { p256dh: 'abc', auth: ap.keys.auth } } }, cookieAdmin)).status, 400);
  assert.equal((await postar('inscrever', { inscricao: { endpoint: ep(1), keys: ap.keys } }, cookieAdmin, { Origin: 'https://outro.site' })).status, 403);
  const r = await postar('inscrever', { inscricao: { endpoint: ep(1), keys: ap.keys }, prefs: { estacao: false } }, cookieCasa);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).prefs, { avisos: true, inmet: true, resumo: true, chuva: true, estacao: false });
  const e = await (await postar('estado', { endpoint: ep(1) }, cookieCasa)).json();
  assert.deepEqual(e, { inscrito: true, prefs: { avisos: true, inmet: true, resumo: true, chuva: true, estacao: false } });
  assert.deepEqual(await (await postar('estado', { endpoint: ep(99) }, cookieCasa)).json(), { inscrito: false });
});

test('envio de teste chega cifrado e assinado ao serviço', async () => {
  const ap = aparelho();
  await postar('inscrever', { inscricao: { endpoint: ep(2), keys: ap.keys } }, cookieAdmin);
  recebidos.length = 0;
  const r = await postar('teste', { endpoint: ep(2) }, cookieAdmin);
  assert.equal(r.status, 200);
  assert.equal(recebidos.length, 1);
  const h = recebidos[0].headers;
  assert.equal(recebidos[0].url, '/envio/2');
  assert.equal(h['content-encoding'], 'aes128gcm');
  assert.equal(h.ttl, '300');
  const [, jwt, k] = h.authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, srv.push.chave);
  const c = conferirJwt(jwt, srv.push.chave);
  assert.equal(c.aud, `http://127.0.0.1:${falso.address().port}`);
  assert.equal(c.sub, 'https://exemplo.site');
  assert.equal(JSON.parse(decifrar(recebidos[0].corpo, ap)).titulo, 'Notificações ativas');
  // Logo em seguida: espera alguns segundos.
  assert.equal((await postar('teste', { endpoint: ep(2) }, cookieAdmin)).status, 429);
});

test('monitor: só avisa mudanças, respeita preferências e apaga inscrição vencida', async () => {
  recebidos.length = 0;
  const pub = (o = {}) => ({ fuso_min: -180, estacao: { online: true, chovendo: false, chuva_hoje_mm: 0, ultimo_contato: '2026-12-03T15:00:00Z', ...o.est }, sinais: o.sinais || [] });
  const sinal = { nivel: 'perigo', icone: 'raio', fonte: 'estação', titulo: 'Frente de temporal chegando', texto: 'A temperatura caiu.' };
  const modelo = { nivel: 'info', icone: 'chuva', fonte: 'modelo', titulo: 'Chuva provável nas próximas horas', texto: 'x' };
  const t0 = 1800000000;
  // A primeira verificacao so registra o estado (reiniciar o servidor nao repete avisos).
  assert.deepEqual(await srv.push.monitor(pub({ sinais: [sinal], est: { chovendo: true } }), t0), []);
  assert.deepEqual(await srv.push.monitor(pub(), t0 + 60), []);
  let r = await srv.push.monitor(pub({ sinais: [sinal, modelo], est: { chovendo: true, intensidade_mm_h: 12.4, chuva_hoje_mm: 1.5 } }), t0 + 120);
  assert.deepEqual(r.map(x => x.titulo), ['Frente de temporal chegando', 'Começou a chover']);
  // Dois aparelhos inscritos (casa e admin) x 2 mensagens.
  assert.equal(recebidos.length, 4);
  // O mesmo sinal de novo logo depois: nada (no maximo a cada 3 h).
  await srv.push.monitor(pub(), t0 + 180);
  r = await srv.push.monitor(pub({ sinais: [sinal] }), t0 + 240);
  assert.deepEqual(r, []);
  // Estacao parou: so o aparelho com "estacao" ligado recebe (o da casa desligou).
  recebidos.length = 0;
  r = await srv.push.monitor({ fuso_min: -180, estacao: { online: false, ultimo_contato: '2026-12-03T15:00:00Z' }, sinais: [] }, t0 + 300);
  assert.deepEqual(r.map(x => x.titulo), ['Estação sem contato']);
  assert.deepEqual(recebidos.map(x => x.url), ['/envio/2']);
  // O servico diz que a inscricao acabou (410): ela e apagada.
  respostaFalso = 410;
  r = await srv.push.monitor(pub(), t0 + 360);
  assert.deepEqual(r.map(x => x.titulo), ['Estação voltou']);
  respostaFalso = 201;
  assert.deepEqual(await (await postar('estado', { endpoint: ep(2) }, cookieAdmin)).json(), { inscrito: false });
  assert.deepEqual(await (await postar('estado', { endpoint: ep(1) }, cookieCasa)).json(), { inscrito: true, prefs: { avisos: true, inmet: true, resumo: true, chuva: true, estacao: false } });
});

test('cancelar remove a inscrição', async () => {
  assert.equal((await postar('cancelar', { endpoint: ep(1) })).status, 200);
  assert.deepEqual(await (await postar('estado', { endpoint: ep(1) }, cookieCasa)).json(), { inscrito: false });
});

test('site instalável: manifesto, ícones e service worker', async () => {
  let r = await fetch(base + '/manifest.webmanifest');
  assert.match(r.headers.get('content-type'), /application\/manifest\+json/);
  const m = await r.json();
  assert.equal(m.display, 'standalone');
  for (const i of m.icons) {
    const f = await fetch(base + i.src);
    assert.equal(f.status, 200, i.src);
    if (i.type === 'image/png') assert.equal(f.headers.get('content-type'), 'image/png');
  }
  r = await fetch(base + '/sw.js');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(base + '/apple-touch-icon.png')).status, 200);
});
