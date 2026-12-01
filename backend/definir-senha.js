// Define (ou troca) o usuario e a senha da area privada do painel.
// Rode no PC servidor:  node backend\definir-senha.js
// Grava em backend/config.json somente o hash scrypt da senha. Tambem cria token_leitura
// (chave para o painel do Windows e outros sistemas lerem a API completa) se ainda nao houver.
// Depois, reinicie o servidor (tarefa "Servidor Estacao") para valer.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { gerarHash } = require('./acesso');

const ARQ = process.env.CONFIG || path.join(__dirname, 'config.json');

function perguntar(texto, oculto) {
  return new Promise(ok => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (oculto) {
      rl._writeToOutput = s => { if (s.includes(texto)) process.stdout.write(s); else if (s !== '\r\n' && s !== '\n') process.stdout.write('*'.repeat(s.length)); };
    }
    rl.question(texto, r => { rl.close(); if (oculto) process.stdout.write('\n'); ok(r); });
  });
}

(async () => {
  if (!fs.existsSync(ARQ)) { console.error(`Não achei ${ARQ}.`); process.exit(1); }
  const cfg = JSON.parse(fs.readFileSync(ARQ, 'utf8').replace(/^﻿/, ''));
  console.log('Área privada do painel da estação');
  const atual = cfg.admin_usuario || '';
  let usuario = (await perguntar(`Usuário${atual ? ` [${atual}]` : ''}: `)).trim() || atual;
  if (!/^[A-Za-z0-9._-]{3,32}$/.test(usuario)) { console.error('Usuário: 3 a 32 letras, números, ponto, hífen ou sublinhado.'); process.exit(1); }
  const senha = await perguntar('Senha (mínimo 10 caracteres): ', true);
  if (senha.length < 10) { console.error('Senha curta demais: use pelo menos 10 caracteres.'); process.exit(1); }
  const repetida = await perguntar('Repita a senha: ', true);
  if (senha !== repetida) { console.error('As senhas não conferem. Nada foi alterado.'); process.exit(1); }
  cfg.admin_usuario = usuario;
  cfg.admin_senha = await gerarHash(senha);
  let novoToken = false;
  if (!cfg.token_leitura) { cfg.token_leitura = crypto.randomBytes(24).toString('base64url'); novoToken = true; }
  const copia = path.join(path.dirname(ARQ), 'dados', 'config-anterior.json');
  fs.mkdirSync(path.dirname(copia), { recursive: true });
  fs.copyFileSync(ARQ, copia);
  fs.writeFileSync(ARQ, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  console.log(`Pronto: usuário "${usuario}" gravado (cópia anterior em dados\\config-anterior.json).`);
  if (novoToken) console.log('Criada também a chave token_leitura (usada pelo painel do Windows para ler a API completa).');
  console.log('Reinicie o servidor para valer:  schtasks /End /TN "Servidor Estacao"  e depois  schtasks /Run /TN "Servidor Estacao"');
})();
