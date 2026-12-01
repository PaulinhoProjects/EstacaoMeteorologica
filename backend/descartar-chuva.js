// Descarta pulsos de chuva comprovadamente falsos em minutos escolhidos, sem apagar o
// resto da leitura (temperatura, umidade, vento continuam). Rode no PC servidor, com o
// servidor ligado ou desligado:
//
//   node backend\descartar-chuva.js 2026-12-01T07:52:00Z 2026-12-01T08:17:00Z
//       mostra o que seria alterado (nada e gravado)
//   node backend\descartar-chuva.js --confirmar "motivo" 2026-12-01T07:52:00Z ...
//       faz uma copia do banco em dados/, zera chuva_pulsos e chuva_mm desses minutos
//       e registra cada alteracao na tabela correcoes (valor antigo, motivo, quando).
//
// O horario e o do registro (fim da janela de 1 minuto, UTC), como aparece no CSV.
// chuva_pulsos_desde_boot fica como veio da estacao (contador bruto). Reenvios do cartao
// nao desfazem a correcao: o servidor ignora minutos que ja existem.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ARQ = process.env.CONFIG || path.join(__dirname, 'config.json');
const cfg = fs.existsSync(ARQ) ? JSON.parse(fs.readFileSync(ARQ, 'utf8').replace(/^﻿/, '')) : {};
let banco = process.env.BANCO || cfg.banco || 'dados/estacao.db';
if (!path.isAbsolute(banco)) banco = path.join(__dirname, banco);

const args = process.argv.slice(2);
const confirmar = args[0] === '--confirmar';
const motivo = confirmar ? String(args[1] || '').trim() : '';
const horarios = confirmar ? args.slice(2) : args;
if (!horarios.length || (confirmar && !motivo)) {
  console.log('Uso: node backend\\descartar-chuva.js [--confirmar "motivo"] 2026-12-01T07:52:00Z [...]');
  process.exit(1);
}
const instantes = horarios.map(h => {
  const t = Date.parse(h);
  if (!/Z$/.test(h) || !Number.isFinite(t) || t % 60000) { console.error(`Horário inválido (use UTC, minuto cheio, com Z): ${h}`); process.exit(1); }
  return t / 1000;
});
if (!fs.existsSync(banco)) { console.error(`Não achei o banco ${banco}.`); process.exit(1); }

const db = new DatabaseSync(banco);
db.exec('PRAGMA busy_timeout = 10000;');
const ler = db.prepare('SELECT estacao, utc, chuva_pulsos, chuva_mm FROM leituras WHERE utc = ?');
const linhas = instantes.flatMap(t => {
  const r = ler.all(t);
  if (!r.length) console.log(`${new Date(t * 1000).toISOString()}  sem leitura neste minuto`);
  return r;
});
for (const l of linhas) {
  console.log(`${new Date(l.utc * 1000).toISOString()}  ${l.estacao}  chuva_pulsos ${l.chuva_pulsos}  chuva_mm ${l.chuva_mm}`);
}
const alterar = linhas.filter(l => l.chuva_pulsos || l.chuva_mm);
console.log(`${alterar.length} minuto(s) com chuva para zerar.`);
if (!confirmar) { console.log('Nada foi gravado. Para aplicar, repita com --confirmar "motivo".'); process.exit(0); }
if (!alterar.length) process.exit(0);

const dia = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
const copia = path.join(path.dirname(banco), `estacao-antes-correcao-chuva-${dia}.db`);
db.exec(`VACUUM INTO '${copia.replace(/'/g, "''")}'`);
console.log(`Cópia de segurança: ${copia}`);

db.exec(`CREATE TABLE IF NOT EXISTS correcoes (
  estacao TEXT NOT NULL, utc INTEGER NOT NULL, campo TEXT NOT NULL,
  antes REAL, depois REAL, motivo TEXT NOT NULL, quando INTEGER NOT NULL
)`);
const registrar = db.prepare('INSERT INTO correcoes (estacao, utc, campo, antes, depois, motivo, quando) VALUES (?, ?, ?, ?, ?, ?, ?)');
const zerar = db.prepare('UPDATE leituras SET chuva_pulsos = 0, chuva_mm = 0 WHERE estacao = ? AND utc = ?');
const agora = Math.floor(Date.now() / 1000);
db.exec('BEGIN IMMEDIATE');
try {
  for (const l of alterar) {
    registrar.run(l.estacao, l.utc, 'chuva_pulsos', l.chuva_pulsos, 0, motivo, agora);
    registrar.run(l.estacao, l.utc, 'chuva_mm', l.chuva_mm, 0, motivo, agora);
    zerar.run(l.estacao, l.utc);
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  throw e;
}
db.close();
console.log(`Pronto: ${alterar.length} minuto(s) corrigido(s) e registrados na tabela correcoes.`);
