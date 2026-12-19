// Banco SQLite (node:sqlite, embutido no Node 22.5+; sem dependencias externas).
// Uma linha por registro de 1 minuto, chave (estacao, utc): repetidos sao ignorados.
'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

// Colunas medidas/convertidas, na ordem do CSV V2 da estacao (docs/api-envio.md).
const CAMPOS = ['janela_s', 'estado', 'bmp_temp_c', 'bmp_pressao_hpa', 'dht_temp_c', 'dht_umid_pct',
  'chuva_pulsos', 'chuva_pulsos_desde_boot', 'chuva_mm', 'anem_pulsos', 'anem_hz', 'vento_kmh',
  'biruta_adc', 'biruta_mv', 'biruta_graus', 'uptime_s'];

function abrir(arquivo) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const db = new DatabaseSync(arquivo);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS estacoes (
      id TEXT PRIMARY KEY,
      firmware TEXT,
      altitude_m REAL,
      pressao_ajuste_hpa REAL,
      primeiro_contato INTEGER,
      ultimo_contato INTEGER,
      ultimo_ip TEXT
    );
    CREATE TABLE IF NOT EXISTS leituras (
      estacao TEXT NOT NULL,
      utc INTEGER NOT NULL,            -- fim da janela medida, segundos Unix UTC
      ${CAMPOS.map(c => c + (c === 'janela_s' || c === 'estado' ? ' INTEGER' : ' REAL')).join(',\n      ')},
      recebido INTEGER NOT NULL,       -- quando o servidor gravou
      PRIMARY KEY (estacao, utc)
    ) WITHOUT ROWID;
    -- Previsoes do modelo externo como foram emitidas, para medir a precisao no local.
    -- obtida < alvo: previsao feita (alvo - obtida) s antes; obtida = alvo: valor do modelo para a propria hora.
    CREATE TABLE IF NOT EXISTS previsoes (
      alvo INTEGER NOT NULL,           -- hora prevista, segundos Unix UTC
      obtida INTEGER NOT NULL,         -- hora em que a previsao foi obtida
      temp_c REAL, umid_pct REAL, prob_chuva_pct REAL, chuva_mm REAL, vento_kmh REAL, rajada_kmh REAL, codigo INTEGER,
      PRIMARY KEY (alvo, obtida)
    ) WITHOUT ROWID;
    -- Sessoes da area privada. Guarda so o SHA-256 do token (o token fica no cookie).
    CREATE TABLE IF NOT EXISTS sessoes (
      hash TEXT PRIMARY KEY,
      usuario TEXT NOT NULL,
      criada INTEGER NOT NULL,
      expira INTEGER NOT NULL,
      visto INTEGER NOT NULL,
      ip TEXT,
      agente TEXT
    ) WITHOUT ROWID;
    -- Eventos do pluviometro lidos da pagina da estacao (firmware 2026.12.01a ou mais novo):
    -- basculadas validas e pulsos rejeitados, com a duracao do contato. utc e calculado
    -- pelo servidor (hora da estacao - tempo desde o evento).
    CREATE TABLE IF NOT EXISTS eventos_chuva (
      estacao TEXT NOT NULL,
      utc INTEGER NOT NULL,
      tipo INTEGER NOT NULL,           -- 1 valido, 2 curto, 3 pico, 4 repetido
      dur_us INTEGER NOT NULL,         -- tempo com o contato fechado
      ligada_s INTEGER NOT NULL,       -- segundos desde que a estacao ligou, no evento
      registrado INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS eventos_chuva_utc ON eventos_chuva (estacao, utc);
    -- Chuva combinada de varios modelos (backend/conjunto.js), como foi prevista, por hora.
    CREATE TABLE IF NOT EXISTS conjunto_horas (
      alvo INTEGER NOT NULL, obtida INTEGER NOT NULL, chuva_mm REAL NOT NULL, modelos INTEGER NOT NULL,
      PRIMARY KEY (alvo, obtida)
    ) WITHOUT ROWID;
    -- Avisos do INMET e resumos do dia que ja viraram notificacao (para o reinicio nao repetir).
    CREATE TABLE IF NOT EXISTS inmet_avisados (chave TEXT PRIMARY KEY, quando INTEGER NOT NULL) WITHOUT ROWID;
    -- Aparelhos inscritos para notificacoes (backend/push.js). endpoint e as chaves vem do navegador.
    CREATE TABLE IF NOT EXISTS push_inscricoes (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      usuario TEXT NOT NULL,
      criada INTEGER NOT NULL,
      atualizada INTEGER NOT NULL,
      prefs TEXT,
      agente TEXT,
      ultimo_envio INTEGER,
      falhas INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID;
  `);
  const inserir = db.prepare(`INSERT OR IGNORE INTO leituras (estacao, utc, ${CAMPOS.join(', ')}, recebido)
    VALUES (?, ?, ${CAMPOS.map(() => '?').join(', ')}, ?)`);
  const salvarEstacao = db.prepare(`INSERT INTO estacoes (id, firmware, altitude_m, pressao_ajuste_hpa, primeiro_contato, ultimo_contato, ultimo_ip)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET firmware = excluded.firmware, altitude_m = excluded.altitude_m,
      pressao_ajuste_hpa = excluded.pressao_ajuste_hpa, ultimo_contato = excluded.ultimo_contato, ultimo_ip = excluded.ultimo_ip`);

  const inserirPrev = db.prepare(`INSERT OR IGNORE INTO previsoes (alvo, obtida, temp_c, umid_pct, prob_chuva_pct, chuva_mm, vento_kmh, rajada_kmh, codigo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  return {
    db,
    // Grava linhas de previsao [{alvo, obtida, ...}]. Repetidas (mesmo alvo e obtida) sao ignoradas.
    gravarPrevisoes(linhas) {
      let novas = 0;
      db.exec('BEGIN');
      try {
        for (const h of linhas) novas += Number(inserirPrev.run(h.alvo, h.obtida, h.temp_c ?? null, h.umid_pct ?? null,
          h.prob_chuva_pct ?? null, h.chuva_mm ?? null, h.vento_kmh ?? null, h.rajada_kmh ?? null, h.codigo ?? null).changes);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return novas;
    },
    // Horas futuras (ate 48 h) da previsao combinada; uma gravacao por hora de consulta.
    gravarConjunto(horas, agora) {
      const obtida = Math.floor(agora / 3600) * 3600;
      const ins = db.prepare('INSERT OR IGNORE INTO conjunto_horas (alvo, obtida, chuva_mm, modelos) VALUES (?, ?, ?, ?)');
      db.exec('BEGIN');
      try {
        for (const h of horas) if (h.t > obtida && h.t <= obtida + 48 * 3600) ins.run(h.t, obtida, h.chuva_mm, h.n);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    inmetAvisado(chave) { return !!db.prepare('SELECT 1 FROM inmet_avisados WHERE chave = ?').get(chave); },
    marcarInmet(chave, agora) {
      db.prepare('INSERT OR IGNORE INTO inmet_avisados (chave, quando) VALUES (?, ?)').run(chave, agora);
      db.prepare('DELETE FROM inmet_avisados WHERE quando < ?').run(agora - 90 * 86400);
    },
    previsoes(de, ate) {
      return db.prepare('SELECT * FROM previsoes WHERE alvo > ? AND alvo <= ? ORDER BY alvo, obtida').all(de, ate);
    },
    // Grava um lote ja validado numa transacao. Retorna quantas linhas eram novas.
    gravarLote(estacao, meta, leituras, ip) {
      const agora = Math.floor(Date.now() / 1000);
      let novas = 0;
      db.exec('BEGIN');
      try {
        salvarEstacao.run(estacao, meta.firmware ?? null, meta.altitude_m ?? null, meta.pressao_ajuste_hpa ?? null, agora, agora, ip ?? null);
        for (const l of leituras) {
          novas += Number(inserir.run(estacao, l.utc, ...CAMPOS.map(c => l[c]), agora).changes);
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return novas;
    },
    estacoes() {
      return db.prepare(`SELECT e.*, (SELECT MAX(utc) FROM leituras WHERE estacao = e.id) AS ultima_leitura,
        (SELECT COUNT(*) FROM leituras WHERE estacao = e.id) AS total_leituras FROM estacoes e ORDER BY e.id`).all();
    },
    estacao(id) {
      return db.prepare('SELECT * FROM estacoes WHERE id = ?').get(id);
    },
    // Leituras com utc em (de, ate], em ordem.
    leituras(estacao, de, ate) {
      return db.prepare(`SELECT utc, ${CAMPOS.join(', ')} FROM leituras WHERE estacao = ? AND utc > ? AND utc <= ? ORDER BY utc`)
        .all(estacao, de, ate);
    },
    ultima(estacao) {
      return db.prepare(`SELECT utc, ${CAMPOS.join(', ')} FROM leituras WHERE estacao = ? ORDER BY utc DESC LIMIT 1`).get(estacao);
    },
    // Chuva total (mm) com utc em (de, ate].
    somaChuva(estacao, de, ate) {
      return db.prepare('SELECT COALESCE(SUM(chuva_mm), 0) AS s FROM leituras WHERE estacao = ? AND utc > ? AND utc <= ?').get(estacao, de, ate).s;
    },
    // Ultimo minuto com chuva registrada.
    ultimaChuva(estacao) {
      return db.prepare('SELECT MAX(utc) AS t FROM leituras WHERE estacao = ? AND chuva_mm > 0').get(estacao).t;
    },
    // Maior ou menor valor de uma coluna medida no intervalo, com o instante.
    extremo(estacao, coluna, de, ate, maior) {
      if (!CAMPOS.includes(coluna)) throw new Error('coluna');
      return db.prepare(`SELECT utc, ${coluna} AS v FROM leituras WHERE estacao = ? AND utc > ? AND utc <= ? AND ${coluna} IS NOT NULL
        ORDER BY ${coluna} ${maior ? 'DESC' : 'ASC'} LIMIT 1`).get(estacao, de, ate) || null;
    },
    primeira(estacao) {
      return db.prepare('SELECT MIN(utc) AS t FROM leituras WHERE estacao = ?').get(estacao).t;
    },
    // Para a disponibilidade: hora do registro, tempo ligada e quando o servidor recebeu.
    linhasDisponibilidade(estacao, de, ate) {
      return db.prepare('SELECT utc, uptime_s, recebido FROM leituras WHERE estacao = ? AND utc > ? AND utc <= ? ORDER BY utc').all(estacao, de, ate);
    },
    // Pressao media do BMP280 por hora cheia (so medida; a estimada fica de fora).
    pressaoPorHora(estacao, de, ate) {
      return db.prepare(`SELECT (utc - 1) / 3600 * 3600 AS hora, AVG(bmp_pressao_hpa) AS p, COUNT(*) AS n FROM leituras
        WHERE estacao = ? AND utc > ? AND utc <= ? AND bmp_pressao_hpa IS NOT NULL AND (COALESCE(estado, 0) & 64) = 0
        GROUP BY hora ORDER BY hora`).all(estacao, de, ate);
    },
    vento(estacao, de, ate) {
      return db.prepare('SELECT biruta_graus AS g, vento_kmh AS v FROM leituras WHERE estacao = ? AND utc > ? AND utc <= ?').all(estacao, de, ate);
    },
    // ---------- pluviometro ----------
    // Grava eventos novos. O mesmo evento chega em varias leituras da estacao: e o mesmo
    // quando tipo, duracao e segundos desde que ligou coincidem e a hora calculada difere
    // em ate 10 s (a hora calculada oscila 1 a 2 s entre leituras).
    gravarEventosChuva(estacao, eventos, agora = Math.floor(Date.now() / 1000)) {
      const existe = db.prepare(`SELECT 1 FROM eventos_chuva WHERE estacao = ? AND tipo = ? AND dur_us = ? AND ligada_s = ?
        AND utc BETWEEN ? AND ? LIMIT 1`);
      const inserirEv = db.prepare('INSERT INTO eventos_chuva (estacao, utc, tipo, dur_us, ligada_s, registrado) VALUES (?, ?, ?, ?, ?, ?)');
      let novos = 0;
      db.exec('BEGIN');
      try {
        for (const e of eventos) {
          if (existe.get(estacao, e.tipo, e.dur_us, e.ligada_s, e.utc - 10, e.utc + 10)) continue;
          inserirEv.run(estacao, e.utc, e.tipo, e.dur_us, e.ligada_s, agora);
          novos++;
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return novos;
    },
    eventosChuva(estacao, limite = 60) {
      return db.prepare('SELECT utc, tipo, dur_us FROM eventos_chuva WHERE estacao = ? ORDER BY utc DESC LIMIT ?').all(estacao, limite);
    },
    resumoEventosChuva(estacao, desde) {
      return db.prepare(`SELECT SUM(tipo = 1) AS validos, SUM(tipo > 1) AS rejeitados, MIN(CASE WHEN tipo = 1 THEN dur_us END) AS dur_min_us,
        MAX(CASE WHEN tipo = 1 THEN dur_us END) AS dur_max_us FROM eventos_chuva WHERE estacao = ? AND utc > ?`).get(estacao, desde);
    },
    // ---------- sessoes ----------
    criarSessao(s) {
      db.prepare('DELETE FROM sessoes WHERE expira <= ?').run(s.criada);
      db.prepare('INSERT INTO sessoes (hash, usuario, criada, expira, visto, ip, agente) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(s.hash, s.usuario, s.criada, s.expira, s.criada, s.ip ?? null, s.agente ?? null);
    },
    sessao(hash, agora) {
      return db.prepare('SELECT * FROM sessoes WHERE hash = ? AND expira > ?').get(hash, agora) || null;
    },
    tocarSessao(hash, agora, expira) {
      db.prepare('UPDATE sessoes SET visto = ?, expira = MAX(expira, ?) WHERE hash = ?').run(agora, expira, hash);
    },
    sessoes(agora) {
      return db.prepare('SELECT * FROM sessoes WHERE expira > ? ORDER BY visto DESC').all(agora);
    },
    apagarSessao(hash) { db.prepare('DELETE FROM sessoes WHERE hash = ?').run(hash); },
    apagarOutrasSessoes(hash) { return Number(db.prepare('DELETE FROM sessoes WHERE hash <> ?').run(hash).changes); },
    // ---------- notificacoes ----------
    salvarInscricaoPush(i) {
      db.prepare(`INSERT INTO push_inscricoes (endpoint, p256dh, auth, usuario, criada, atualizada, prefs, agente) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, usuario = excluded.usuario,
        atualizada = excluded.atualizada, prefs = excluded.prefs, agente = excluded.agente, falhas = 0`)
        .run(i.endpoint, i.p256dh, i.auth, i.usuario, i.agora, i.agora, i.prefs, i.agente || null);
    },
    inscricaoPush(endpoint) { return db.prepare('SELECT * FROM push_inscricoes WHERE endpoint = ?').get(endpoint) || null; },
    inscricoesPush() { return db.prepare('SELECT * FROM push_inscricoes ORDER BY criada').all(); },
    apagarInscricaoPush(endpoint) { db.prepare('DELETE FROM push_inscricoes WHERE endpoint = ?').run(endpoint); },
    // Sucesso zera as falhas; 30 falhas seguidas (servico fora do ar por dias) apagam a inscricao.
    marcarEnvioPush(endpoint, quando, falhou) {
      if (falhou) {
        db.prepare('UPDATE push_inscricoes SET falhas = falhas + 1 WHERE endpoint = ?').run(endpoint);
        db.prepare('DELETE FROM push_inscricoes WHERE endpoint = ? AND falhas >= 30').run(endpoint);
      } else db.prepare('UPDATE push_inscricoes SET ultimo_envio = ?, falhas = 0 WHERE endpoint = ?').run(quando, endpoint);
    },
    // Totais para o painel do servidor.
    contagens() {
      return {
        leituras: db.prepare('SELECT COUNT(*) AS n FROM leituras').get().n,
        previsoes: db.prepare('SELECT COUNT(*) AS n FROM previsoes').get().n,
        estacoes: db.prepare('SELECT COUNT(*) AS n FROM estacoes').get().n,
        primeira_leitura: db.prepare('SELECT MIN(utc) AS t FROM leituras').get().t,
        ultima_previsao: db.prepare('SELECT MAX(obtida) AS t FROM previsoes').get().t,
      };
    },
    fechar() { db.close(); },
  };
}

module.exports = { abrir, CAMPOS };
