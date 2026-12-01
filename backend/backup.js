// Backup do banco da estacao. Rode no PC servidor, com o servidor ligado (a copia e feita
// pelo proprio SQLite, sem parar a gravacao):
//
//   node backend\backup.js --pasta "G:\Meu Drive\Backup Estacao"
//       1. copia o banco com VACUUM INTO (inclui o que ainda esta no -wal);
//       2. confere a copia (integrity_check e contagem de leituras);
//       3. compacta em dados\backups\estacao-AAAAMMDD-HHMMZ.db.gz;
//       4. copia para a pasta (Google Drive), junto com config.json, e reenvia o que
//          tiver ficado para tras numa falha anterior;
//       5. apaga backups velhos (veja GUARDAR abaixo) e grava dados\backup-estado.json,
//          que aparece na aba Servidor do painel.
//   node backend\backup.js                 so o backup local (sem --pasta)
//   node backend\backup.js --sem-config    nao copia config.json para a pasta
//   node backend\backup.js --restaurar "G:\Meu Drive\Backup Estacao\estacao-....db.gz"
//       com o servidor PARADO: guarda o banco atual em dados\estacao-substituido-*.db e
//       coloca o backup no lugar.
//
// Sem --pasta, usa backup_pasta do config.json, se houver.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');

const ARQ_CFG = process.env.CONFIG || path.join(__dirname, 'config.json');
const cfg = fs.existsSync(ARQ_CFG) ? JSON.parse(fs.readFileSync(ARQ_CFG, 'utf8').replace(/^\uFEFF/, '')) : {};
let banco = process.env.BANCO || cfg.banco || 'dados/estacao.db';
if (!path.isAbsolute(banco)) banco = path.join(__dirname, banco);
const DADOS = path.dirname(banco);
const LOCAL = path.join(DADOS, 'backups');
const ESTADO = path.join(DADOS, 'backup-estado.json');
const LOG = path.join(DADOS, 'backup.log');
const NOME = /^estacao-(\d{8})-(\d{4})Z\.db\.gz$/;
const DIA = 86400e3;

// Quanto guardar. Na pasta da nuvem: tudo dos ultimos 7 dias, um por dia ate 90 dias e
// um por mes para sempre. No PC: os ultimos 7 dias.
const GUARDAR = { nuvem: { tudo: 7, diario: 90, mensal: Infinity }, local: { tudo: 7, diario: 0, mensal: 0 } };

function log(msg) {
  const linha = `${new Date().toISOString()}  ${msg}`;
  console.log(linha);
  try { fs.appendFileSync(LOG, linha + '\n'); } catch {}
}

function argumento(nome) {
  const i = process.argv.indexOf(nome);
  return i > 0 ? process.argv[i + 1] : undefined;
}

