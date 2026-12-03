// Area privada: login com senha (scrypt), sessoes em cookie HttpOnly e limite de tentativas.
// Sem dependencias externas. A senha nunca e gravada: so o hash, em backend/config.json
// ("admin_usuario"/"admin_senha" e a lista "usuarios"), criado por backend/definir-senha.js.
// Papeis: "admin" ve tudo; "leitura" ve o painel e o diagnostico, sem log, sessoes e coordenadas.
'use strict';
const crypto = require('node:crypto');

const COOKIE = 'sessao';
const SESSAO_CURTA_S = 12 * 3600;       // sem "manter conectado"
const SESSAO_LONGA_S = 30 * 86400;      // com "manter conectado"
const FALHAS_MAX = 5;                   // por IP, dentro da janela
const JANELA_S = 15 * 60;
const BLOQUEIO_S = 15 * 60;
const FALHAS_GLOBAL_MAX = 30;           // todas as origens juntas, dentro da janela

// ---------- senha ----------

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function scrypt(senha, sal, n, r, p) {
  return new Promise((ok, falha) => crypto.scrypt(senha, sal, 32, { N: n, r, p, maxmem: SCRYPT.maxmem }, (e, k) => (e ? falha(e) : ok(k))));
}

// Formato: scrypt$N$r$p$sal(base64)$hash(base64)
async function gerarHash(senha) {
  const sal = crypto.randomBytes(16);
  const k = await scrypt(String(senha).normalize('NFC'), sal, SCRYPT.N, SCRYPT.r, SCRYPT.p);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, sal.toString('base64'), k.toString('base64')].join('$');
}

async function conferirSenha(senha, armazenado) {
  const p = String(armazenado || '').split('$');
  if (p.length !== 6 || p[0] !== 'scrypt') return false;
  const [n, r, q] = p.slice(1, 4).map(Number);
  if (![n, r, q].every(Number.isInteger) || n > (1 << 20)) return false;
  const esperado = Buffer.from(p[5], 'base64');
  const k = await scrypt(String(senha).normalize('NFC'), Buffer.from(p[4], 'base64'), n, r, q);
  return k.length === esperado.length && crypto.timingSafeEqual(k, esperado);
}

// ---------- utilitarios de requisicao ----------

function lerCookies(req) {
  const out = {};
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) out[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return out;
}

// Pelo tunel Cloudflare a conexao chega de localhost; o visitante vem nos cabecalhos.
function ipCliente(req) {
  return String(req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || '')
    .trim().replace(/^::ffff:/, '').slice(0, 64);
}

function viaHttps(req) {
  return /"scheme":"https"/.test(String(req.headers['cf-visitor'] || '')) || req.headers['x-forwarded-proto'] === 'https';
}

// Bloqueia POST de outros sites (alem do SameSite=Strict do cookie).
function mesmaOrigem(req) {
  const origem = req.headers.origin;
  if (!origem) return true;
  try { return new URL(origem).host === req.headers.host; } catch { return false; }
}

const sha256 = t => crypto.createHash('sha256').update(t).digest('hex');
const agoraS = () => Math.floor(Date.now() / 1000);

// ---------- acesso ----------

// Todos os logins: o administrador principal (admin_usuario/admin_senha) e a lista "usuarios".
// Nome sem diferenca de maiusculas; papel desconhecido vira "leitura" (o mais restrito).
function listaUsuarios(cfg) {
  const lista = [];
  if (cfg.admin_usuario && cfg.admin_senha) lista.push({ usuario: cfg.admin_usuario, senha: cfg.admin_senha, papel: 'admin' });
  for (const u of cfg.usuarios || []) {
    if (!u || typeof u.usuario !== 'string' || typeof u.senha !== 'string' || !u.usuario || !u.senha) continue;
    if (lista.some(x => x.usuario.toLowerCase() === u.usuario.toLowerCase())) continue;
    lista.push({ usuario: u.usuario, senha: u.senha, papel: u.papel === 'admin' ? 'admin' : 'leitura' });
  }
  return lista;
}

