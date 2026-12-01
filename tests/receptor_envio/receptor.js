// Receptor de referencia para testar o envio da estacao no PC de casa.
// Implementa o contrato de docs/api-envio.md sem dependencias (Node.js 18+).
// Nao e o sistema definitivo: serve para validar o envio e como modelo para o
// endpoint do sistema de gestao.
//
// Uso (PowerShell):
//   $env:TOKEN = "um-token-seu"; node tests\receptor_envio\receptor.js
// Variaveis: PORTA (padrao 8787), TOKEN (vazio = sem verificacao), PASTA (padrao ./dados)
// Endereco a informar no painel: http://<IP do PC>:8787/api/estacao

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORTA = +process.env.PORTA || 8787;
const TOKEN = process.env.TOKEN || '';
const PASTA = process.env.PASTA || path.join(process.cwd(), 'dados');
const COLUNAS = ['utc', 'janela_s', 'estado', 'bmp_temp_c', 'bmp_pressao_hpa', 'dht_temp_c', 'dht_umid_pct',
  'chuva_pulsos', 'chuva_pulsos_desde_boot', 'chuva_mm', 'anem_pulsos', 'anem_hz', 'vento_kmh',
  'biruta_adc', 'biruta_mv', 'biruta_graus', 'uptime_s'];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const ESTACAO = /^[a-z0-9-]{1,32}$/;

fs.mkdirSync(PASTA, { recursive: true });
const vistos = new Map();  // estacao -> Set(utc) ja gravados (chave unica)

function chaves(estacao) {
  if (vistos.has(estacao)) return vistos.get(estacao);
  const set = new Set();
  const arq = path.join(PASTA, estacao + '.csv');
  if (fs.existsSync(arq)) for (const l of fs.readFileSync(arq, 'utf8').split('\n').slice(1)) if (l) set.add(l.split(',')[0]);
  vistos.set(estacao, set);
  return set;
}

function responder(res, codigo, obj) {
  res.writeHead(codigo, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/api/estacao') return responder(res, 404, { erro: 'rota' });
  if (TOKEN && req.headers.authorization !== 'Bearer ' + TOKEN) return responder(res, 401, { erro: 'token' });
  let corpo = '';
  req.on('data', c => { corpo += c; if (corpo.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let lote;
    try { lote = JSON.parse(corpo); } catch { return responder(res, 400, { erro: 'json' }); }
    if (!ESTACAO.test(lote.estacao || '') || !Array.isArray(lote.leituras)) return responder(res, 400, { erro: 'formato' });
    const set = chaves(lote.estacao);
    const arq = path.join(PASTA, lote.estacao + '.csv');
    if (!fs.existsSync(arq)) fs.writeFileSync(arq, COLUNAS.join(',') + '\n');
    let novos = 0;
    const linhas = [];
    for (const r of lote.leituras) {
      if (!UTC.test(r.utc || '')) return responder(res, 400, { erro: 'utc', leitura: r });
      if (set.has(r.utc)) continue;  // repetido: ignora (a estacao reenvia apos falhas)
      set.add(r.utc);
      novos++;
      linhas.push(COLUNAS.map(c => (r[c] == null ? '' : r[c])).join(','));
    }
    if (linhas.length) fs.appendFileSync(arq, linhas.join('\n') + '\n');
    console.log(new Date().toISOString(), lote.estacao, 'recebidos', lote.leituras.length, 'novos', novos);
    responder(res, 200, { ok: true, recebidos: lote.leituras.length, novos });
  });
}).listen(PORTA, () => console.log('Receptor em http://0.0.0.0:' + PORTA + '/api/estacao | pasta ' + PASTA + (TOKEN ? ' | com token' : ' | SEM token')));
