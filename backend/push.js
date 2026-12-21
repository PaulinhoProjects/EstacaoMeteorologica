// Notificacoes no celular (Web Push) sem bibliotecas: chaves VAPID (RFC 8292), payload
// cifrado com aes128gcm (RFC 8291 / RFC 8188) e um monitor que avisa quando aparece um
// sinal de mudanca do tempo, quando comeca a chover e quando a estacao para de enviar.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const b64u = b => Buffer.from(b).toString('base64url');
const deB64u = s => Buffer.from(String(s || ''), 'base64url');
const MAX_INSCRICOES = 50;
const PREFS_PADRAO = { avisos: true, inmet: true, resumo: true, chuva: true, estacao: true };

// Servicos de envio dos navegadores (Chrome/Android, Firefox, Safari/iPhone, Edge/Windows).
// O servidor so faz POST para estes enderecos.
const SERVICOS = /(^|\.)(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/i;
function enderecoValido(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && SERVICOS.test(u.hostname) && endpoint.length <= 1000;
  } catch { return false; }
}

// ---------- chaves VAPID ----------

// Gera o par P-256 na primeira vez e guarda em backend/dados (fora do git).
function carregarChaves(arquivo) {
  if (fs.existsSync(arquivo)) {
    const j = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    return { publica: j.publica, privada: crypto.createPrivateKey({ key: j.privada, format: 'jwk' }) };
  }
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  const publica = b64u(Buffer.concat([Buffer.from([4]), deB64u(jwk.x), deB64u(jwk.y)]));
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  fs.writeFileSync(arquivo, JSON.stringify({ publica, privada: jwk }, null, 2), { mode: 0o600 });
  return { publica, privada: privateKey };
}

// JWT ES256 para o servico de envio (aud = origem do endpoint). Valido por 12 h.
function jwtVapid(aud, sub, privada, agora = Math.floor(Date.now() / 1000)) {
  const cab = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const corpo = b64u(JSON.stringify({ aud, exp: agora + 12 * 3600, sub }));
  const ass = crypto.sign('sha256', Buffer.from(`${cab}.${corpo}`), { key: privada, dsaEncoding: 'ieee-p1363' });
  return `${cab}.${corpo}.${b64u(ass)}`;
}

// ---------- cifragem (RFC 8291) ----------

const hkdf = (ikm, sal, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, sal, info, n));

