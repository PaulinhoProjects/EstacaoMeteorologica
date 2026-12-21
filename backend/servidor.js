// Servidor da estacao meteorologica: recebe os lotes enviados pela estacao (ESP32),
// guarda em SQLite sem repetidos, serve a pagina completa (frontend/) e uma API de
// leitura em JSON/CSV para outros sistemas. Sem dependencias: so Node 22.5+.
//
//   node backend/servidor.js
//
// Configuracao em backend/config.json (modelo: config.exemplo.json) ou por variaveis
// de ambiente (PORTA, TOKEN_ESTACAO, TOKEN_LEITURA, BANCO, FUSO_MIN).
// Contrato do envio: docs/api-envio.md. API de leitura: docs/servidor.md.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { abrir, CAMPOS } = require('./banco');
const { criarAcesso, listaUsuarios } = require('./acesso');
const calc = require('./calculos');
const previsao = require('./previsao');
const { criarPush } = require('./push');
const weathercloud = require('./weathercloud');
const wunderground = require('./wunderground');
const inmet = require('./inmet');
const conjunto = require('./conjunto');
const resumos = require('./resumo');

const RAIZ = path.join(__dirname, '..');
const PAGINAS = path.join(RAIZ, 'frontend');
const MAX_CORPO = 2 * 1024 * 1024;
const MAX_LOTE = 500;
const MAX_DIAS = 400;
const MAX_PONTOS = 5000;
const COLETA_CHUVA_S = 30;

const numero = v => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

function lerConfig() {
  let arq = {};
  const p = process.env.CONFIG || path.join(__dirname, 'config.json');
  if (fs.existsSync(p)) arq = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));
  const c = {
    porta: Number(process.env.PORTA || arq.porta || 8787),
    token_estacao: process.env.TOKEN_ESTACAO || arq.token_estacao || '',
    token_leitura: process.env.TOKEN_LEITURA ?? arq.token_leitura ?? '',
    banco: process.env.BANCO || arq.banco || 'dados/estacao.db',
    fuso_min: Number(process.env.FUSO_MIN ?? arq.fuso_min ?? -180),
    nome: arq.nome || 'Estação Meteorológica',
    local: arq.local || '',
    // Coordenadas do local (graus decimais) para a previsao do Open-Meteo. Vazias: sem previsao.
    latitude: numero(process.env.LATITUDE ?? arq.latitude),
    longitude: numero(process.env.LONGITUDE ?? arq.longitude),
    previsao_modelo: arq.previsao_modelo || '',
    inmet: arq.inmet !== false,          // avisos oficiais que cobrem o local
    conjunto: arq.conjunto !== false,    // chuva combinada de varios modelos
    resumos: arq.resumos,                // horarios dos 3 resumos do dia; false desliga
    // Area privada (backend/definir-senha.js) e pagina da propria estacao na rede local,
    // consultada pelo servidor para o diagnostico (a estacao nao fica exposta na internet).
    admin_usuario: arq.admin_usuario || '',
    admin_senha: arq.admin_senha || '',
    // Outros logins: [{ usuario, senha (hash), papel: "leitura" | "admin" }].
    usuarios: Array.isArray(arq.usuarios) ? arq.usuarios : [],
    // Notificacoes: endereco publico do site (vai no 'sub' das chaves VAPID). false em push desliga.
    push: arq.push !== false,
    // { id, chave } do dispositivo no weathercloud.net (backend/configurar-weathercloud.js). Ausente: nao envia.
    weathercloud: arq.weathercloud || null,
    wunderground: arq.wunderground || null,  // { id, chave } da PWS (backend/configurar-wunderground.js)
    push_contato: arq.push_contato || 'https://tempo.streamingpc.site',
    estacao_url: String(process.env.ESTACAO_URL || arq.estacao_url || 'http://estacao.local').replace(/\/+$/, ''),
  };
  if (!path.isAbsolute(c.banco)) c.banco = path.join(__dirname, c.banco);
  if (c.token_estacao.length < 12) {
    console.error('Defina token_estacao (12 caracteres ou mais) em backend/config.json ou TOKEN_ESTACAO.');
    process.exit(1);
  }
  return c;
}

// ---------- utilitarios HTTP ----------

function enviar(res, codigo, corpo, tipo = 'application/json; charset=utf-8', extras = {}) {
  const dados = typeof corpo === 'string' || Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo);
  res.writeHead(codigo, { 'Content-Type': tipo, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extras });
  res.end(dados);
}
const erro = (res, codigo, msg) => enviar(res, codigo, { erro: msg });

function lerCorpo(req) {
  return new Promise((ok, falha) => {
    const partes = [];
    let n = 0;
    req.on('data', p => {
      n += p.length;
      if (n > MAX_CORPO) { falha(Object.assign(new Error('Corpo grande demais.'), { codigo: 413 })); req.destroy(); return; }
      partes.push(p);
    });
    req.on('end', () => ok(Buffer.concat(partes).toString('utf8')));
    req.on('error', falha);
  });
}

// Comparacao em tempo constante.
function igual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && require('node:crypto').timingSafeEqual(x, y);
}
const portador = req => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
const viaHttpsReq = req => /"scheme":"https"/.test(String(req.headers['cf-visitor'] || '')) || req.headers['x-forwarded-proto'] === 'https';

// ---------- recebimento ----------

