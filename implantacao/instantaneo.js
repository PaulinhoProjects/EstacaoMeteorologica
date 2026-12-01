// Gera uma cópia consistente do banco (VACUUM INTO), mesmo com o servidor gravando.
// Uso: node implantacao/instantaneo.js <banco de origem> <arquivo de destino>
'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');

const [origem, destino] = process.argv.slice(2);
if (!origem || !destino) {
  console.error('Uso: node instantaneo.js <banco> <destino>');
  process.exit(2);
}
if (fs.existsSync(destino)) fs.rmSync(destino);
const db = new DatabaseSync(origem);
db.prepare('VACUUM INTO ?').run(destino);
db.close();
const copia = new DatabaseSync(destino, { readOnly: true });
const r = copia.prepare('SELECT COUNT(*) n, MIN(utc) a, MAX(utc) b FROM leituras').get();
const iso = t => (t ? new Date(t * 1000).toISOString() : '-');
console.log(`${r.n} leituras, de ${iso(r.a)} a ${iso(r.b)}`);
copia.close();
