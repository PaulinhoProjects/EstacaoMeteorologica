// Logins da area privada do painel. Rode no PC servidor, na pasta do projeto:
//   node backend\definir-senha.js                  administrador: define ou troca usuario e senha
//   node backend\definir-senha.js --leitura         cria (ou troca a senha de) um usuario "so leitura"
//   node backend\definir-senha.js --listar          mostra os usuarios e o papel de cada um
//   node backend\definir-senha.js --remover NOME    apaga um usuario "so leitura"
// O usuario "so leitura" ve o painel inteiro, os graficos, o diagnostico e baixa CSV, mas nao
// ve o log, as sessoes (IPs dos aparelhos) nem as coordenadas, e nao encerra sessoes.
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
const NOME_VALIDO = /^[A-Za-z0-9._-]{3,32}$/;
const REINICIAR = 'Reinicie o servidor para valer:  schtasks /End /TN "Servidor Estacao"  e depois  schtasks /Run /TN "Servidor Estacao"';

function perguntar(texto, oculto) {
  return new Promise(ok => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (oculto) {
      rl._writeToOutput = s => { if (s.includes(texto)) process.stdout.write(s); else if (s !== '\r\n' && s !== '\n') process.stdout.write('*'.repeat(s.length)); };
    }
    rl.question(texto, r => { rl.close(); if (oculto) process.stdout.write('\n'); ok(r); });
  });
}

function sair(msg) { console.error(msg); process.exit(1); }

async function pedirSenha() {
  const senha = await perguntar('Senha (mínimo 10 caracteres): ', true);
  if (senha.length < 10) sair('Senha curta demais: use pelo menos 10 caracteres. Nada foi alterado.');
  const repetida = await perguntar('Repita a senha: ', true);
  if (senha !== repetida) sair('As senhas não conferem. Nada foi alterado.');
  return gerarHash(senha);
}

function gravar(cfg) {
  const copia = path.join(path.dirname(ARQ), 'dados', 'config-anterior.json');
  fs.mkdirSync(path.dirname(copia), { recursive: true });
  fs.copyFileSync(ARQ, copia);
  fs.writeFileSync(ARQ, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

const mesmo = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

(async () => {
  if (!fs.existsSync(ARQ)) sair(`Não achei ${ARQ}.`);
  const cfg = JSON.parse(fs.readFileSync(ARQ, 'utf8').replace(/^﻿/, ''));
  const usuarios = Array.isArray(cfg.usuarios) ? cfg.usuarios : [];
  const arg = process.argv.slice(2);

  if (arg[0] === '--listar') {
    console.log('Usuários da área privada:');
    if (cfg.admin_usuario) console.log(`  ${cfg.admin_usuario}  (administrador)`);
    for (const u of usuarios) console.log(`  ${u.usuario}  (${u.papel === 'admin' ? 'administrador' : 'só leitura'})`);
    if (!cfg.admin_usuario && !usuarios.length) console.log('  nenhum');
    return;
  }

  if (arg[0] === '--remover') {
    const nome = arg[1] || '';
    if (cfg.admin_usuario && mesmo(nome, cfg.admin_usuario)) sair('Este é o administrador principal: troque a senha dele sem --remover.');
    const i = usuarios.findIndex(u => mesmo(u.usuario, nome));
    if (i < 0) sair(`Usuário "${nome}" não encontrado. Veja a lista com --listar.`);
    const [removido] = usuarios.splice(i, 1);
    cfg.usuarios = usuarios;
    gravar(cfg);
    console.log(`Pronto: usuário "${removido.usuario}" removido. Ao reiniciar o servidor, as sessões dele deixam de valer.`);
    console.log(REINICIAR);
    return;
  }

  if (arg[0] === '--leitura') {
    console.log('Novo usuário "só leitura" (ou troca de senha de um que já existe)');
    const usuario = (await perguntar('Usuário: ')).trim();
    if (!NOME_VALIDO.test(usuario)) sair('Usuário: 3 a 32 letras, números, ponto, hífen ou sublinhado.');
    if (cfg.admin_usuario && mesmo(usuario, cfg.admin_usuario)) sair('Este nome é do administrador. Escolha outro.');
    const senha = await pedirSenha();
    const existente = usuarios.find(u => mesmo(u.usuario, usuario));
    if (existente) { existente.senha = senha; existente.papel = 'leitura'; } else usuarios.push({ usuario, senha, papel: 'leitura' });
    cfg.usuarios = usuarios;
    gravar(cfg);
    console.log(`Pronto: usuário "${usuario}" (só leitura) ${existente ? 'atualizado' : 'criado'} (cópia anterior em dados\\config-anterior.json).`);
    console.log(REINICIAR);
    return;
  }

  if (arg.length) sair('Opção desconhecida. Use: (nada) | --leitura | --listar | --remover NOME');

  console.log('Área privada do painel da estação: administrador');
  const atual = cfg.admin_usuario || '';
  const usuario = (await perguntar(`Usuário${atual ? ` [${atual}]` : ''}: `)).trim() || atual;
  if (!NOME_VALIDO.test(usuario)) sair('Usuário: 3 a 32 letras, números, ponto, hífen ou sublinhado.');
  if (usuarios.some(u => mesmo(u.usuario, usuario))) sair(`"${usuario}" já é um usuário só leitura. Escolha outro nome ou remova-o antes.`);
  cfg.admin_usuario = usuario;
  cfg.admin_senha = await pedirSenha();
  let novoToken = false;
  if (!cfg.token_leitura) { cfg.token_leitura = crypto.randomBytes(24).toString('base64url'); novoToken = true; }
  gravar(cfg);
  console.log(`Pronto: usuário "${usuario}" gravado (cópia anterior em dados\\config-anterior.json).`);
  if (novoToken) console.log('Criada também a chave token_leitura (usada pelo painel do Windows para ler a API completa).');
  console.log(REINICIAR);
})();
