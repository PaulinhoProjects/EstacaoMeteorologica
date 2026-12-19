// Consulta com novas tentativas. A rota ate o Open-Meteo (Hetzner, Alemanha) perde parte das
// conexoes, medido em 19/12/2026: insistir resolve. So repete falha de rede; resposta de erro
// do servico (4xx/5xx) volta como veio, para nao insistir com quem recusou.
'use strict';
async function comTentativas(buscar, url, { tentativas = 4, limite_ms = 20000 } = {}) {
  for (let i = 1; ; i++) {
    try { return await buscar(url, { signal: AbortSignal.timeout(limite_ms) }); } catch (e) { if (i >= tentativas) throw e; }
  }
}
module.exports = { comTentativas };
