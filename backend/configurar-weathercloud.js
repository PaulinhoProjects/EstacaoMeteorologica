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
(async () => {
  if (!fs.existsSync(ARQ)) throw new Error(`Não achei ${ARQ}.`);
  const cfg = JSON.parse(fs.readFileSync(ARQ, 'utf8').replace(/^\uFEFF/, ''));
  if (process.argv[2] === '--desligar') delete cfg.weathercloud;
  else {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const id = (await rl.question('Weathercloud ID: ')).trim();
    const chave = (await rl.question('Key: ')).trim();
    rl.close();
    if (!credenciaisValidas({ id, chave })) throw new Error('ID ou Key com formato inesperado. Copie de novo do Weathercloud. Nada foi alterado.');
    cfg.weathercloud = { id, chave };
  }
  const copia = path.join(path.dirname(ARQ), 'dados', 'config-anterior.json');
  fs.mkdirSync(path.dirname(copia), { recursive: true });
  fs.copyFileSync(ARQ, copia);
  fs.writeFileSync(ARQ, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  console.log(cfg.weathercloud ? 'Pronto: ID e Key gravados.' : 'Pronto: envio ao Weathercloud desligado.');
  console.log('Reinicie o servidor para valer:  schtasks /End /TN "Servidor Estacao"  e depois  schtasks /Run /TN "Servidor Estacao"');
})().catch(e => { console.error(e.message); process.exit(1); });