// Cifra o texto para um aparelho (p256dh e auth vem da inscricao do navegador).
function cifrar(texto, p256dh, auth, sal = crypto.randomBytes(16)) {
  const ua = deB64u(p256dh), segredo = deB64u(auth);
  const ecdh = crypto.createECDH('prime256v1');
  const as = ecdh.generateKeys();
  const compartilhado = ecdh.computeSecret(ua);
  const ikm = hkdf(compartilhado, segredo, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32);
  const cek = hkdf(ikm, sal, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(ikm, sal, Buffer.from('Content-Encoding: nonce\0'), 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const cifrado = Buffer.concat([c.update(Buffer.concat([Buffer.from(texto), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const cab = Buffer.alloc(21);
  sal.copy(cab, 0);
  cab.writeUInt32BE(4096, 16);
  cab[20] = as.length;
  return Buffer.concat([cab, as, cifrado]);
}

// Envia uma mensagem a uma inscricao. Retorna o codigo HTTP do servico (0 = sem resposta).
async function enviarUm(insc, mensagem, chaves, sub, { ttl = 3600, urgencia = 'high' } = {}) {
  const aud = new URL(insc.endpoint).origin;
  try {
    const r = await fetch(insc.endpoint, {
      method: 'POST',
      headers: { Authorization: `vapid t=${jwtVapid(aud, sub, chaves.privada)}, k=${chaves.publica}`,
        'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgencia },
      body: cifrar(JSON.stringify(mensagem), insc.p256dh, insc.auth),
      signal: AbortSignal.timeout(15000),
    });
    await r.arrayBuffer().catch(() => {});
    return r.status;
  } catch { return 0; }
}

// ---------- servico ----------

// opcoes: { arquivoChaves, banco, sub, usuarioExiste(nome), enderecoValido, log }
function criarPush(o) {
  const chaves = carregarChaves(o.arquivoChaves);
  const banco = o.banco;
  const valido = o.enderecoValido || enderecoValido;
  const log = o.log || (() => {});
  const testes = new Map();

  // Envia para todos os aparelhos que querem este tipo de aviso. Apaga inscricoes vencidas
  // (404/410) e as de usuarios removidos.
  async function enviarTodos(tipo, mensagem, opc) {
    const lista = banco.inscricoesPush().filter(i => {
      if (o.usuarioExiste && !o.usuarioExiste(i.usuario)) { banco.apagarInscricaoPush(i.endpoint); return false; }
      return lerPrefs(i)[tipo] !== false;
    });
    const res = await Promise.all(lista.map(async i => [i, await enviarUm(i, mensagem, chaves, o.sub, opc)]));
    let ok = 0;
    for (const [i, st] of res) {
      if (st >= 200 && st < 300) { ok++; banco.marcarEnvioPush(i.endpoint, Math.floor(Date.now() / 1000), 0); } else if (st === 404 || st === 410) banco.apagarInscricaoPush(i.endpoint);
      else banco.marcarEnvioPush(i.endpoint, null, 1);
    }
    if (lista.length) log(`push: "${mensagem.titulo}" enviado a ${ok} de ${lista.length} aparelho(s)`);
    return { aparelhos: lista.length, entregues: ok };
  }

  // Rotas POST /api/push/* (sessao ja conferida pelo servidor, exceto cancelar).
  async function rota(acao, corpo, sessao) {
    const insc = corpo && corpo.inscricao, endpoint = String((insc && insc.endpoint) || (corpo && corpo.endpoint) || '');
    if (acao === 'cancelar') { banco.apagarInscricaoPush(endpoint); return { codigo: 200, corpo: { ok: true } }; }
    if (!sessao) return { codigo: 401, corpo: { erro: 'Entre na área privada para ativar as notificações.' } };
    if (acao === 'inscrever') {
      const k = (insc && insc.keys) || {};
      if (!valido(endpoint)) return { codigo: 400, corpo: { erro: 'Serviço de notificação não reconhecido.' } };
      const ua = deB64u(k.p256dh), au = deB64u(k.auth);
      if (ua.length !== 65 || ua[0] !== 4 || au.length !== 16) return { codigo: 400, corpo: { erro: 'Chaves da inscrição inválidas.' } };
      const existe = banco.inscricaoPush(endpoint);
      if (!existe && banco.inscricoesPush().length >= MAX_INSCRICOES) return { codigo: 429, corpo: { erro: `Limite de ${MAX_INSCRICOES} aparelhos.` } };
      const prefs = { ...PREFS_PADRAO, ...(existe ? lerPrefs(existe) : {}) };
      for (const c of Object.keys(PREFS_PADRAO)) if (corpo.prefs && typeof corpo.prefs[c] === 'boolean') prefs[c] = corpo.prefs[c];
      banco.salvarInscricaoPush({ endpoint, p256dh: k.p256dh, auth: k.auth, usuario: sessao.usuario,
        agora: Math.floor(Date.now() / 1000), prefs: JSON.stringify(prefs), agente: String(corpo.agente || '').slice(0, 120) });
      return { codigo: 200, corpo: { inscrito: true, prefs } };
    }
    const atual = banco.inscricaoPush(endpoint);
    if (acao === 'estado') return { codigo: 200, corpo: atual ? { inscrito: true, prefs: lerPrefs(atual) } : { inscrito: false } };
    if (acao === 'teste') {
      if (!atual) return { codigo: 404, corpo: { erro: 'Este aparelho não está inscrito.' } };
      const agora = Date.now();
      if (agora - (testes.get(endpoint) || 0) < 10000) return { codigo: 429, corpo: { erro: 'Aguarde alguns segundos.' } };
      testes.set(endpoint, agora);
      const st = await enviarUm(atual, { titulo: 'Notificações ativas', texto: 'Este aparelho vai receber os avisos da estação.', tag: 'teste' }, chaves, o.sub, { ttl: 300 });
      if (st === 404 || st === 410) banco.apagarInscricaoPush(endpoint);
      return st >= 200 && st < 300 ? { codigo: 200, corpo: { ok: true } } : { codigo: 502, corpo: { erro: `O serviço de notificação recusou (${st || 'sem resposta'}).` } };
    }
    return { codigo: 404, corpo: { erro: 'Não encontrado.' } };
  }

  return { chave: chaves.publica, enviarTodos, rota, monitor: criarMonitor(enviarTodos, log, banco.inmetAvisado ? { visto: c => banco.inmetAvisado(c), marcar: (c, t) => banco.marcarInmet(c, t) } : undefined) };
}

function lerPrefs(i) {
  try { return { ...PREFS_PADRAO, ...JSON.parse(i.prefs || '{}') }; } catch { return { ...PREFS_PADRAO }; }
}

// ---------- monitor ----------

const ESPERA_SINAL_S = 3 * 3600;   // o mesmo sinal no maximo a cada 3 h
const ESPERA_CHUVA_S = 3600;       // "comecou a chover" no maximo a cada 1 h
const PARADA_S = 600;              // a pagina publica ja diz "sem contato" depois de 10 min

// Recebe o resumo publico (o mesmo da pagina) a cada verificacao. A primeira so registra o
// estado, para que reiniciar o servidor nao repita avisos.
// memoria: avisos do INMET ja notificados (no banco, para o reinicio nao repetir nem perder um).
const memoriaVazia = () => { const m = new Set(); return { visto: c => m.has(c), marcar: c => m.add(c) }; };
function criarMonitor(enviarTodos, log, memoria = memoriaVazia()) {
  let anterior = null;
  const enviados = new Map();
  const pode = (chave, espera, agora) => agora - (enviados.get(chave) || -Infinity) >= espera;
  return async function verificar(pub, agora = Math.floor(Date.now() / 1000)) {
    const e = pub && pub.estacao;
    const estado = {
      online: !!(e && e.online),
      chovendo: !!(e && e.online && e.chovendo),
      sinais: new Set(((pub && pub.sinais) || []).filter(s => s.fonte !== 'modelo').map(s => s.titulo)),
    };
    const ant = anterior;
    anterior = estado;
    if (!ant) return [];
    const msgs = [];
    for (const s of (pub.sinais || []).filter(x => x.fonte !== 'modelo')) {
      if (ant.sinais.has(s.titulo) || !pode('sinal:' + s.titulo, ESPERA_SINAL_S, agora)) continue;
      enviados.set('sinal:' + s.titulo, agora);
      msgs.push(['avisos', { titulo: s.titulo, texto: s.texto, tag: 'sinal-' + (s.icone || 'aviso'), nivel: s.nivel }]);
    }
    if (estado.chovendo && !ant.chovendo && pode('chuva', ESPERA_CHUVA_S, agora)) {
      enviados.set('chuva', agora);
      const i = e.intensidade_mm_h;
      msgs.push(['chuva', { titulo: 'Começou a chover', tag: 'chuva',
        texto: `A estação registrou chuva agora${Number.isFinite(i) && i > 0 ? ` (${String(Math.round(i * 10) / 10).replace('.', ',')} mm/h)` : ''}. Hoje: ${String(e.chuva_hoje_mm ?? 0).replace('.', ',')} mm.` }]);
    }
    if (ant.online && !estado.online) {
      const visto = e && e.ultimo_contato ? new Date(e.ultimo_contato) : null;
      msgs.push(['estacao', { titulo: 'Estação sem contato', tag: 'estacao',
        texto: `A estação não envia dados há mais de ${PARADA_S / 60} min${visto ? ` (último contato às ${hora(visto, pub.fuso_min)})` : ''}. Ela continua gravando no cartão se estiver ligada.` }]);
    } else if (!ant.online && estado.online) {
      msgs.push(['estacao', { titulo: 'Estação voltou', tag: 'estacao', texto: 'A estação voltou a enviar dados. Os minutos guardados no cartão chegam em seguida.' }]);
    }
    for (const [tipo, m] of msgs) await enviarTodos(tipo, { ...m, url: '/' }).catch(x => log('push: ' + x.message));
    // Avisos do INMET sobre o local. "Perigo" ou mais: na hora. "Perigo Potencial" (amarelo, quase
    // diario na epoca de chuva): so das 6 h as 22 h, uma vez por sequencia de dias seguidos e nunca
    // se o mesmo evento ja foi notificado hoje ou ontem (o INMET as vezes troca um aviso por outro).
    const diaL = t => new Date((t + (pub && pub.fuso_min != null ? pub.fuso_min : -180) * 60) * 1000).toISOString().slice(0, 10);
    const evento = (g, t) => `evento:${g.evento}:${diaL(t)}`;
    for (const g of (pub && pub.inmet && pub.inmet.avisos) || []) {
      const novas = g.chaves.filter(c => !memoria.visto(c));
      if (!novas.length || g.inicio > agora + 48 * 3600) continue;
      if (g.nivel <= 6) {
        if (novas.length < g.chaves.length || memoria.visto(evento(g, agora)) || memoria.visto(evento(g, agora - 86400))) { novas.forEach(c => memoria.marcar(c, agora)); continue; }
        const h = new Date((agora + (pub.fuso_min ?? -180) * 60) * 1000).getUTCHours();
        if (h < 6 || h >= 22) continue;
      }
      const m = { titulo: `Aviso do INMET: ${g.evento} (${g.severidade})`, texto: `${g.quando}. ${g.riscos}`.slice(0, 400), tag: 'inmet-' + novas[0], nivel: g.nivel >= 7 ? 'perigo' : 'aviso', url: '/' };
      const r = await enviarTodos('inmet', m).catch(x => { log('push: ' + x.message); return null; });
      if (!r || (r.aparelhos > 0 && !r.entregues)) continue;  // sem internet: tenta de novo no proximo minuto
      g.chaves.forEach(c => memoria.marcar(c, agora));
      memoria.marcar(evento(g, agora), agora);
      msgs.push(['inmet', m]);
    }
    return msgs.map(([tipo, m]) => ({ tipo, titulo: m.titulo }));
  };
}

function hora(d, fusoMin = -180) {
  const l = new Date(d.getTime() + fusoMin * 60000);
  return `${String(l.getUTCHours()).padStart(2, '0')}:${String(l.getUTCMinutes()).padStart(2, '0')}`;
}

module.exports = { criarPush, cifrar, jwtVapid, enderecoValido, carregarChaves, criarMonitor };