const ID_VALIDO = /^[a-z0-9][a-z0-9-]{0,31}$/;
const UTC_VALIDO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

// Valida uma leitura do lote. Retorna o objeto pronto para o banco ou null.
function validarLeitura(l) {
  if (!l || typeof l !== 'object' || typeof l.utc !== 'string' || !UTC_VALIDO.test(l.utc)) return null;
  const utc = Date.parse(l.utc) / 1000;
  if (!Number.isFinite(utc) || utc < 1767225600 || utc > Date.now() / 1000 + 3600) return null;
  const out = { utc };
  for (const c of CAMPOS) {
    const v = l[c];
    if (v === null || v === undefined) out[c] = null;
    else if (typeof v === 'number' && Number.isFinite(v)) out[c] = v;
    else return null;
  }
  return out;
}

async function receber(req, res, cfg, banco) {
  if (!igual(portador(req), cfg.token_estacao)) return erro(res, 401, 'Token inválido.');
  let corpo;
  try { corpo = JSON.parse(await lerCorpo(req)); } catch (e) { return erro(res, e.codigo || 400, e.codigo ? e.message : 'JSON inválido.'); }
  const id = corpo && corpo.estacao;
  if (typeof id !== 'string' || !ID_VALIDO.test(id)) return erro(res, 400, 'Campo "estacao" inválido.');
  if (!Array.isArray(corpo.leituras) || corpo.leituras.length > MAX_LOTE) return erro(res, 400, 'Campo "leituras" inválido.');
  const validas = corpo.leituras.map(validarLeitura).filter(Boolean);
  const meta = {
    firmware: typeof corpo.firmware === 'string' ? corpo.firmware.slice(0, 20) : null,
    altitude_m: Number.isFinite(corpo.altitude_m) ? corpo.altitude_m : null,
    pressao_ajuste_hpa: Number.isFinite(corpo.pressao_ajuste_hpa) ? corpo.pressao_ajuste_hpa : null,
  };
  const novas = banco.gravarLote(id, meta, validas, req.socket.remoteAddress);
  const invalidas = corpo.leituras.length - validas.length;
  console.log(`${new Date().toISOString()} ${id}: ${corpo.leituras.length} leituras, ${novas} novas${invalidas ? `, ${invalidas} inválidas` : ''}`);
  // 2xx confirma o lote: a estacao avanca o cursor. Leituras invalidas nao voltam a ser
  // aceitas se reenviadas, entao sao so contadas (e registradas no log).
  enviar(res, 200, { recebidas: corpo.leituras.length, novas, invalidas });
}

// ---------- API de leitura ----------

// Instante a partir de ISO 8601 ou segundos Unix.
function instante(v, padrao) {
  if (v == null || v === '') return padrao;
  if (/^\d+$/.test(v)) return Number(v);
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.floor(t / 1000) : NaN;
}

function intervalo(q, padraoHoras) {
  const agora = Math.floor(Date.now() / 1000);
  const ate = instante(q.get('ate'), agora);
  const de = instante(q.get('de'), ate - padraoHoras * 3600);
  if (!Number.isFinite(de) || !Number.isFinite(ate) || de >= ate) return { erro: 'Intervalo inválido (de < ate; ISO 8601 ou segundos Unix).' };
  if (ate - de > MAX_DIAS * 86400) return { erro: `Intervalo máximo: ${MAX_DIAS} dias.` };
  return { de, ate };
}

const iso = t => new Date(t * 1000).toISOString().replace('.000Z', 'Z');

function paraCsv(linhas) {
  const cab = ['utc', ...CAMPOS].join(',');
  return cab + '\n' + linhas.map(l => [iso(l.utc), ...CAMPOS.map(c => (l[c] == null ? '' : l[c]))].join(',')).join('\n') + '\n';
}

