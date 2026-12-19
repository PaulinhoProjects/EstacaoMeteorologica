// Liga ou desliga o envio ao Weathercloud. Rode no PC servidor, na pasta do projeto:
//   node backend\configurar-weathercloud.js             pede o ID e a Key do dispositivo
//   node backend\configurar-weathercloud.js --desligar  apaga os dois e para de enviar
// Grava em backend/config.json (fora do git). Depois, reinicie o servidor.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const { credenciaisValidas } = require('./weathercloud');

const ARQ = process.env.CONFIG || path.join(__dirname, 'config.json');
async function configurar({ campo, titulo, rotuloId, rotuloChave, valida }) {
  if (!fs.existsSync(ARQ)) throw new Error(`Não achei ${ARQ}.`);
  const cfg = JSON.parse(fs.readFileSync(ARQ, 'utf8').replace(/^\uFEFF/, ''));
  if (process.argv[2] === '--desligar') delete cfg[campo];
  else {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const id = (await rl.question(rotuloId + ': ')).trim();
    const chave = (await rl.question(rotuloChave + ': ')).trim();
    rl.close();
    if (!valida({ id, chave })) throw new Error(`ID ou chave com formato inesperado. Copie de novo do ${titulo}. Nada foi alterado.`);
    cfg[campo] = { id, chave };
  }
  const copia = path.join(path.dirname(ARQ), 'dados', 'config-anterior.json');
  fs.mkdirSync(path.dirname(copia), { recursive: true });
  fs.copyFileSync(ARQ, copia);
  fs.writeFileSync(ARQ, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  console.log(cfg[campo] ? `Pronto: ID e chave do ${titulo} gravados.` : `Pronto: envio ao ${titulo} desligado.`);
  console.log('Reinicie o servidor para valer:  schtasks /End /TN "Servidor Estacao"  e depois  schtasks /Run /TN "Servidor Estacao"');
}
const cadastrar = o => configurar(o).catch(e => { console.error(e.message); process.exit(1); });
module.exports = { cadastrar };
if (require.main === module) cadastrar({ campo: 'weathercloud', titulo: 'Weathercloud', rotuloId: 'Weathercloud ID', rotuloChave: 'Key', valida: credenciaisValidas });
