'use strict';
// node --test tests\servidor\backup.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const SCRIPT = path.join(__dirname, '..', '..', 'backend', 'backup.js');

function ambiente() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'estacao-backup-'));
  fs.mkdirSync(path.join(dir, 'dados'));
  const banco = path.join(dir, 'dados', 'estacao.db');
  const db = new DatabaseSync(banco);
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE leituras (estacao TEXT, utc INTEGER, t REAL);');
  const ins = db.prepare('INSERT INTO leituras VALUES (?, ?, ?)');
  for (let i = 0; i < 100; i++) ins.run('e1', 1764600000 + i * 60, 20 + i / 10);
  const cfg = path.join(dir, 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ porta: 1, banco }));
  return { dir, banco, db, env: { ...process.env, CONFIG: cfg } };
}

test('backup com o banco aberto copia o -wal, envia para a pasta e restaura', () => {
  const a = ambiente();
  try {
    const pasta = path.join(a.dir, 'Drive', 'Backup');
    fs.mkdirSync(path.dirname(pasta));
    execFileSync(process.execPath, [SCRIPT, '--pasta', pasta], { env: a.env });
    const gz = fs.readdirSync(pasta).filter(n => n.endsWith('.db.gz'));
    assert.strictEqual(gz.length, 1);
    assert.ok(fs.existsSync(path.join(pasta, 'config.json')));
    const estado = JSON.parse(fs.readFileSync(path.join(a.dir, 'dados', 'backup-estado.json'), 'utf8'));
    assert.strictEqual(estado.ok, true);
    assert.strictEqual(estado.nuvem_ok, true);
    assert.strictEqual(estado.leituras, 100);

    a.db.exec("DELETE FROM leituras WHERE utc > 1764600000 + 50 * 60");
    a.db.close();
    execFileSync(process.execPath, [SCRIPT, '--restaurar', path.join(pasta, gz[0])], { env: a.env });
    const db = new DatabaseSync(a.banco);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM leituras').get().n, 100);
    db.close();
    assert.ok(fs.readdirSync(path.join(a.dir, 'dados')).some(n => n.startsWith('estacao-substituido-')));
  } finally {
    try { a.db.close(); } catch {}
    fs.rmSync(a.dir, { recursive: true, force: true });
  }
});

test('Drive desconectado: backup local fica e sobe na próxima vez', () => {
  const a = ambiente();
  try {
    const pasta = path.join(a.dir, 'G', 'Meu Drive', 'Backup');
    assert.throws(() => execFileSync(process.execPath, [SCRIPT, '--pasta', pasta], { env: a.env, stdio: 'pipe' }));
    assert.ok(!fs.existsSync(pasta), 'não cria pasta comum no lugar do Drive');
    const estado = JSON.parse(fs.readFileSync(path.join(a.dir, 'dados', 'backup-estado.json'), 'utf8'));
    assert.strictEqual(estado.ok, true);
    assert.strictEqual(estado.nuvem_ok, false);
    assert.strictEqual(estado.ultimo_ok, null);
    fs.mkdirSync(path.dirname(pasta), { recursive: true });
    execFileSync(process.execPath, [SCRIPT, '--pasta', pasta], { env: a.env });
    assert.ok(fs.readdirSync(pasta).filter(n => n.endsWith('.db.gz')).length >= 1);
  } finally {
    try { a.db.close(); } catch {}
    fs.rmSync(a.dir, { recursive: true, force: true });
  }
});

test('limpeza guarda 7 dias, um por dia até 90 dias e um por mês', () => {
  const { limpar, GUARDAR } = require(SCRIPT);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'estacao-limpar-'));
  try {
    const agora = Date.UTC(2027, 11, 1, 12, 0);
    for (let h = 0; h < 400 * 24; h += 6) {
      const t = new Date(agora - h * 3600e3).toISOString();
      fs.writeFileSync(path.join(dir, `estacao-${t.slice(0, 10).replace(/-/g, '')}-${t.slice(11, 16).replace(':', '')}Z.db.gz`), '');
    }
    limpar(dir, GUARDAR.nuvem, agora);
    const r = fs.readdirSync(dir).sort();
    const ultimos7 = r.filter(n => n >= 'estacao-20271124-1200Z');
    assert.ok(ultimos7.length >= 28);
    assert.ok(r.includes('estacao-20261031-1800Z.db.gz'), 'guarda o último de cada mês antigo');
    assert.ok(r.length > 110 && r.length < 130, `quantidade ${r.length}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