// Rotas abertas: saude, config, publico (dados resumidos) e sessao. O resto exige login
// (cookie de sessao) ou, para outros sistemas, Authorization: Bearer <token_leitura>.
async function api(req, res, u, cfg, banco, prev, acesso, info) {
  const partes = u.pathname.split('/').filter(Boolean); // api, estacoes, id, recurso
  if (partes[1] === 'saude') return enviar(res, 200, { ok: true, agora: iso(Math.floor(Date.now() / 1000)) });
  if (partes[1] === 'config') return enviar(res, 200, { nome: cfg.nome, local: cfg.local, fuso_min: cfg.fuso_min, previsao: prev.ativa });
  if (partes[1] === 'publico' && partes[2] === 'dia') return enviar(res, 200, await horasDoDia(prev, info, Number(u.searchParams.get('t'))));
  if (partes[1] === 'publico') return enviar(res, 200, await publico(cfg, banco, prev, info));
  if (partes[1] === 'sessao') {
    const s = acesso.sessao(req);
    return enviar(res, 200, s ? { logado: true, usuario: s.usuario, papel: s.papel, expira: iso(s.expira) } : { logado: false, configurado: acesso.configurado() });
  }
  const papel = acesso.autorizado(req);
  if (!papel) return erro(res, 401, 'Entre na área privada para ver estes dados.');
  if (partes[1] === 'admin') return admin(req, res, partes[2], cfg, banco, prev, acesso, info, papel);
  if (partes[1] === 'previsao') {
    if (!prev.ativa) return erro(res, 404, 'Previsão não configurada: informe latitude e longitude em backend/config.json.');
    try { return enviar(res, 200, await prev.obter()); } catch (e) { return erro(res, 502, 'Previsão indisponível no momento.'); }
  }
  if (partes[1] !== 'estacoes') return erro(res, 404, 'Não encontrado.');
  if (partes.length === 2) {
    return enviar(res, 200, banco.estacoes().map(e => ({
      id: e.id, firmware: e.firmware, altitude_m: e.altitude_m, pressao_ajuste_hpa: e.pressao_ajuste_hpa,
      ultimo_contato: e.ultimo_contato && iso(e.ultimo_contato), ultima_leitura: e.ultima_leitura && iso(e.ultima_leitura),
      total_leituras: e.total_leituras,
    })));
  }
  const id = partes[2];
  const meta = ID_VALIDO.test(id) ? banco.estacao(id) : null;
  if (!meta) return erro(res, 404, 'Estação não encontrada.');
  const recurso = partes[3];
  const agora = Math.floor(Date.now() / 1000);

  if (recurso === 'atual') {
    const linhas = banco.leituras(id, Math.min(calc.inicioDia(agora, cfg.fuso_min), agora - 86400), agora + 3600);
    const a = calc.atual(linhas, agora, cfg.fuso_min, meta);
    if (!a) return erro(res, 404, 'Sem leituras nas últimas 24 h.');
    a.utc = iso(a.utc);
    return enviar(res, 200, { estacao: id, altitude_m: meta.altitude_m, pressao_ajuste_hpa: meta.pressao_ajuste_hpa,
      firmware: meta.firmware, ultimo_contato: iso(meta.ultimo_contato), ...a });
  }
  if (recurso === 'comparacao') {
    const dias = Math.min(60, Math.max(1, Number(u.searchParams.get('dias') || 7) || 7));
    const ate = Math.floor(agora / 3600) * 3600, de = ate - dias * 86400;
    const c = calc.comparar(banco.leituras(id, de - 3600, ate + 1800), banco.previsoes(de, ate), cfg.fuso_min, de, ate);
    return enviar(res, 200, { estacao: id, previsao: prev.ativa, dias, de: iso(de), ate: iso(ate), fuso_min: cfg.fuso_min,
      estatisticas: c.estatisticas, diario: c.diario.map(d => ({ ...d, inicio: iso(d.inicio) })), horas: c.horas.map(h => ({ ...h, t: iso(h.t) })) });
  }
  if (recurso === 'resumo') return enviar(res, 200, resumo(id, banco, cfg, meta, agora));
  if (recurso === 'leituras') {
    const r = intervalo(u.searchParams, 24);
    if (r.erro) return erro(res, 400, r.erro);
    if (r.ate - r.de > 31 * 86400) return erro(res, 400, 'Leituras minuto a minuto: até 31 dias por consulta.');
    const linhas = banco.leituras(id, r.de, r.ate);
    if (u.searchParams.get('formato') === 'csv') {
      const nome = `${id}_${iso(r.de).slice(0, 10)}_${iso(r.ate).slice(0, 10)}.csv`;
      return enviar(res, 200, paraCsv(linhas), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${nome}"` });
    }
    return enviar(res, 200, { estacao: id, de: iso(r.de), ate: iso(r.ate), leituras: linhas.map(l => ({ ...l, utc: iso(l.utc) })) });
  }
  if (recurso === 'serie') {
    const r = intervalo(u.searchParams, 24);
    if (r.erro) return erro(res, 400, r.erro);
    let passo = Number(u.searchParams.get('passo') || 0);
    if (!passo) passo = [300, 900, 3600, 10800, 86400].find(p => (r.ate - r.de) / p <= 600) || 86400;
    if (!Number.isInteger(passo) || passo < 60 || passo > 30 * 86400) return erro(res, 400, 'Passo: de 60 s a 30 dias.');
    if ((r.ate - r.de) / passo > MAX_PONTOS) return erro(res, 400, `Passo pequeno demais: no máximo ${MAX_PONTOS} pontos.`);
    // Alinha o inicio ao passo no fuso local, para o primeiro grupo nao sair cortado.
    const f = cfg.fuso_min * 60, de = Math.floor((r.de + f) / passo) * passo - f;
    const grupos = calc.agregar(banco.leituras(id, de, r.ate), passo, cfg.fuso_min, meta);
    return enviar(res, 200, { estacao: id, de: iso(de), ate: iso(r.ate), passo_s: passo, fuso_min: cfg.fuso_min,
      grupos: grupos.map(g => ({ ...g, inicio: iso(g.inicio), fim: iso(g.fim) })) });
  }
  return erro(res, 404, 'Não encontrado.');
}

// Dados abertos ao publico: condicoes de agora e previsao curta. Nada de diagnostico.
// Previsao hora a hora de um dia (t = inicio do dia local, como em previsao.dias). Publica:
// so dados de modelo. A chuva de cada hora usa a mediana dos modelos quando houver.
async function horasDoDia(prev, info, t) {
  if (!prev.ativa || !Number.isInteger(t)) return { horas: [] };
  let p;
  try { p = await prev.obter(); } catch { return { horas: [] }; }
  if (!p) return { horas: [] };
  const comb = new Map((info.conjunto ? info.conjunto.horas() : []).map(h => [h.t, h.chuva_mm]));
  return { horas: p.horas.filter(h => h.t >= t && h.t < t + 86400).map(h => {
    const m = comb.get(h.t);   // como no Open-Meteo: chuva da hora que termina em h.t
    return { t: h.t, temp_c: h.temp_c, umid_pct: h.umid_pct, prob_chuva_pct: h.prob_chuva_pct, codigo: h.codigo, dia: h.dia,
      chuva_mm: h.chuva_mm, chuva_comb_mm: m == null ? null : Math.round(m * 10) / 10,
      vento_kmh: h.vento_kmh, rajada_kmh: h.rajada_kmh, direcao_graus: h.direcao_graus };
  }) };
}

async function publico(cfg, banco, prev, info = {}) {
  const agora = Math.floor(Date.now() / 1000);
  const out = { nome: cfg.nome, local: cfg.local, fuso_min: cfg.fuso_min, agora: iso(agora), estacao: null, previsao: null };
  const e = banco.estacoes().filter(x => x.ultimo_contato).sort((a, b) => b.ultimo_contato - a.ultimo_contato)[0];
  if (e) {
    const a = calc.atual(banco.leituras(e.id, Math.min(calc.inicioDia(agora, cfg.fuso_min), agora - 86400), agora + 3600), agora, cfg.fuso_min, e);
    if (a) {
      const m = a.medidos, c = a.calculados;
      out.estacao = {
        online: agora - e.ultimo_contato < 600, ultimo_contato: iso(e.ultimo_contato), utc: iso(a.utc), altitude_m: e.altitude_m,
        temp_c: m.temp_c, umid_pct: m.umid_pct, vento_kmh: m.vento_kmh, direcao: m.direcao, direcao_graus: m.direcao_graus,
        vento_max_1h_kmh: c.vento_max_1h_kmh, chuva_hoje_mm: c.chuva_hoje_mm, chuva_1h_mm: c.chuva_1h_mm, chovendo: c.chovendo,
        intensidade_mm_h: c.intensidade_mm_h, temp_min_hoje_c: c.temp_min_hoje_c, temp_max_hoje_c: c.temp_max_hoje_c,
        sensacao_c: c.sensacao_c, ponto_orvalho_c: c.ponto_orvalho_c, pressao_mar_hpa: c.pressao_mar_hpa,
      };
    }
  }
  const avisos = info.inmet ? info.inmet.avisos(agora) : null;
  out.inmet = avisos && { fonte: 'INMET', conferido: iso(info.inmet.estado.conferido), avisos };
  if (prev.ativa) {
    try {
      const p = await prev.obter();
      const comb = new Map((info.conjunto ? info.conjunto.dias(agora) : []).map(({ t, ...d }) => [t, d]));
      const hora = Math.floor(agora / 3600) * 3600;
      out.previsao = {
        fonte: p.fonte, obtida: p.obtida, desatualizada: !!p.desatualizada, atual: p.atual,
        horas: p.horas.filter(h => h.t >= hora).slice(0, 25).map(h => ({ t: h.t, temp_c: h.temp_c, prob_chuva_pct: h.prob_chuva_pct,
          chuva_mm: h.chuva_mm, codigo: h.codigo, dia: h.dia, vento_kmh: h.vento_kmh, rajada_kmh: h.rajada_kmh })),
        dias: p.dias.filter(d => !d.passado).slice(0, 10).map(d => ({ t: d.t, codigo: d.codigo, tmin_c: d.tmin_c, tmax_c: d.tmax_c, direcao_graus: d.direcao_graus,
          chuva_mm: d.chuva_mm, prob_chuva_pct: d.prob_chuva_pct, vento_max_kmh: d.vento_max_kmh, rajada_max_kmh: d.rajada_max_kmh,
          nascer: d.nascer, por: d.por, uv_max: d.uv_max, geada: d.geada, combinada: comb.get(d.t) || null })),
      };
    } catch { /* sem previsao: a pagina mostra so a estacao */ }
  }
  // Sinais de mudanca do tempo pelas medidas da estacao (e o modelo como apoio).
  out.sinais = [];
  if (e && out.estacao) {
    try {
      const linhas = banco.leituras(e.id, agora - 4 * 3600, agora + 3600);
      const porHora = banco.pressaoPorHora(e.id, agora - 8 * 86400, agora + 3600);
      out.sinais = calc.sinais(linhas, porHora, agora, { ...e, fuso_min: cfg.fuso_min }, out.previsao && out.previsao.horas);
    } catch (x) { console.error(new Date().toISOString(), 'sinais:', x.message); }
  }
  return out;
}

// Ultimas linhas do registro do servidor (arquivo do --log).
function caudaLog(arq, linhas = 200) {
  if (!arq || !fs.existsSync(arq)) return [];
  const tam = fs.statSync(arq).size, ler = Math.min(tam, 96 * 1024);
  const fd = fs.openSync(arq, 'r');
  try {
    const b = Buffer.alloc(ler);
    fs.readSync(fd, b, 0, ler, tam - ler);
    return b.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-linhas);
  } finally { fs.closeSync(fd); }
}

