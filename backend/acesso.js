// Area privada: login com senha (scrypt), sessoes em cookie HttpOnly e limite de tentativas.
// Sem dependencias externas. A senha nunca e gravada: so o hash, em backend/config.json
// ("admin_usuario" e "admin_senha"), criado por backend/definir-senha.js.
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

function criarAcesso(cfg, banco) {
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
    if (agora - s.visto > 60) banco.tocarSessao(hash, agora, s.expira - s.criada > SESSAO_CURTA_S ? agora + SESSAO_LONGA_S : s.expira);
    return { usuario: s.usuario, hash, criada: s.criada, expira: s.expira };
  }

  // Area privada: sessao do navegador ou, para outros sistemas, a chave token_leitura.
  function autorizado(req) {
    if (sessao(req)) return true;
    const chave = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!cfg.token_leitura || !chave) return false;
    const a = Buffer.from(chave), b = Buffer.from(cfg.token_leitura);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async function entrar(req, corpo) {
    if (!mesmaOrigem(req)) return { codigo: 403, corpo: { erro: 'Origem não permitida.' } };
    if (!cfg.admin_usuario || !cfg.admin_senha) {
      return { codigo: 503, corpo: { erro: 'Acesso ainda não configurado. No PC servidor, rode: node backend\\definir-senha.js' } };
    }
    const ip = ipCliente(req), agora = agoraS();
    const espera = bloqueado(ip, agora);
    if (espera) return { codigo: 429, corpo: { erro: `Muitas tentativas. Tente de novo em ${Math.ceil(espera / 60)} min.` }, extras: { 'Retry-After': String(espera) } };
    const usuario = typeof corpo.usuario === 'string' ? corpo.usuario.trim().slice(0, 64) : '';
    const senha = typeof corpo.senha === 'string' ? corpo.senha.slice(0, 256) : '';
    // Confere a senha mesmo com usuario errado: o tempo de resposta nao revela qual dos dois falhou.
    const senhaOk = await conferirSenha(senha, cfg.admin_senha);
    const usuarioOk = usuario.length === cfg.admin_usuario.length &&
      crypto.timingSafeEqual(Buffer.from(usuario.toLowerCase()), Buffer.from(cfg.admin_usuario.toLowerCase()));
    if (!(senhaOk && usuarioOk)) {
      registrarFalha(ip, agora);
      console.log(`${new Date().toISOString()} login recusado (${ip})`);
      await new Promise(r => setTimeout(r, 400 + Math.random() * 400));
      return { codigo: 401, corpo: { erro: 'Usuário ou senha incorretos.' } };
    }
    falhas.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    const duracao = corpo.lembrar ? SESSAO_LONGA_S : SESSAO_CURTA_S;
    banco.criarSessao({ hash: sha256(token), usuario: cfg.admin_usuario, criada: agora, expira: agora + duracao, ip,
      agente: String(req.headers['user-agent'] || '').slice(0, 200) });
    console.log(`${new Date().toISOString()} login de ${cfg.admin_usuario} (${ip})`);
    // Sem Max-Age o cookie some ao fechar o navegador; com "manter conectado" dura 30 dias.
    const ck = corpo.lembrar ? cookie(req, token, duracao) : cookie(req, token, duracao).replace(/; Max-Age=\d+/, '');
    return { codigo: 200, corpo: { usuario: cfg.admin_usuario }, extras: { 'Set-Cookie': ck } };
  }

  function sair(req) {
    if (!mesmaOrigem(req)) return { codigo: 403, corpo: { erro: 'Origem não permitida.' } };
    const s = sessao(req);
    if (s) banco.apagarSessao(s.hash);
    return { codigo: 200, corpo: { ok: true }, extras: { 'Set-Cookie': cookie(req, '', 0) } };
  }

  function listarSessoes(req) {
    const atual = sessao(req);
    return banco.sessoes(agoraS()).map(s => ({
      atual: !!atual && s.hash === atual.hash, criada: s.criada, visto: s.visto, expira: s.expira, ip: s.ip, agente: s.agente,
    }));
  }

  function encerrarOutras(req) {
    if (!mesmaOrigem(req)) return { codigo: 403, corpo: { erro: 'Origem não permitida.' } };
    const s = sessao(req);
    if (!s) return { codigo: 401, corpo: { erro: 'Entre para continuar.' } };
    return { codigo: 200, corpo: { encerradas: banco.apagarOutrasSessoes(s.hash) } };
  }

  return { sessao, autorizado, entrar, sair, listarSessoes, encerrarOutras, ipCliente, viaHttps };
}

module.exports = { criarAcesso, gerarHash, conferirSenha, lerCookies };