// Copia o banco (sem travar o servidor), confere e devolve um resumo.
function copiarBanco(destino) {
  const db = new DatabaseSync(banco);
  try {
    db.exec('PRAGMA busy_timeout = 30000;');
    db.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`);
  } finally { db.close(); }
  return conferir(destino);
}

function conferir(arquivo) {
  const db = new DatabaseSync(arquivo, { readOnly: true });
  try {
    const ok = db.prepare('PRAGMA integrity_check').get();
    if (Object.values(ok)[0] !== 'ok') throw new Error(`cópia com defeito: ${JSON.stringify(ok)}`);
    const r = db.prepare('SELECT COUNT(*) AS n, MAX(utc) AS ultima FROM leituras').get();
    return { leituras: r.n, ultima_leitura: r.ultima ? new Date(r.ultima * 1000).toISOString() : null };
  } finally { db.close(); }
}

// Copia para a pasta da nuvem por um nome temporario, para o Google Drive nao enviar
// um arquivo pela metade.
function copiarPara(origem, pasta, nome = path.basename(origem)) {
  const final = path.join(pasta, nome), parcial = final + '.parcial';
  fs.copyFileSync(origem, parcial);
  fs.renameSync(parcial, final);
}

function quandoDoNome(n) {
  const m = NOME.exec(n);
  return m ? Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6), +m[2].slice(0, 2), +m[2].slice(2)) : null;
}

// Decide o que apagar numa pasta. Nunca apaga o backup mais novo.
function limpar(pasta, regra, agora = Date.now()) {
  const lista = fs.readdirSync(pasta).filter(n => NOME.test(n)).map(n => ({ n, t: quandoDoNome(n) })).sort((a, b) => b.t - a.t);
  const diasVistos = new Set(), mesesVistos = new Set();
  const apagar = [];
  lista.forEach((b, i) => {
    const idade = (agora - b.t) / DIA, dia = b.n.slice(8, 16), mes = b.n.slice(8, 14);
    const novoDia = !diasVistos.has(dia), novoMes = !mesesVistos.has(mes);
    diasVistos.add(dia); mesesVistos.add(mes);
    const fica = i === 0 || idade < regra.tudo || (novoDia && idade < regra.diario) || (novoMes && idade < regra.mensal);
    if (!fica) apagar.push(b.n);
  });
  for (const n of apagar) fs.rmSync(path.join(pasta, n), { force: true });
  return { apagados: apagar.length, restam: lista.length - apagar.length };
}

function backup() {
  const pasta = argumento('--pasta') || cfg.backup_pasta || null;
  const estado = { quando: new Date().toISOString(), ok: false, pasta, nuvem_ok: null };
  try {
    if (!fs.existsSync(banco)) throw new Error(`não achei o banco ${banco}`);
    fs.mkdirSync(LOCAL, { recursive: true });
    const carimbo = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-') + 'Z';
    const nome = `estacao-${carimbo}.db.gz`;
    const tmp = path.join(LOCAL, `estacao-${carimbo}.db.tmp`);
    fs.rmSync(tmp, { force: true });
    const resumo = copiarBanco(tmp);
    const gz = path.join(LOCAL, nome);
    fs.writeFileSync(gz + '.parcial', zlib.gzipSync(fs.readFileSync(tmp), { level: 9 }));
    fs.renameSync(gz + '.parcial', gz);
    fs.rmSync(tmp, { force: true });
    Object.assign(estado, resumo, { ok: true, arquivo: nome, bytes: fs.statSync(gz).size });
    log(`backup local ${nome} (${estado.bytes} bytes, ${resumo.leituras} leituras, última ${resumo.ultima_leitura})`);
  } catch (e) {
    estado.erro = `Backup local falhou: ${e.message}`;
    log(estado.erro);
  }

  if (pasta) {
    try {
      if (!fs.existsSync(pasta)) {
        // A pasta-mae precisa existir (ex.: G:\Meu Drive); assim um Drive desconectado
        // nao vira uma pasta comum no disco.
        if (!fs.existsSync(path.dirname(pasta))) throw new Error(`a pasta ${path.dirname(pasta)} não está acessível (o Google Drive está aberto e conectado?)`);
        fs.mkdirSync(pasta);
      }
      const naNuvem = new Set(fs.readdirSync(pasta));
      let enviados = 0;
      for (const n of fs.readdirSync(LOCAL).filter(n => NOME.test(n)).sort()) {
        if (!naNuvem.has(n)) { copiarPara(path.join(LOCAL, n), pasta); enviados++; }
      }
      if (!process.argv.includes('--sem-config') && fs.existsSync(ARQ_CFG)) {
        const atual = fs.readFileSync(ARQ_CFG), dest = path.join(pasta, 'config.json');
        if (!fs.existsSync(dest) || !fs.readFileSync(dest).equals(atual)) copiarPara(ARQ_CFG, pasta, 'config.json');
      }
      const l = limpar(pasta, GUARDAR.nuvem);
      Object.assign(estado, { nuvem_ok: true, nuvem_enviados: enviados, nuvem_guardados: l.restam });
      log(`pasta ${pasta}: ${enviados} enviado(s), ${l.apagados} antigo(s) apagado(s), ${l.restam} guardado(s)`);
    } catch (e) {
      estado.nuvem_ok = false;
      estado.erro = (estado.erro ? estado.erro + ' ' : '') + `Cópia para a pasta falhou: ${e.message}`;
      log(`cópia para a pasta falhou: ${e.message}`);
    }
  }

  // So limpa o local depois de tentar enviar: o que nao subiu fica para a proxima vez,
  // mesmo passando dos 7 dias.
  try {
    if (fs.existsSync(LOCAL) && (!pasta || estado.nuvem_ok === true)) estado.local_guardados = limpar(LOCAL, GUARDAR.local).restam;
  } catch {}

  try {
    const antes = fs.existsSync(ESTADO) ? JSON.parse(fs.readFileSync(ESTADO, 'utf8')) : {};
    estado.ultimo_ok = estado.ok && estado.nuvem_ok !== false ? estado.quando : antes.ultimo_ok || null;
    fs.writeFileSync(ESTADO, JSON.stringify(estado, null, 2));
  } catch {}
  process.exitCode = estado.ok && estado.nuvem_ok !== false ? 0 : 1;
}

async function restaurar(arquivo) {
  const porta = cfg.porta || 8787;
  try {
    const r = await fetch(`http://localhost:${porta}/api/saude`, { signal: AbortSignal.timeout(2000) });
    if (r.ok) {
      console.error(`O servidor está ligado (porta ${porta}). Pare antes:  schtasks /End /TN "Servidor Estacao"`);
      process.exit(1);
    }
  } catch {}
  if (!fs.existsSync(arquivo)) { console.error(`Não achei ${arquivo}.`); process.exit(1); }
  const carimbo = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const novo = path.join(DADOS, `estacao-restaurando-${carimbo}.db`);
  const dados = fs.readFileSync(arquivo);
  fs.writeFileSync(novo, arquivo.endsWith('.gz') ? zlib.gunzipSync(dados) : dados);
  const resumo = conferir(novo);
  console.log(`Backup conferido: ${resumo.leituras} leituras, última ${resumo.ultima_leitura}.`);
  if (fs.existsSync(banco)) {
    const velho = path.join(DADOS, `estacao-substituido-${carimbo}.db`);
    copiarBanco(velho);
    console.log(`Banco atual guardado em ${velho}`);
    for (const x of ['', '-wal', '-shm']) fs.rmSync(banco + x, { force: true });
  }
  fs.renameSync(novo, banco);
  console.log(`Pronto: ${banco} restaurado. Ligue o servidor:  schtasks /Run /TN "Servidor Estacao"`);
  console.log('Atenção: as leituras recebidas depois deste backup não estão no banco restaurado; elas continuam no cartão MicroSD da estação.');
}

if (require.main === module) {
  const r = argumento('--restaurar');
  if (r) restaurar(r).catch(e => { console.error(e.message); process.exit(1); });
  else backup();
}

module.exports = { limpar, quandoDoNome, GUARDAR };