// IP da estacao guardado por nome (ex.: estacao.local). No Windows, cada busca do nome
// .local (mDNS) leva cerca de 3 s quando sai do cache do sistema; com o IP guardado a
// leitura leva dezenas de ms. Se a estacao parar de responder nesse IP (mudou no
// roteador), o nome e procurado de novo na mesma leitura.
const IP_ESTACAO = new Map();  // nome -> ip
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const procurarNome = async nome => (await require('node:dns').promises.lookup(nome, { family: 4 })).address;

// Pagina /dados da estacao, lida pelo servidor na rede local (com limite de tempo).
async function lerEstacao(url, procurar = procurarNome) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 5000);
  const u = new URL(url);
  const nome = u.hostname;
  const porNome = !IPV4.test(nome) && nome !== 'localhost';
  const ler = async ip => {
    const alvo = new URL('/dados', u);
    if (ip) alvo.hostname = ip;
    const r = await fetch(alvo, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  };
  try {
    let d;
    if (!porNome) d = await ler(null);
    else {
      const guardado = IP_ESTACAO.get(nome);
      try {
        const ip = guardado || await procurar(nome);
        IP_ESTACAO.set(nome, ip);
        d = await ler(ip);
      } catch (e) {
        IP_ESTACAO.delete(nome);
        if (!guardado || ctl.signal.aborted) throw e;
        IP_ESTACAO.set(nome, await procurar(nome));
        d = await ler(IP_ESTACAO.get(nome));
      }
    }
    for (const k of Object.keys(d)) if (/senha|token|pass/i.test(k) && typeof d[k] !== 'boolean') delete d[k];
    return d;
  } finally { clearTimeout(t); }
}