function criarAcesso(cfg, banco) {
  const usuarios = listaUsuarios(cfg);
  const buscar = nome => usuarios.find(u => u.usuario.toLowerCase() === String(nome).toLowerCase()) || null;
  let hashFalso = null;  // para conferir no mesmo tempo quando o usuario nao existe
  const falhas = new Map();  // ip -> { n, desde, ate }
  let global = { n: 0, desde: 0 };

  function bloqueado(ip, agora) {
    const f = falhas.get(ip);
    if (f && f.ate > agora) return f.ate - agora;
    if (global.n >= FALHAS_GLOBAL_MAX && agora - global.desde < JANELA_S) return JANELA_S - (agora - global.desde);
    return 0;
  }
  function registrarFalha(ip, agora) {
    let f = falhas.get(ip);
    if (!f || agora - f.desde > JANELA_S) f = { n: 0, desde: agora, ate: 0 };
    f.n++;
    if (f.n >= FALHAS_MAX) f.ate = agora + BLOQUEIO_S;
    falhas.set(ip, f);
    if (agora - global.desde > JANELA_S) global = { n: 0, desde: agora };
    global.n++;
    if (falhas.size > 5000) falhas.clear();  // protege a memoria
  }

  function cookie(req, valor, maxAge) {
    const partes = [`${COOKIE}=${valor}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`];
    if (viaHttps(req)) partes.push('Secure');
    return partes.join('; ');
  }

  // Sessao valida da requisicao (ou null). Renova a validade das sessoes longas em uso.
  function sessao(req) {
    const token = lerCookies(req)[COOKIE];
    if (!token || token.length > 100) return null;
    const hash = sha256(token);
    const agora = agoraS();
    const s = banco.sessao(hash, agora);
    if (!s) return null;
    // Usuario removido do config.json: a sessao deixa de valer (o papel vem sempre do config atual).
    const u = buscar(s.usuario);
    if (!u) { banco.apagarSessao(hash); return null; }
    if (agora - s.visto > 60) banco.tocarSessao(hash, agora, s.expira - s.criada > SESSAO_CURTA_S ? agora + SESSAO_LONGA_S : s.expira);
    return { usuario: u.usuario, papel: u.papel, hash, criada: s.criada, expira: s.expira };
  }

  // Area privada: sessao do navegador ou, para outros sistemas, a chave token_leitura
  // (usada pelo painel do Windows, com acesso de administrador). Devolve o papel ou null.
  function autorizado(req) {
    const s = sessao(req);
    if (s) return s.papel;
    const chave = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!cfg.token_leitura || !chave) return null;
    const a = Buffer.from(chave), b = Buffer.from(cfg.token_leitura);
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? 'admin' : null;
  }

  async function entrar(req, corpo) {
    if (!mesmaOrigem(req)) return { codigo: 403, corpo: { erro: 'Origem não permitida.' } };
    if (!usuarios.length) {
      return { codigo: 503, corpo: { erro: 'Acesso ainda não configurado. No PC servidor, rode: node backend\\definir-senha.js' } };
    }
    const ip = ipCliente(req), agora = agoraS();
    const espera = bloqueado(ip, agora);
    if (espera) return { codigo: 429, corpo: { erro: `Muitas tentativas. Tente de novo em ${Math.ceil(espera / 60)} min.` }, extras: { 'Retry-After': String(espera) } };
    const usuario = typeof corpo.usuario === 'string' ? corpo.usuario.trim().slice(0, 64) : '';
    const senha = typeof corpo.senha === 'string' ? corpo.senha.slice(0, 256) : '';
    // Confere uma senha mesmo com usuario inexistente: o tempo de resposta nao revela qual dos dois falhou.
    const u = buscar(usuario);
    if (!u && !hashFalso) hashFalso = await gerarHash(crypto.randomBytes(16).toString('hex'));
    const senhaOk = await conferirSenha(senha, u ? u.senha : hashFalso);
    if (!(u && senhaOk)) {
      registrarFalha(ip, agora);
      console.log(`${new Date().toISOString()} login recusado (${ip})`);
      await new Promise(r => setTimeout(r, 400 + Math.random() * 400));
      return { codigo: 401, corpo: { erro: 'Usuário ou senha incorretos.' } };
    }
    falhas.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    const duracao = corpo.lembrar ? SESSAO_LONGA_S : SESSAO_CURTA_S;
    banco.criarSessao({ hash: sha256(token), usuario: u.usuario, criada: agora, expira: agora + duracao, ip,
      agente: String(req.headers['user-agent'] || '').slice(0, 200) });
    console.log(`${new Date().toISOString()} login de ${u.usuario} [${u.papel}] (${ip})`);
    // Sem Max-Age o cookie some ao fechar o navegador; com "manter conectado" dura 30 dias.
    const ck = corpo.lembrar ? cookie(req, token, duracao) : cookie(req, token, duracao).replace(/; Max-Age=\d+/, '');
    return { codigo: 200, corpo: { usuario: u.usuario, papel: u.papel }, extras: { 'Set-Cookie': ck } };
  }

  function sair(req) {
    if (!mesmaOrigem(req)) return { codigo: 403, corpo: { erro: 'Origem não permitida.' } };
    const s = sessao(req);
    if (s) banco.apagarSessao(s.hash);
    return { codigo: 200, corpo: { ok: true }, extras: { 'Set-Cookie': cookie(req, '', 0) } };
  }

  function listarSessoes(req) {
    const atual = sessao(req);
    // So as sessoes de usuarios que ainda existem (as de removidos nao valem mais).
    return banco.sessoes(agoraS()).filter(s => buscar(s.usuario)).map(s => ({
      atual: !!atual && s.hash === atual.hash, usuario: s.usuario, papel: buscar(s.usuario).papel,
      criada: s.criada, visto: s.visto, expira: s.expira, ip: s.ip, agente: s.agente,
    }));
  }

  function encerrarOutras(req) {
    if (!mesmaOrigem(req)) return { codigo: 403, corpo: { erro: 'Origem não permitida.' } };
    const s = sessao(req);
    if (!s) return { codigo: 401, corpo: { erro: 'Entre para continuar.' } };
    if (s.papel !== 'admin') return { codigo: 403, corpo: { erro: 'Disponível só para o administrador.' } };
    return { codigo: 200, corpo: { encerradas: banco.apagarOutrasSessoes(s.hash) } };
  }

  const configurado = () => usuarios.length > 0;
  return { sessao, autorizado, entrar, sair, listarSessoes, encerrarOutras, configurado, ipCliente, viaHttps, mesmaOrigem };
}

module.exports = { criarAcesso, listaUsuarios, gerarHash, conferirSenha, lerCookies };