// Le a pagina da estacao e guarda os eventos do pluviometro (a estacao so guarda os 8
// ultimos e zera ao reiniciar). Retorna quantos eventos eram novos.
async function coletarPluviometro(cfg, banco, estado) {
  try {
    const d = await lerEstacao(cfg.estacao_url);
    estado.ultimaLeitura = Math.floor(Date.now() / 1000);
    estado.erro = null;
    estado.rejeitadosDesdeQueLigou = Number.isFinite(d.chuva_rejeitados) ? d.chuva_rejeitados : null;
    estado.firmwareComEventos = Array.isArray(d.chuva_eventos);
    if (!estado.firmwareComEventos || !ID_VALIDO.test(String(d.id || '')) || !(d.epoch > 0) || !(d.uptime_s >= 0)) return 0;
    const eventos = d.chuva_eventos
      .filter(e => Array.isArray(e) && e.length >= 3 && [1, 2, 3, 4].includes(e[1]) && e[0] >= 0 && e[0] <= d.uptime_s)
      .map(e => ({ utc: d.epoch - (d.uptime_s - e[0]), tipo: e[1], dur_us: Math.max(0, Math.round(e[2])), ligada_s: e[0] }));
    const novos = banco.gravarEventosChuva(d.id, eventos);
    estado.novos = (estado.novos || 0) + novos;
    return novos;
  } catch (e) {
    estado.erro = e.name === 'AbortError' ? 'A estação não respondeu em 5 s.' : 'Sem acesso à estação na rede local.';
    return 0;
  }
}

// Papel "leitura": ve o diagnostico da estacao, do pluviometro e do servidor, sem log,
// sessoes (IPs dos aparelhos) nem coordenadas do local.
const SO_ADMIN = new Set(['log', 'sessoes']);

const estadoNuvem = n => (n ? { ...n, ultimo_envio: n.ultimo_envio && iso(n.ultimo_envio), ultima_tentativa: n.ultima_tentativa && iso(n.ultima_tentativa) } : null);
async function admin(req, res, recurso, cfg, banco, prev, acesso, info, papel) {
  if (papel !== 'admin' && SO_ADMIN.has(recurso)) return erro(res, 403, 'Disponível só para o administrador.');
  if (recurso === 'servidor') {
    const adm = papel === 'admin';
    const arquivos = ['', '-wal', '-shm'].map(x => cfg.banco + x).filter(f => fs.existsSync(f));
    const mem = process.memoryUsage();
    let p = null;
    if (prev.ativa) { try { const d = await prev.obter(); p = { fonte: d.fonte, obtida: d.obtida, desatualizada: !!d.desatualizada, modelo: cfg.previsao_modelo || 'automático', ...(adm ? { latitude: cfg.latitude, longitude: cfg.longitude } : {}) }; } catch { p = { erro: true }; } }
    const c = banco.contagens();
    let backup = null;
    try { backup = JSON.parse(fs.readFileSync(path.join(path.dirname(cfg.banco), 'backup-estado.json'), 'utf8')); } catch {}
    return enviar(res, 200, {
      backup,
      agora: iso(Math.floor(Date.now() / 1000)), iniciado: iso(info.iniciado), uptime_s: Math.round(process.uptime()),
      node: process.version, pid: process.pid, porta: cfg.porta,
      sistema: { nome: os.hostname(), plataforma: `${os.type()} ${os.release()}`, uptime_s: Math.round(os.uptime()),
        memoria_total: os.totalmem(), memoria_livre: os.freemem(), cpus: os.cpus().length },
      processo: { memoria_rss: mem.rss, heap: mem.heapUsed },
      banco: { arquivo: path.basename(cfg.banco), bytes: arquivos.reduce((s, f) => s + fs.statSync(f).size, 0), ...c,
        primeira_leitura: c.primeira_leitura && iso(c.primeira_leitura), ultima_previsao: c.ultima_previsao && iso(c.ultima_previsao) },
      weathercloud: estadoNuvem(info.weathercloud), wunderground: estadoNuvem(info.wunderground),
      inmet: info.inmet ? { conferido: info.inmet.estado.conferido && iso(info.inmet.estado.conferido), baixado: info.inmet.estado.baixado && iso(info.inmet.estado.baixado), erro: info.inmet.estado.erro, avisos: (info.inmet.avisos() || []).length } : null,
      conjunto: info.conjunto ? { obtida: info.conjunto.estado.obtida && iso(info.conjunto.estado.obtida), erro: info.conjunto.estado.erro, modelos: info.conjunto.estado.modelos } : null,
      previsao: p, estacao_url: cfg.estacao_url,
      acesso: { https: acesso.viaHttps(req), ip: acesso.ipCliente(req), token_leitura: !!cfg.token_leitura },
      log: adm && !!info.log, papel,
    });
  }
  if (recurso === 'log') return enviar(res, 200, { arquivo: info.log ? path.basename(info.log) : null, linhas: caudaLog(info.log) });
  if (recurso === 'sessoes') return enviar(res, 200, acesso.listarSessoes(req).map(s => ({ ...s, criada: iso(s.criada), visto: iso(s.visto), expira: iso(s.expira) })));
  if (recurso === 'pluviometro') {
    const id = (banco.estacoes()[0] || {}).id;
    const agora = Math.floor(Date.now() / 1000);
    const c = info.coletaChuva || {};
    const nomes = { 1: 'valido', 2: 'curto', 3: 'pico', 4: 'repetido' };
    return enviar(res, 200, {
      coleta: { ativa: !!info.coletaChuva, intervalo_s: COLETA_CHUVA_S, ultima_leitura: c.ultimaLeitura ? iso(c.ultimaLeitura) : null,
        erro: c.erro || null, firmware_com_eventos: c.firmwareComEventos ?? null, rejeitados_desde_que_ligou: c.rejeitadosDesdeQueLigou ?? null },
      h24: id ? banco.resumoEventosChuva(id, agora - 86400) : null,
      d7: id ? banco.resumoEventosChuva(id, agora - 7 * 86400) : null,
      eventos: id ? banco.eventosChuva(id, 60).map(e => ({ utc: iso(e.utc), tipo: nomes[e.tipo], dur_ms: Math.round(e.dur_us / 100) / 10 })) : [],
    });
  }
  if (recurso === 'disponibilidade') {
    const id = (banco.estacoes()[0] || {}).id;
    if (!id) return enviar(res, 200, null);
    const agora = Math.floor(Date.now() / 1000), de = agora - 7 * 86400;
    const d = calc.disponibilidade(banco.linhasDisponibilidade(id, de, agora), de, agora, banco.primeira(id));
    const isoOu = t => (t == null ? null : iso(t));
    return enviar(res, 200, { ...d, de: iso(d.de), ate: iso(d.ate), ultimo_registro: isoOu(d.ultimo_registro),
      eventos: d.eventos.slice(0, 30).map(x => ({ ...x, utc: iso(x.utc), fim: isoOu(x.fim), entregue: isoOu(x.entregue) })) });
  }
  if (recurso === 'estacao') {
    try {
      return enviar(res, 200, { fonte: cfg.estacao_url, obtido: iso(Math.floor(Date.now() / 1000)), dados: await lerEstacao(cfg.estacao_url) });
    } catch (e) {
      return enviar(res, 200, { fonte: cfg.estacao_url, obtido: iso(Math.floor(Date.now() / 1000)), dados: null,
        erro: e.name === 'AbortError' ? 'A estação não respondeu em 5 s.' : 'Sem acesso à estação na rede local.' });
    }
  }
  return erro(res, 404, 'Não encontrado.');
}

// Acumulados e extremos para a pagina ("como foi"). Mes e ano pelo fuso local.
function resumo(id, banco, cfg, meta, agora) {
  const f = cfg.fuso_min * 60, local = new Date((agora + f) * 1000);
  const inicioMes = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) / 1000 - f;
  const inicioAno = Date.UTC(local.getUTCFullYear(), 0, 1) / 1000 - f;
  const hoje = calc.inicioDia(agora, cfg.fuso_min);
  const ch = de => calc.arred(banco.somaChuva(id, de, agora + 3600), 2);
  const ext = (col, de, maior) => { const e = banco.extremo(id, col, de, agora + 3600, maior); return e ? { valor: e.v, utc: iso(e.utc) } : null; };
  const ult = banco.ultimaChuva(id), prim = banco.primeira(id);
  return {
    estacao: id, dados_desde: prim && iso(prim), fuso_min: cfg.fuso_min,
    chuva_mm: { hoje: ch(hoje), dias_7: ch(hoje - 6 * 86400), dias_30: ch(hoje - 29 * 86400), mes: ch(inicioMes), ano: ch(inicioAno) },
    ultima_chuva: ult ? { utc: iso(ult), dia_mm: calc.arred(banco.somaChuva(id, calc.inicioDia(ult - 1, cfg.fuso_min), calc.inicioDia(ult - 1, cfg.fuso_min) + 86400), 2) } : null,
    mes: { inicio: iso(inicioMes), temp_max: ext('dht_temp_c', inicioMes, true), temp_min: ext('dht_temp_c', inicioMes, false),
      umid_min: ext('dht_umid_pct', inicioMes, false), vento_max: ext('vento_kmh', inicioMes, true) },
    rosa_7d: calc.rosaVentos(banco.vento(id, agora - 7 * 86400, agora + 3600)),
  };
}

// ---------- arquivos da pagina ----------

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.png': 'image/png', '.webmanifest': 'application/manifest+json; charset=utf-8' };
function estatico(res, u) {
  const nome = u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname.slice(1));
  const arq = path.join(PAGINAS, nome);
  if (!arq.startsWith(PAGINAS + path.sep) || !fs.existsSync(arq) || !fs.statSync(arq).isFile()) return erro(res, 404, 'Não encontrado.');
  enviar(res, 200, fs.readFileSync(arq), TIPOS[path.extname(arq)] || 'application/octet-stream', SEGURANCA);
}

// A pagina so carrega o que vem deste servidor; nada de scripts de terceiros nem moldura (iframe).
const SEGURANCA = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
    "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

// ---------- inicio ----------

function iniciar(cfg = lerConfig(), info = {}) {
  const banco = abrir(cfg.banco);
  const acesso = criarAcesso(cfg, banco);
  info = { iniciado: Math.floor(Date.now() / 1000), ...info };
  // Cada previsao obtida e gravada como foi emitida, para medir a precisao no local.
  const prev = previsao.criar(cfg, cfg.buscar, (dados, agora) => banco.gravarPrevisoes(previsao.linhasParaGravar(dados, agora)));
  // Busca a previsao a cada 30 min mesmo sem ninguem na pagina, para o historico nao ter falhas.
  let relogio = null;
  if (prev.ativa) {
    const atualizar = () => prev.obter().catch(() => {});
    atualizar();
    relogio = setInterval(atualizar, 30 * 60 * 1000);
    relogio.unref();
  }
  // Avisos do INMET (a cada 10 min) e chuva combinada (a cada hora), sempre em segundo plano:
  // a pagina usa o ultimo resultado e nunca espera por eles.
  const relogiosExtras = [];
  const repetir = (f, s) => { f(); const r = setInterval(f, s * 1000); r.unref(); relogiosExtras.push(r); };
  if (cfg.inmet) {
    const x = inmet.criar({ latitude: cfg.latitude, longitude: cfg.longitude, url: cfg.inmet_url });
    if (x.ativa) { info.inmet = x; repetir(() => x.atualizar(), 600); }
  }
  if (cfg.conjunto) {
    const x = conjunto.criar(cfg, cfg.buscar, (horas, agora) => banco.gravarConjunto(horas, agora));
    // Consulta de hora em hora; se falhar, tenta de novo em 5 min.
    if (x.ativa) { info.conjunto = x; repetir(() => { const a = Date.now() / 1000; if (!x.estado.obtida || a - x.estado.obtida >= 3500) x.atualizar(); }, 300); }
  }
  // Guarda o diagnostico do pluviometro a cada COLETA_CHUVA_S, mesmo sem ninguem na pagina.
  let relogioChuva = null;
  if (cfg.estacao_url && cfg.coletar_pluviometro !== false) {
    info.coletaChuva = {};
    const coletar = () => coletarPluviometro(cfg, banco, info.coletaChuva);
    coletar();
    relogioChuva = setInterval(coletar, COLETA_CHUVA_S * 1000);
    relogioChuva.unref();
  }
  // Notificacoes no celular: chaves em backend/dados, avisos verificados a cada minuto.
  let push = null, relogioPush = null;
  if (cfg.push !== false) {
    try {
      push = criarPush({ arquivoChaves: cfg.push_chaves || path.join(path.dirname(cfg.banco), 'push-chaves.json'), banco,
        sub: cfg.push_contato || 'https://tempo.streamingpc.site', enderecoValido: cfg.push_endereco_valido,
        usuarioExiste: nome => listaUsuarios(cfg).some(x => x.usuario.toLowerCase() === String(nome).toLowerCase()),
        log: (...a) => console.log(new Date().toISOString(), ...a) });
      const resumir = cfg.resumos === false ? null : resumos.criar({ horarios: cfg.resumos, enviarTodos: push.enviarTodos,
        memoria: { visto: c => banco.inmetAvisado(c), marcar: (c, t) => banco.marcarInmet(c, t) }, log: x => console.error(new Date().toISOString(), x) });
      const verificar = () => publico(cfg, banco, prev, info).then(async p => { await push.monitor(p); if (resumir) await resumir(p); }).catch(x => console.error(new Date().toISOString(), 'push:', x.message));
      if (cfg.push_monitor !== false) {
        verificar();
        relogioPush = setInterval(verificar, 60 * 1000);
        relogioPush.unref();
      }
    } catch (x) { console.error(new Date().toISOString(), 'push desativado:', x.message); push = null; }
  }
  // Envio a sites de estacoes: confere a cada minuto; cada servico respeita o proprio intervalo.
  const obterNuvem = agora => {
    const e = banco.estacoes().filter(x => x.ultimo_contato).sort((a, b) => b.ultimo_contato - a.ultimo_contato)[0];
    if (!e) return null;
    const linhas = banco.leituras(e.id, Math.min(calc.inicioDia(agora, cfg.fuso_min), agora - 86400), agora + 60);
    return { atual: calc.atual(linhas, agora, cfg.fuso_min, e), ultimos10: linhas.filter(l => l.utc > agora - 600) };
  };
  const nuvens = {}, relogiosNuvem = [];
  for (const [nome, modulo] of [['weathercloud', weathercloud], ['wunderground', wunderground]]) {
    if (!cfg[nome]) continue;
    if (!modulo.credenciaisValidas(cfg[nome])) { console.error(new Date().toISOString(), nome + ': ID ou chave com formato inválido no config.json; envio desligado'); continue; }
    const n = nuvens[nome] = modulo.criar({ ...cfg[nome], url: cfg[nome + '_url'], obter: obterNuvem, log: (...a) => console.log(new Date().toISOString(), ...a) });
    info[nome] = n.estado;
    const r = setInterval(() => n.verificar().catch(x => console.error(new Date().toISOString(), nome + ': falha ao montar os dados:', x.message)), 60 * 1000);
    r.unref();
    relogiosNuvem.push(r);
  }
  const servidor = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://local');
      if (req.method === 'OPTIONS') return enviar(res, 204, '', 'text/plain', { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Allow-Methods': 'GET' });
      if (viaHttpsReq(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      if (u.pathname === '/api/estacao' && req.method === 'POST') return await receber(req, res, cfg, banco);
      if (req.method === 'POST' && ['/api/entrar', '/api/sair', '/api/admin/sessoes/encerrar'].includes(u.pathname)) {
        let corpo = {};
        if (u.pathname === '/api/entrar') {
          if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return erro(res, 415, 'Envie JSON.');
          try { corpo = JSON.parse(await lerCorpo(req)) || {}; } catch { return erro(res, 400, 'JSON inválido.'); }
        }
        const r = u.pathname === '/api/entrar' ? await acesso.entrar(req, corpo)
          : u.pathname === '/api/sair' ? acesso.sair(req) : acesso.encerrarOutras(req);
        return enviar(res, r.codigo, r.corpo, undefined, r.extras || {});
      }
      if (req.method === 'POST' && /^\/api\/push\/(inscrever|cancelar|teste|estado)$/.test(u.pathname)) {
        if (!push) return erro(res, 503, 'Notificações desativadas no servidor.');
        if (!acesso.mesmaOrigem(req)) return erro(res, 403, 'Origem não permitida.');
        if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return erro(res, 415, 'Envie JSON.');
        let corpo;
        try { corpo = JSON.parse(await lerCorpo(req)) || {}; } catch { return erro(res, 400, 'JSON inválido.'); }
        const r = await push.rota(u.pathname.split('/').pop(), corpo, acesso.sessao(req));
        return enviar(res, r.codigo, r.corpo);
      }
      if (u.pathname === '/api/push/chave' && req.method === 'GET') return push ? enviar(res, 200, { chave: push.chave }) : erro(res, 503, 'Notificações desativadas no servidor.');
      if (u.pathname.startsWith('/api/') && req.method === 'GET') {
        // Outros sistemas podem consultar pelo navegador (sem cookies: a area privada exige Bearer).
        res.setHeader('Access-Control-Allow-Origin', '*');
        return await api(req, res, u, cfg, banco, prev, acesso, info);
      }
      if (req.method === 'GET') return estatico(res, u);
      erro(res, 405, 'Método não permitido.');
    } catch (e) {
      console.error(new Date().toISOString(), e);
      if (!res.headersSent) erro(res, 500, 'Erro interno.');
    }
  });
  servidor.listen(cfg.porta, () => console.log(`Servidor da estação em http://localhost:${cfg.porta}/ | banco ${cfg.banco} | previsão ${prev.ativa ? 'ativa' : 'sem coordenadas'}`));
  const parar = () => { if (relogio) clearInterval(relogio); if (relogioChuva) clearInterval(relogioChuva); if (relogioPush) clearInterval(relogioPush); relogiosNuvem.forEach(clearInterval); relogiosExtras.forEach(clearInterval); servidor.close(); banco.fechar(); };
  process.once('SIGINT', () => { parar(); process.exit(0); });
  return { servidor, banco, parar, push, nuvens, verificarAvisos: async (agora) => push && push.monitor(await publico(cfg, banco, prev, info), agora), coletarPluviometro: () => coletarPluviometro(cfg, banco, info.coletaChuva || (info.coletaChuva = {})) };
}

// --log <arquivo>: grava a saida num arquivo (usado pela tarefa agendada do Windows, que
// roda o node direto, sem cmd para redirecionar). Caminho relativo a pasta backend/.
function registrarEmArquivo(argv) {
  const i = argv.indexOf('--log');
  if (i < 0 || !argv[i + 1]) return null;
  const arq = path.resolve(__dirname, argv[i + 1]);
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  const saida = fs.createWriteStream(arq, { flags: 'a' });
  const util = require('node:util');
  const escrever = (...a) => saida.write(util.format(...a) + '\n');
  console.log = console.info = console.warn = console.error = escrever;
  process.on('warning', w => escrever(new Date().toISOString(), 'aviso:', w.message));
  escrever(`==== ${new Date().toISOString()} servidor iniciado (pid ${process.pid}) ====`);
  return arq;
}

if (require.main === module) {
  const log = registrarEmArquivo(process.argv);
  iniciar(undefined, { log });
}
module.exports = { iniciar, lerEstacao };
