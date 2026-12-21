// Estação meteorológica: página pública (resumo) e área privada (dados completos).
// Sem bibliotecas: gráficos em canvas, ícones em SVG. Fala só com este servidor (CSP 'self').
'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const S = { pub: null, logado: false, usuario: null, fuso: -180, aba: 'geral', est: null, histH: 24, diaD: 31, cmpD: 7, ultimaCarga: {} };

  // ---------- formatação ----------
  const fin = v => typeof v === 'number' && Number.isFinite(v);
  const nf = (v, d = 1) => (fin(v) ? v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '--');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const seg = t => (t == null ? null : typeof t === 'number' ? t : Date.parse(t) / 1000);
  // Hora no fuso da estação (não no do aparelho de quem abre a página).
  const local = t => new Date((seg(t) + S.fuso * 60) * 1000);
  const p2 = n => String(n).padStart(2, '0');
  const hhmm = t => { const d = local(t); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
  const ddmm = t => { const d = local(t); return `${p2(d.getUTCDate())}/${p2(d.getUTCMonth() + 1)}`; };
  const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const SEM3 = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const diaLocal = t => Math.floor((seg(t) + S.fuso * 60) / 86400);
  const dataHora = t => (t ? `${ddmm(t)} às ${hhmm(t)}` : '—');
  function duracao(s) {
    s = Math.max(0, Math.round(s));
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.floor(s / 60)} min`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
    return `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`;
  }
  const ha = t => { if (!t) return 'nunca'; const s = Date.now() / 1000 - seg(t); return s < 45 ? 'agora' : 'há ' + duracao(s); };
  const bytes = b => (!fin(b) ? '--' : b < 1024 ** 2 ? nf(b / 1024, 0) + ' kB' : b < 1024 ** 3 ? nf(b / 1024 ** 2, 1) + ' MB' : nf(b / 1024 ** 3, 1) + ' GB');
  const DIRS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  const NOMES_DIR = { N: 'Norte', NE: 'Nordeste', L: 'Leste', SE: 'Sudeste', S: 'Sul', SO: 'Sudoeste', O: 'Oeste', NO: 'Noroeste' };
  const dirDe = g => (fin(g) && g >= 0 ? DIRS[Math.round(g / 45) % 8] : null);
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  // ---------- API ----------
  async function api(u, opt = {}) {
    const r = await fetch(u, { cache: 'no-store', credentials: 'same-origin', ...opt });
    if (r.status === 401 && S.logado && !u.startsWith('/api/entrar')) { sessaoExpirou(); throw new Error('sessão'); }
    let d = null;
    try { d = await r.json(); } catch { /* sem corpo */ }
    if (!r.ok) throw Object.assign(new Error((d && d.erro) || `Erro ${r.status}`), { status: r.status });
    return d;
  }
  const postar = (u, corpo) => api(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });

  // ---------- ícones ----------
  const I = {
    gota: '<path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11Z"/>',
    vento: '<path d="M3 8h11a3 3 0 1 0-3-3"/><path d="M3 12h16a3 3 0 1 1-3 3"/><path d="M3 16h8"/>',
    chuva: '<path d="M4 14a8 8 0 0 1 16 0Z"/><path d="M12 14v5a2 2 0 0 1-4 0"/>',
    pres: '<circle cx="12" cy="13" r="8"/><path d="M12 13l3.5-3.5"/><path d="M12 5V3"/>',
    term: '<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0Z"/>',
    sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    lua: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
    auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor"/>',
    alerta: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    raio: '<path d="M13 2 4 14h7l-1 8 9-12h-7Z"/>',
    floco: '<path d="M12 2v20M4.9 7l14.2 10M4.9 17 19.1 7"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    wifi: '<path d="M2 9a15 15 0 0 1 20 0"/><path d="M5.5 12.5a10 10 0 0 1 13 0"/><path d="M9 16a5 5 0 0 1 6 0"/><path d="M12 20h.01"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    sensor: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="5"/>',
    ajuste: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    servidor: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    banco: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    maquina: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    cadeado: '<rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    nuvem: '<path d="M7 18a5 5 0 1 1 .7-9.9A6.5 6.5 0 0 1 20 10.5 4 4 0 0 1 18 18Z"/>',
    celular: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18h2"/>',
    nascer: '<path d="M12 3v5M5 10.5l1.5 1.5M19 10.5 17.5 12M2 18h20M7 18a5 5 0 0 1 10 0"/>',
  };
  const ic = (n, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true">${I[n]}</svg>`;

  // Ícones do tempo (códigos WMO do Open-Meteo), coloridos.
  const P = {
    sol: '<circle class="sol" cx="32" cy="32" r="11"/><g class="raio-sol">' + [0, 45, 90, 135, 180, 225, 270, 315].map(a => {
      const r = a * Math.PI / 180; return `<line x1="${32 + 17 * Math.cos(r)}" y1="${32 + 17 * Math.sin(r)}" x2="${32 + 22 * Math.cos(r)}" y2="${32 + 22 * Math.sin(r)}"/>`; }).join('') + '</g>',
    solP: '<circle class="sol" cx="40" cy="22" r="9"/><g class="raio-sol">' + [-90, -45, 0, 45, -135].map(a => {
      const r = a * Math.PI / 180; return `<line x1="${40 + 13 * Math.cos(r)}" y1="${22 + 13 * Math.sin(r)}" x2="${40 + 17 * Math.cos(r)}" y2="${22 + 17 * Math.sin(r)}"/>`; }).join('') + '</g>',
    lua: '<path class="lua" d="M40 12a14 14 0 1 0 12 21A12 12 0 0 1 40 12Z"/>',
    luaP: '<path class="lua" d="M42 10a10 10 0 1 0 9 15 8.5 8.5 0 0 1-9-15Z"/>',
    nuvem: '<path class="nuvem" d="M19 50a10 10 0 0 1-.8-20 13.5 13.5 0 0 1 26 2.2A9 9 0 0 1 45 50Z"/>',
    nuvemEsc: '<path class="nuvem-esc" d="M19 44a10 10 0 0 1-.8-20 13.5 13.5 0 0 1 26 2.2A9 9 0 0 1 45 44Z"/>',
    gotas: '<g class="gota"><line x1="24" y1="49" x2="21" y2="56"/><line x1="33" y1="49" x2="30" y2="56"/><line x1="42" y1="49" x2="39" y2="56"/></g>',
    garoa: '<g class="gota"><line x1="25" y1="50" x2="24" y2="53"/><line x1="33" y1="50" x2="32" y2="53"/><line x1="41" y1="50" x2="40" y2="53"/></g>',
    raio: '<path class="raio" d="M34 42 26 54h6l-2 8 9-12h-6l3-8Z"/>',
    nevoa: '<g class="nevoa"><line x1="14" y1="54" x2="50" y2="54"/><line x1="18" y1="59" x2="46" y2="59"/></g>',
  };
  function wx(codigo, dia = true, cls = 'wx') {
    const c = Number(codigo);
    let d;
    if (c === 0) d = dia ? P.sol : P.lua;
    else if (c === 1 || c === 2) d = (dia ? P.solP : P.luaP) + P.nuvem;
    else if (c === 3) d = P.nuvem;
    else if (c === 45 || c === 48) d = P.nuvem + P.nevoa;
    else if (c >= 51 && c <= 57) d = P.nuvemEsc + P.garoa;
    else if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) d = P.nuvemEsc + P.gotas;
    else if (c >= 95) d = P.nuvemEsc + P.raio;
    else if (c >= 71 && c <= 86) d = P.nuvem + P.garoa;
    else d = P.nuvem;
    return `<svg viewBox="0 0 64 64" class="${cls}" aria-hidden="true">${d}</svg>`;
  }
  function condicao(c) {
    c = Number(c);
    if (c === 0) return 'Céu limpo';
    if (c === 1) return 'Poucas nuvens';
    if (c === 2) return 'Parcialmente nublado';
    if (c === 3) return 'Nublado';
    if (c === 45 || c === 48) return 'Neblina';
    if (c >= 51 && c <= 57) return 'Garoa';
    if (c >= 61 && c <= 65) return c === 65 ? 'Chuva forte' : c === 63 ? 'Chuva' : 'Chuva fraca';
    if (c === 66 || c === 67) return 'Chuva congelante';
    if (c >= 80 && c <= 82) return c === 82 ? 'Pancadas fortes' : 'Pancadas de chuva';
    if (c >= 95) return 'Trovoadas';
    if (c >= 71 && c <= 86) return 'Neve';
    return '—';
  }
  const ehChuva = c => (c >= 51 && c <= 67) || (c >= 80 && c <= 82);

  // ---------- tema ----------
  const TEMAS = ['auto', 'claro', 'escuro'];
  const NOME_TEMA = { auto: 'Tema automático', claro: 'Tema claro', escuro: 'Tema escuro' };
  const guardado = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { return null; } };
  const escuroSistema = matchMedia('(prefers-color-scheme: dark)');
  function aplicarTema() {
    const t = guardado('tema') || 'auto';
    const escuro = t === 'escuro' || (t === 'auto' && escuroSistema.matches);
    document.documentElement.dataset.tema = escuro ? 'escuro' : 'claro';
    $('btema').innerHTML = ic(t === 'auto' ? 'auto' : t === 'escuro' ? 'lua' : 'sol');
    $('btema').title = $('btema').ariaLabel = NOME_TEMA[t] + ' (clique para trocar)';
    redesenharTodos();
  }
  $('btema').onclick = () => { const t = guardado('tema') || 'auto'; guardado('tema', TEMAS[(TEMAS.indexOf(t) + 1) % 3]); aplicarTema(); };
  escuroSistema.addEventListener('change', aplicarTema);

  // ---------- gráficos (canvas) ----------
  const graficos = new Set();
  const obs = new ResizeObserver(es => es.forEach(e => desenhar(e.target)));
  function redesenharTodos() { graficos.forEach(g => desenhar(g)); }

  function passosX(span, largura) {
    const H = 3600, D = 86400;
    const op = [H, 3 * H, 6 * H, 12 * H, D, 2 * D, 7 * D, 14 * D, 30 * D, 61 * D, 91 * D];
    const max = Math.max(2, Math.floor(largura / 74));
    return op.find(p => span / p <= max) || op[op.length - 1];
  }
  function bons(min, max, n = 4) {
    if (min === max) { min -= 1; max += 1; }
    const bruto = (max - min) / n, mag = 10 ** Math.floor(Math.log10(bruto));
    const passo = [1, 2, 2.5, 5, 10].map(m => m * mag).find(p => bruto <= p);
    const ini = Math.floor(min / passo) * passo, fim = Math.ceil(max / passo) * passo;
    const out = [];
    for (let v = ini; v <= fim + passo / 2; v += passo) out.push(+v.toFixed(10));
    return { ticks: out, min: ini, max: fim, passo };
  }

  // cfg: { series: [{ nome, cor (var CSS), pts: [[t, v]], tipo: 'linha'|'barra', tracejado, area, faixa: [[t, a, b]] }],
  //        unid, casas, zero (eixo a partir de 0), barraS (largura da barra em s), vazio }
  function grafico(el, cfg) {
    el._cfg = cfg;
    if (!el._cv) {
      el._cv = document.createElement('canvas');
      el.appendChild(el._cv);
      obs.observe(el);
      graficos.add(el);
      el.addEventListener('pointermove', e => { el._hx = e.clientX - el.getBoundingClientRect().left; desenhar(el); dicaGrafico(el, e); });
      el.addEventListener('pointerleave', () => { el._hx = null; desenhar(el); $('dica').hidden = true; });
    }
    desenhar(el);
  }

  function desenhar(el) {
    const cfg = el._cfg, cv = el._cv;
    if (!cfg || !cv) return;
    const W = el.clientWidth, H = el.clientHeight;
    if (!W || !H) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    let vz = el.querySelector('.vazio');
    const todos = [];
    cfg.series.forEach(s => { s.pts.forEach(p => { if (fin(p[1])) todos.push(p); }); (s.faixa || []).forEach(f => { if (fin(f[1]) && fin(f[2])) todos.push([f[0], f[1]], [f[0], f[2]]); }); });
    if (!todos.length) {
      if (!vz) { vz = document.createElement('div'); vz.className = 'vazio'; el.appendChild(vz); }
      vz.textContent = cfg.vazio || 'Sem dados no período.';
      el._geo = null;
      return;
    }
    if (vz) vz.remove();
    const ts = [...new Set(cfg.series.flatMap(s => s.pts.map(p => p[0])))].sort((a, b) => a - b);
    const meia = cfg.barraS ? cfg.barraS / 2 : 0;
    const t0 = (cfg.t0 ?? ts[0]) - meia, t1 = (cfg.t1 ?? ts[ts.length - 1]) + meia;
    let vmin = Math.min(...todos.map(p => p[1])), vmax = Math.max(...todos.map(p => p[1]));
    if (cfg.zero) vmin = Math.min(0, vmin);
    if (cfg.zero && vmax <= 0) vmax = 1;
    const pad = (vmax - vmin) * 0.08 || 1;
    const y = bons(cfg.zero ? vmin : vmin - pad, vmax + pad, H < 210 ? 3 : 4);
    g.font = '11.5px ui-sans-serif, system-ui, "Segoe UI", sans-serif';
    const casas = cfg.casasEixo ?? (y.passo < 1 ? 1 : 0);
    const larguraRot = Math.max(...y.ticks.map(v => g.measureText(nf(v, casas)).width));
    const m = { e: Math.ceil(larguraRot) + 12, d: 8, t: 8, b: 24 };
    const pw = W - m.e - m.d, ph = H - m.t - m.b;
    const X = t => m.e + ((t - t0) / (t1 - t0 || 1)) * pw;
    const Y = v => m.t + ph - ((v - y.min) / (y.max - y.min || 1)) * ph;
    el._geo = { X, Y, t0, t1, m, pw, ph, ts };

    // grade e eixos
    g.strokeStyle = css('--grade'); g.lineWidth = 1; g.fillStyle = css('--eixo'); g.textAlign = 'right'; g.textBaseline = 'middle';
    y.ticks.forEach(v => { const yy = Math.round(Y(v)) + .5; g.beginPath(); g.moveTo(m.e, yy); g.lineTo(W - m.d, yy); g.stroke(); g.fillText(nf(v, casas), m.e - 8, yy); });
    const passo = passosX(t1 - t0, pw), f = S.fuso * 60;
    g.textAlign = 'center'; g.textBaseline = 'top';
    let ultimoX = -99;
    for (let t = Math.ceil((t0 + f) / passo) * passo - f; t <= t1; t += passo) {
      const x = X(t);
      if (x < m.e + 14 || x > W - m.d - 14 || x - ultimoX < 50) continue;
      const meiaNoite = ((t + f) % 86400) === 0;
      const txt = passo >= 86400 ? ddmm(t) : meiaNoite ? ddmm(t) : hhmm(t);
      g.fillText(txt, x, H - m.b + 7);
      ultimoX = x;
    }

    // séries
    const barras = cfg.series.filter(s => s.tipo === 'barra');
    cfg.series.forEach(s => {
      const cor = css(s.cor) || s.cor;
      if (s.faixa) {
        g.fillStyle = cor; g.globalAlpha = .14; g.beginPath();
        const fx = s.faixa.filter(p => fin(p[1]) && fin(p[2]));
        fx.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[2])) : g.moveTo(X(p[0]), Y(p[2]))));
        fx.slice().reverse().forEach(p => g.lineTo(X(p[0]), Y(p[1])));
        g.closePath(); g.fill(); g.globalAlpha = 1;
      }
      if (s.tipo === 'barra') {
        const k = barras.indexOf(s), n = barras.length;
        const larg = Math.max(2, (cfg.barraS / (t1 - t0)) * pw * 0.72);
        const lb = Math.max(1.5, larg / n - (n > 1 ? 2 : 0));
        if (s.suave) {
          const gr = g.createLinearGradient(0, m.t, 0, m.t + ph);
          gr.addColorStop(0, cor); gr.addColorStop(1, cor + '8c');
          g.fillStyle = gr;
        } else g.fillStyle = cor;
        if (cfg.recortar) { g.save(); g.beginPath(); g.rect(m.e, m.t, pw, ph); g.clip(); }
        s.pts.forEach(([t, v]) => {
          if (!fin(v) || v <= 0) return;
          const x = X(t) - larg / 2 + k * (lb + (n > 1 ? 2 : 0));
          const y0 = Y(Math.max(0, y.min)), y1 = Y(v), h = Math.max(1.5, y0 - y1), r = Math.min(4, lb / 2, h);
          g.beginPath(); g.roundRect ? g.roundRect(x, y0 - h, lb, h, [r, r, 0, 0]) : g.rect(x, y0 - h, lb, h); g.fill();
        });
        if (cfg.recortar) g.restore();
        return;
      }
      if (s.tipo === 'nada') return;
      // linha: quebra onde falta dado ou há buraco maior que 3 passos
      const pts = s.pts;
      const lacuna = cfg.lacunaS || Infinity;
      g.strokeStyle = cor; g.lineWidth = 2; g.setLineDash(s.tracejado ? [5, 4] : []);
      const caminhos = [];
      let atual = [];
      pts.forEach((p, i) => {
        if (!fin(p[1]) || (i && p[0] - pts[i - 1][0] > lacuna)) { if (atual.length) caminhos.push(atual); atual = []; }
        if (fin(p[1])) atual.push(p);
      });
      if (atual.length) caminhos.push(atual);
      caminhos.forEach(c => {
        if (s.area && c.length > 1) {
          const gr = g.createLinearGradient(0, m.t, 0, m.t + ph);
          gr.addColorStop(0, cor + '33'); gr.addColorStop(1, cor + '00');
          g.fillStyle = gr; g.beginPath();
          c.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
          g.lineTo(X(c[c.length - 1][0]), m.t + ph); g.lineTo(X(c[0][0]), m.t + ph); g.closePath(); g.fill();
        }
        g.beginPath();
        c.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
        if (c.length === 1) { g.arc(X(c[0][0]), Y(c[0][1]), 2.5, 0, 7); g.fillStyle = cor; g.fill(); }
        g.stroke();
      });
      g.setLineDash([]);
    });

    // cruz de leitura
    if (el._hx != null) {
      const t = tMaisProximo(el, el._hx);
      if (t != null) {
        const x = Math.round(X(t)) + .5;
        g.strokeStyle = css('--eixo'); g.lineWidth = 1; g.setLineDash([3, 3]);
        g.beginPath(); g.moveTo(x, m.t); g.lineTo(x, m.t + ph); g.stroke(); g.setLineDash([]);
        cfg.series.forEach(s => {
          if (s.tipo === 'barra' || s.tipo === 'nada') return;
          const p = s.pts.find(q => q[0] === t);
          if (!p || !fin(p[1])) return;
          g.fillStyle = css('--cartao'); g.beginPath(); g.arc(X(t), Y(p[1]), 5.5, 0, 7); g.fill();
          g.fillStyle = css(s.cor) || s.cor; g.beginPath(); g.arc(X(t), Y(p[1]), 3.5, 0, 7); g.fill();
        });
      }
    }
  }

  function tMaisProximo(el, x) {
    const geo = el._geo;
    if (!geo) return null;
    const alvo = geo.t0 + ((x - geo.m.e) / geo.pw) * (geo.t1 - geo.t0);
    let melhor = null, dist = Infinity;
    for (const t of geo.ts) { const d = Math.abs(t - alvo); if (d < dist) { dist = d; melhor = t; } }
    return melhor;
  }

  function dicaGrafico(el, e) {
    const cfg = el._cfg, d = $('dica');
    const t = tMaisProximo(el, el._hx);
    if (t == null) { d.hidden = true; return; }
    const titulo = cfg.tituloDica ? cfg.tituloDica(t) : dataHora(t);
    const linhas = cfg.series.map(s => {
      const p = s.pts.find(q => q[0] === t);
      const fx = s.faixa && s.faixa.find(q => q[0] === t);
      const val = p && fin(p[1]) ? nf(p[1], s.casas ?? cfg.casas ?? 1) + ' ' + (s.unid ?? cfg.unid ?? '') : '—';
      const extra = fx && fin(fx[1]) ? ` <span class="nota">(${nf(fx[1], 1)} a ${nf(fx[2], 1)})</span>` : '';
      return `<div class="dica-l"><span><i style="background:${css(s.cor) || s.cor}"></i>${esc(s.nome)}</span><b>${val}${extra}</b></div>`;
    }).join('');
    d.innerHTML = `<div class="dica-t">${esc(titulo)}</div>${linhas}`;
    d.hidden = false;
    const r = d.getBoundingClientRect();
    let x = e.clientX + 16, yy = e.clientY + 16;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 16;
    if (yy + r.height > innerHeight - 8) yy = e.clientY - r.height - 16;
    d.style.left = Math.max(8, x) + 'px'; d.style.top = Math.max(8, yy) + 'px';
  }
  const legenda = (id, itens) => { const el = $(id); if (el) el.innerHTML = itens.map(([n, cor, tipo]) => `<span style="color:${css(cor)}"><i class="${tipo || ''}"></i><span style="color:var(--texto-2)">${esc(n)}</span></span>`).join(''); };

  // ---------- estado no topo ----------
  function mostrarEstado(e) {
    const el = $('estado'), txt = $('estado-txt');
    el.classList.remove('ok', 'aviso', 'erro');
    if (!e) { el.classList.add('erro'); txt.textContent = 'Sem dados da estação'; return; }
    const atraso = Date.now() / 1000 - seg(e.ultimo_contato);
    if (atraso < 600) { el.classList.add('ok'); txt.textContent = 'Ao vivo · ' + hhmm(e.utc); }
    else { el.classList.add(atraso < 3600 ? 'aviso' : 'erro'); txt.textContent = 'Sem dados ' + ha(e.ultimo_contato); }
  }

  // ---------- visão geral (pública) ----------
  function renderHero(pub) {
    const e = pub.estacao, p = pub.previsao, pa = p && p.atual;
    const dia = pa ? pa.dia !== false : (local(Date.now() / 1000).getUTCHours() >= 6 && local(Date.now() / 1000).getUTCHours() < 18);
    let cod = pa ? pa.codigo : (e ? 2 : 3);
    if (e && e.chovendo && !ehChuva(cod) && cod < 95) cod = 61;
    const classe = cod >= 95 ? 'tempestade' : ehChuva(cod) ? 'chuva' : !dia ? 'noite' : (cod === 3 || cod === 45 || cod === 48) ? 'nublado' : '';
    const h = $('hero');
    h.className = 'hero ' + classe;
    const temp = e && fin(e.temp_c) ? e.temp_c : pa ? pa.temp_c : null;
    const doModelo = !(e && fin(e.temp_c));
    const pres = e && fin(e.pressao_mar_hpa) ? e.pressao_mar_hpa : pa && fin(pa.pressao_mar_hpa) ? pa.pressao_mar_hpa : null;
    const presModelo = !(e && fin(e.pressao_mar_hpa));
    const seta = e && fin(e.direcao_graus) ? `<svg class="seta-vento" viewBox="0 0 24 24" style="transform:rotate(${(e.direcao_graus + 180) % 360}deg)" aria-hidden="true"><path d="M12 3v18M6 9l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>` : '';
    const sup = e ? (Date.now() / 1000 - seg(e.ultimo_contato) < 600 ? `Medido pela estação · ${hhmm(e.utc)}` : `Estação sem dados ${ha(e.ultimo_contato)}`) : 'Estação sem dados · valores do modelo';
    const det = [];
    if (e && fin(e.sensacao_c) && Math.abs(e.sensacao_c - e.temp_c) >= 1) det.push(`Sensação ${nf(e.sensacao_c, 0)}°`);
    if (e && fin(e.temp_max_hoje_c)) det.push(`Máx. ${nf(e.temp_max_hoje_c, 0)}° · Mín. ${nf(e.temp_min_hoje_c, 0)}°`);
    else if (p && p.dias && p.dias[0]) det.push(`Máx. ${nf(p.dias[0].tmax_c, 0)}° · Mín. ${nf(p.dias[0].tmin_c, 0)}°`);
    const chuvaSub = e ? (e.chovendo ? `Chovendo · ${nf(e.intensidade_mm_h, 1)} mm/h` : fin(e.chuva_1h_mm) && e.chuva_1h_mm > 0 ? `${nf(e.chuva_1h_mm, 1)} mm na última hora` : 'Sem chuva agora') : '';
    h.innerHTML = `
      <div class="hero-esq">
        <div class="hero-sup">${esc(sup)}</div>
        <div class="hero-principal">
          ${wx(cod, dia, 'wx hero-ic')}
          <div class="hero-temp">${fin(temp) ? nf(temp, 1) : '--'}<sup>°C</sup></div>
        </div>
        <div class="hero-cond">${esc(e && e.chovendo ? 'Chovendo agora' : condicao(cod))} ${doModelo && fin(temp) ? '<span class="tag modelo">modelo</span>' : ''}</div>
        <div class="hero-det">${det.map(esc).map(x => `<span>${x}</span>`).join('')}</div>
      </div>
      <div class="hero-tiles">
        <div class="tile"><div class="tile-r">${ic('gota')}Umidade</div><div class="tile-v">${e ? nf(e.umid_pct, 0) : '--'}<small>%</small></div><div class="tile-s">${e && fin(e.ponto_orvalho_c) ? `Orvalho ${nf(e.ponto_orvalho_c, 1)}°` : '&nbsp;'}</div></div>
        <div class="tile"><div class="tile-r">${ic('vento')}Vento</div><div class="tile-v">${e ? nf(e.vento_kmh, 0) : '--'}<small>km/h</small>${seta}</div><div class="tile-s">${e ? `${e.direcao ? 'De ' + (NOMES_DIR[e.direcao] || e.direcao).toLowerCase() + ' · ' : ''}máx. ${nf(e.vento_max_1h_kmh, 0)} em 1 h` : '&nbsp;'}</div></div>
        <div class="tile"><div class="tile-r">${ic('chuva')}Chuva hoje</div><div class="tile-v">${e ? nf(e.chuva_hoje_mm, 1) : '--'}<small>mm</small></div><div class="tile-s">${esc(chuvaSub) || '&nbsp;'}</div></div>
        <div class="tile"><div class="tile-r">${ic('pres')}Pressão</div><div class="tile-v">${fin(pres) ? nf(pres, 0) : '--'}<small>hPa</small></div><div class="tile-s">${presModelo && fin(pres) ? 'Nível do mar · <span class="tag modelo">modelo</span>' : 'Nível do mar'}</div></div>
      </div>`;
  }

  function alertasPublicos(pub) {
    const out = [], e = pub.estacao, p = pub.previsao;
    const agora = Date.now() / 1000;
    if (e && agora - seg(e.ultimo_contato) > 900) out.push(['aviso', 'alerta', 'Estação sem enviar dados', `Última leitura ${ha(e.ultimo_contato)}. Os valores podem estar desatualizados.`]);
    if (e && e.chovendo) out.push(['info', 'chuva', 'Chovendo agora', `${nf(e.intensidade_mm_h, 1)} mm/h · ${nf(e.chuva_hoje_mm, 1)} mm hoje.`]);
    // Sinais de mudança do tempo calculados pelo servidor com as medidas da estação.
    const FONTE = { 'estação': 'Sinal medido pela estação', 'estação e modelo': 'Sinal da estação, confirmado pelo modelo', modelo: 'Previsão do modelo' };
    // Avisos oficiais do INMET que cobrem a estação.
    for (const a of (pub.inmet && pub.inmet.avisos) || []) out.push([a.nivel >= 7 ? 'perigo' : a.ativo ? 'aviso' : 'info', a.icone, `INMET: ${a.evento} (${a.severidade})`,
      `${a.quando}. ${a.riscos}${a.nivel >= 7 ? ' Emergência: Defesa Civil 199, Bombeiros 193.' : ''}`]);
    for (const s of pub.sinais || []) out.push([s.nivel, s.icone, s.titulo, `${s.texto} ${FONTE[s.fonte] || ''}.`.trim()]);
    if (p) {
      const prox = (p.horas || []).filter(h => h.t <= agora + 12 * 3600);
      const trov = prox.find(h => h.codigo >= 95);
      if (trov) out.push(['perigo', 'raio', 'Trovoadas previstas', `A partir das ${hhmm(trov.t)}, segundo o modelo.`]);
      const raj = prox.reduce((m, h) => (fin(h.rajada_kmh) && h.rajada_kmh > (m ? m.rajada_kmh : 0) ? h : m), null);
      if (raj && raj.rajada_kmh >= 50) out.push(['aviso', 'vento', 'Rajadas fortes', `Até ${nf(raj.rajada_kmh, 0)} km/h por volta das ${hhmm(raj.t)}.`]);
      (p.dias || []).slice(0, 2).forEach((d, i) => {
        const quando = i ? 'amanhã' : 'hoje';
        if (fin(d.chuva_mm) && d.chuva_mm >= 20 && d.prob_chuva_pct >= 60) out.push(['aviso', 'chuva', `Chuva forte prevista para ${quando}`, `Até ${nf(d.chuva_mm, 0)} mm, com ${d.prob_chuva_pct}% de chance.${d.combinada ? ` ${d.combinada.com_10mm} de ${d.combinada.modelos} modelos preveem 10 mm ou mais.` : ''}`]);
        if (d.geada) out.push([d.geada === 'alto' ? 'perigo' : 'aviso', 'floco', `Risco ${d.geada} de geada ${quando}`, `Mínima prevista de ${nf(d.tmin_c, 1)} °C.`]);
        if (fin(d.tmax_c) && d.tmax_c >= 34) out.push(['aviso', 'term', `Calor forte ${quando}`, `Máxima prevista de ${nf(d.tmax_c, 0)} °C.`]);
      });
      const uv = p.dias && p.dias[0] && p.dias[0].uv_max;
      if (fin(uv) && uv >= 8 && local(agora).getUTCHours() < 15) out.push(['info', 'sol', 'Índice UV muito alto hoje', `Máximo de ${nf(uv, 0)}: proteja-se entre 10 h e 16 h.`]);
    }
    return out;
  }
  function renderAlertas(id, lista) {
    $(id).innerHTML = lista.map(([tipo, icone, tit, txt]) =>
      `<div class="alerta ${tipo}"><div class="alerta-ic">${ic(icone)}</div><div><div class="alerta-tit">${esc(tit)}</div><div class="alerta-txt">${esc(txt)}</div></div></div>`).join('');
  }

  // Chuva do dia: mediana dos modelos; o modelo europeu entra como "até" quando prevê bem mais.
  // Faixa de chuva do dia: da mediana dos modelos ate o modelo europeu, quando ele preve mais.
  function chuvaDia(d) {
    const c = d.combinada, lo = c ? c.chuva_mm : d.chuva_mm;
    if (!fin(lo)) return { txt: '—', curto: '' };
    const hi = c && fin(c.europeu_mm) && c.europeu_mm > lo ? c.europeu_mm : lo;
    const a = Math.round(lo), b = Math.round(hi), cd = v => nf(v, v < 10 ? 1 : 0);
    let curto = a === b ? (b === 0 ? (hi > 0 ? 'menos de 1 mm' : '0 mm') : b + ' mm') : `${a}–${b} mm`;
    if (hi === 0 && !(d.prob_chuva_pct >= 10)) curto = '';
    return { txt: `${cd(lo)} mm${hi >= lo + 0.5 ? ` (pode chegar a ${cd(hi)})` : ''}`, curto: curto.replace('menos de 1 mm', '< 1 mm'),
      dica: c ? `${c.com_chuva} de ${c.modelos} modelos preveem chuva` : '' };
  }
  const DET = { aberto: null, cache: new Map() };
  const setaVento = g => (fin(g) ? `<svg class="seta-mini" viewBox="0 0 24 24" style="transform:rotate(${(g + 180) % 360}deg)" aria-hidden="true"><path d="M12 3v18M6 9l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>` : '');
  // Detalhe de um dia: resumo e previsao hora a hora (busca so quando abre).
  async function abrirDia(li, d, k) {
    const det = li.querySelector('.dia-det');
    const fechar = DET.aberto === d.t;
    document.querySelectorAll('.dia[aria-expanded="true"]').forEach(x => { x.setAttribute('aria-expanded', 'false'); x.querySelector('.dia-det').hidden = true; });
    DET.aberto = fechar ? null : d.t;
    if (fechar) return;
    li.setAttribute('aria-expanded', 'true'); det.hidden = false;
    const ch = chuvaDia(d), c = d.combinada;
    const resumo = [
      [ic('chuva'), 'Chuva', `${ch.txt}${fin(d.prob_chuva_pct) ? ` · ${d.prob_chuva_pct}%` : ''}`],
      c ? [ic('nuvem'), 'Modelos com chuva', `${c.com_chuva} de ${c.modelos}${c.com_10mm ? ` (${c.com_10mm} com 10 mm ou mais)` : ''}`] : null,
      [ic('vento'), 'Vento', `até ${nf(d.vento_max_kmh, 0)} km/h${fin(d.rajada_max_kmh) ? `, rajadas de ${nf(d.rajada_max_kmh, 0)}` : ''}${fin(d.direcao_graus) ? `, de ${(NOMES_DIR[DIRS[Math.round(d.direcao_graus / 45) % 8]] || '').toLowerCase()}` : ''}`],
      fin(d.uv_max) ? [ic('sol'), 'Índice UV máximo', nf(d.uv_max, 0)] : null,
      fin(d.nascer) && fin(d.por) ? [ic('nascer'), 'Sol', `${hhmm(d.nascer)} às ${hhmm(d.por)}`] : null,
    ].filter(Boolean).map(([i, a, b]) => `<div class="linha-kv"><span>${i}${a}</span><b>${b}</b></div>`).join('');
    const aviso = k >= 7 ? '<p class="nota">Previsão de longo prazo: costuma mudar bastante até o dia.</p>' : '';
    det.innerHTML = `<div class="det-lista">${resumo}</div>${aviso}<div class="det-horas" role="status">Carregando as horas…</div>`;
    try {
      if (!DET.cache.has(d.t)) DET.cache.set(d.t, (await api('/api/publico/dia?t=' + d.t)).horas || []);
      if (DET.aberto !== d.t) return;
      const hs = DET.cache.get(d.t), agora = Date.now() / 1000;
      det.querySelector('.det-horas').outerHTML = hs.length ? `<div class="horas det-horas" tabindex="0" aria-label="Previsão hora a hora">${hs.filter(h => h.t + 3600 > agora).map(h => {
        const mm = fin(h.chuva_comb_mm) ? h.chuva_comb_mm : h.chuva_mm;
        return `<div class="hora">
          <span class="hora-h">${hhmm(h.t).slice(0, 2)} h</span>${wx(h.codigo, h.dia)}
          <span class="hora-t">${nf(h.temp_c, 0)}°</span>
          <span class="hora-p">${fin(h.prob_chuva_pct) && h.prob_chuva_pct >= 10 ? h.prob_chuva_pct + '%' : ''}</span>
          <span class="hora-mm">${fin(mm) && mm >= 0.1 ? nf(mm, 1) + ' mm' : ''}</span>
          <span class="hora-v">${setaVento(h.direcao_graus)}${nf(h.vento_kmh, 0)}</span>
        </div>`; }).join('')}</div><p class="nota det-leg">Por hora: chance e chuva prevista; vento em km/h, a seta aponta para onde ele vai.</p>` : '<p class="nota det-horas">Sem detalhe por hora para este dia.</p>';
      const faixa = det.querySelector('.horas');
      if (faixa && DET.rolagem) { faixa.scrollLeft = DET.rolagem; DET.rolagem = 0; }
    } catch { const x = det.querySelector('.det-horas'); if (x) x.textContent = 'Não foi possível carregar as horas.'; }
  }
  function renderPrevisao(pub) {
    const p = pub.previsao;
    $('bloco-horas').hidden = $('bloco-dias').hidden = $('bloco-sol').hidden = !p;
    if (!p) return;
    $('fonte-prev').innerHTML = `Previsão ${esc(p.fonte || 'do modelo')} · atualizada ${esc(ha(p.obtida))}${p.desatualizada ? ' (sem atualização recente)' : ''}`;
    $('horas').innerHTML = p.horas.slice(0, 25).map((h, i) => `
      <div class="hora${i === 0 ? ' agora' : ''}">
        <span class="hora-h">${i === 0 ? 'Agora' : hhmm(h.t).slice(0, 2) + ' h'}</span>
        ${wx(h.codigo, h.dia)}
        <span class="hora-t">${nf(h.temp_c, 0)}°</span>
        <span class="hora-p">${fin(h.prob_chuva_pct) && h.prob_chuva_pct >= 10 ? h.prob_chuva_pct + '%' : ''}</span>
      </div>`).join('');
    const dias = p.dias || [];
    const comb = dias.find(d => d.combinada);
    $('nota-dias').textContent = `toque num dia para detalhes${comb ? ' · chuva: mediana dos modelos' : ''}`;
    if (DET.obtida !== p.obtida) { DET.cache.clear(); DET.obtida = p.obtida; }
    const rolagem = document.querySelector('.dia-det .horas');
    DET.rolagem = rolagem ? rolagem.scrollLeft : 0;
    const lo = Math.min(...dias.map(d => d.tmin_c).filter(fin)), hi = Math.max(...dias.map(d => d.tmax_c).filter(fin));
    const hoje = diaLocal(Date.now() / 1000);
    $('dias').innerHTML = dias.map(d => {
      const dl = diaLocal(d.t + 12 * 3600), n = dl === hoje ? 'Hoje' : dl === hoje + 1 ? 'Amanhã' : SEM3[local(d.t + 12 * 3600).getUTCDay()];
      const a = ((d.tmin_c - lo) / (hi - lo || 1)) * 100, b = ((d.tmax_c - lo) / (hi - lo || 1)) * 100;
      return `<li class="dia" tabindex="0" role="button" aria-expanded="${DET.aberto === d.t}">
        <span class="dia-n">${n}<small>${ddmm(d.t + 12 * 3600)}</small></span>
        ${wx(d.codigo, true)}
        <span class="dia-chuva"${chuvaDia(d).dica ? ` title="${chuvaDia(d).dica}"` : ''}>${fin(d.prob_chuva_pct) && d.prob_chuva_pct >= 10 ? d.prob_chuva_pct + '%' : ''}<small>${chuvaDia(d).curto}</small></span>
        <span class="faixa"><span class="min">${nf(d.tmin_c, 0)}°</span><span class="faixa-trilho"><span class="faixa-barra" style="left:${a}%;right:${100 - b}%"></span></span><span class="max">${nf(d.tmax_c, 0)}°</span></span>
        <div class="dia-det" hidden></div>
      </li>`;
    }).join('');
    [...$('dias').children].forEach((li, k) => {
      const abrir = ev => { if (ev.target.closest('.dia-det')) return; abrirDia(li, dias[k], k); };
      li.onclick = abrir;
      li.onkeydown = ev => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === li) { ev.preventDefault(); abrir(ev); } };
      if (DET.aberto === dias[k].t) { DET.aberto = null; abrirDia(li, dias[k], k); }
    });
    // Hoje: sol, UV, vento previsto
    const d0 = dias[0];
    if (d0) {
      const agora = Date.now() / 1000, frac = fin(d0.nascer) && fin(d0.por) ? Math.min(1, Math.max(0, (agora - d0.nascer) / (d0.por - d0.nascer))) : null;
      const ang = frac == null ? null : Math.PI * (1 - frac), sx = 100 + 80 * Math.cos(ang ?? 0), sy = 92 - 70 * Math.sin(ang ?? 0);
      $('hoje').innerHTML = `
        <svg class="sol-arco" viewBox="0 0 200 104" aria-hidden="true">
          <path d="M20 92a80 70 0 0 1 160 0" fill="none" stroke="var(--linha-forte)" stroke-width="2" stroke-dasharray="4 5"/>
          <line x1="8" y1="92" x2="192" y2="92" stroke="var(--linha)" stroke-width="1.5"/>
          ${frac != null && frac > 0 && frac < 1 ? `<circle cx="${sx}" cy="${sy}" r="8" fill="#fbbf24"/>` : ''}
        </svg>
        <div class="hoje-lista">
          <div class="linha-kv"><span>${ic('nascer')}Nascer do sol</span><b>${fin(d0.nascer) ? hhmm(d0.nascer) : '—'}</b></div>
          <div class="linha-kv"><span>${ic('lua')}Pôr do sol</span><b>${fin(d0.por) ? hhmm(d0.por) : '—'}</b></div>
          <div class="linha-kv"><span>${ic('sol')}Índice UV máximo</span><b>${fin(d0.uv_max) ? nf(d0.uv_max, 0) : '—'}</b></div>
          <div class="linha-kv"><span>${ic('vento')}Rajada prevista</span><b>${fin(d0.rajada_max_kmh) ? nf(d0.rajada_max_kmh, 0) + ' km/h' : '—'}</b></div>
          <div class="linha-kv"><span>${ic('chuva')}Chuva prevista</span><b>${chuvaDia(d0).txt}${fin(d0.prob_chuva_pct) ? ` · ${d0.prob_chuva_pct}%` : ''}</b></div>
          ${d0.combinada ? `<div class="linha-kv"><span>${ic('nuvem')}Modelos que preveem chuva</span><b>${d0.combinada.com_chuva} de ${d0.combinada.modelos}</b></div>` : ''}
        </div>`;
    }
  }

  async function carregarPublico() {
    try {
      const pub = await api('/api/publico');
      S.pub = pub; S.fuso = pub.fuso_min ?? -180;
      $('nome').textContent = pub.nome || 'Estação Meteorológica';
      $('local').textContent = pub.local || (pub.estacao && fin(pub.estacao.altitude_m) ? `${nf(pub.estacao.altitude_m, 0)} m de altitude` : '');
      document.title = pub.nome || 'Estação Meteorológica';
      mostrarEstado(pub.estacao);
      renderHero(pub);
      renderAlertas('alertas', alertasPublicos(pub));
      renderPrevisao(pub);
      $('rodape-hora').textContent = 'Atualizado às ' + hhmm(Date.now() / 1000);
      S.ultimaCarga.pub = Date.now();
    } catch (e) {
      if (!S.pub) $('hero').innerHTML = '<div class="carregando">Não foi possível falar com o servidor. Tentando de novo…</div>';
      $('estado').className = 'estado erro'; $('estado-txt').textContent = 'Servidor fora do ar';
    }
  }

  // ---------- visão geral (privada) ----------
  async function estacaoId() {
    if (S.est) return S.est;
    const l = await api('/api/estacoes');
    const e = l.filter(x => x.ultimo_contato).sort((a, b) => b.ultimo_contato.localeCompare(a.ultimo_contato))[0] || l[0];
    S.est = e ? e.id : null;
    return S.est;
  }
  const grupoPts = (gr, f) => gr.map(x => [seg(x.inicio) + (seg(x.fim) - seg(x.inicio)) / 2, f(x)]);

  // Chuva somada em blocos legiveis (1 h em 24 h, 3 h em 3 dias, 6 h em 7 dias, 1 dia em 30
  // dias, 1 semana em 1 ano), alinhados a hora local. Pontos no meio de cada bloco.
  const passoChuva = h => h <= 24 ? 3600 : h <= 72 ? 3 * 3600 : h <= 168 ? 6 * 3600 : h <= 31 * 24 ? 86400 : 7 * 86400;
  function chuvaEmBlocos(gr, passo, de, ate) {
    const f = S.fuso * 60, soma = new Map();
    const bloco = t => Math.floor((t + f) / passo) * passo - f;
    for (let k = bloco(de); k < ate; k += passo) soma.set(k, 0);
    gr.forEach(x => { if (fin(x.chuva_mm)) { const k = bloco(seg(x.inicio)); soma.set(k, (soma.get(k) || 0) + x.chuva_mm); } });
    return [...soma].sort((a, b) => a[0] - b[0]).map(([k, v]) => [k + passo / 2, Math.round(v * 100) / 100]);
  }
  const PASSO_TXT = { 3600: 'mm/h', 10800: 'mm em 3 h', 21600: 'mm em 6 h', 86400: 'mm no dia', 604800: 'mm na semana' };
  function graficoChuva(el, notaId, gr, de, ate, h, vazio) {
    const passo = passoChuva(h), pts = chuvaEmBlocos(gr, passo, de, ate);
    const total = pts.reduce((a, p) => a + p[1], 0), pico = pts.reduce((a, p) => (p[1] > a[1] ? p : a), [0, 0]);
    const ini = t => t - passo / 2;
    const quando = t => passo < 86400 ? `${passo === 3600 ? 'às' : 'a partir das'} ${hhmm(ini(t)).replace(':00', ' h')}${diaLocal(ini(t)) !== diaLocal(ate) ? ' de ' + ddmm(ini(t)) : ''}`
      : passo === 86400 ? 'em ' + ddmm(ini(t)) : 'na semana de ' + ddmm(ini(t));
    $(notaId).textContent = total > 0 ? `${nf(total, 1)} mm · pico ${nf(pico[1], 2)} ${PASSO_TXT[passo]} ${quando(pico[0])}` : '';
    grafico(el, total > 0 ? {
      t0: de + passo / 2, t1: ate - passo / 2, recortar: true, unid: 'mm', casas: 2, zero: true, barraS: passo,
      tituloDica: t => passo < 86400 ? `${ddmm(ini(t))}, ${hhmm(ini(t))}–${hhmm(ini(t) + passo)}` : passo === 86400 ? `${SEMANA[local(ini(t)).getUTCDay()]}, ${ddmm(ini(t))}` : `Semana de ${ddmm(ini(t))}`,
      series: [{ nome: 'Chuva', cor: '--c-chuva', tipo: 'barra', suave: true, pts }],
    } : { series: [], vazio });
  }

  async function carregarGeralPrivado() {
    const id = await estacaoId();
    if (!id) return;
    const ate = Math.floor(Date.now() / 1000), de = ate - 86400;
    const [serie, res] = await Promise.all([
      api(`/api/estacoes/${id}/serie?de=${de}&ate=${ate}&passo=600`),
      api(`/api/estacoes/${id}/resumo`),
    ]);
    const gr = serie.grupos.filter(x => x.minutos > 0);
    const lac = 1800;
    grafico($('g-temp'), { unid: '°C', series: [{ nome: 'Temperatura', cor: '--c-temp', area: true, pts: grupoPts(gr, x => x.temp_c.media) }], lacunaS: lac, t0: de, t1: ate });
    legenda('leg-g-temp', []);
    grafico($('g-umid'), { unid: '%', casas: 0, series: [{ nome: 'Umidade', cor: '--c-umid', area: true, pts: grupoPts(gr, x => x.umid_pct.media) }], lacunaS: lac, t0: de, t1: ate });
    grafico($('g-vento'), { unid: 'km/h', zero: true, series: [
      { nome: 'Média', cor: '--c-vento', pts: grupoPts(gr, x => x.vento_kmh.media) },
      { nome: 'Máxima', cor: '--c-rajada', tracejado: true, pts: grupoPts(gr, x => x.vento_kmh.max) }], lacunaS: lac, t0: de, t1: ate });
    legenda('leg-g-vento', [['Média', '--c-vento'], ['Máxima', '--c-rajada', 'tr']]);
    graficoChuva($('g-chuva'), 'nota-g-chuva', gr, de, ate, 24, 'Sem chuva nas últimas 24 h.');

    const c = res.chuva_mm;
    $('acumulados').innerHTML = `<div class="hoje-lista">
      ${[['Hoje', c.hoje], ['7 dias', c.dias_7], ['30 dias', c.dias_30], ['No mês', c.mes], ['No ano', c.ano]].map(([n, v]) => `<div class="linha-kv"><span>${n}</span><b>${nf(v, 1)} mm</b></div>`).join('')}
      <div class="linha-kv"><span>Última chuva</span><b>${res.ultima_chuva ? `${dataHora(res.ultima_chuva.utc)} · ${nf(res.ultima_chuva.dia_mm, 1)} mm no dia` : '—'}</b></div></div>`;
    const ex = res.mes, linhaEx = (n, o, u, d = 1) => `<div class="linha-kv"><span>${n}</span><b>${o ? `${nf(o.valor, d)} ${u} <span class="nota">${dataHora(o.utc)}</span>` : '—'}</b></div>`;
    $('extremos').innerHTML = `<div class="hoje-lista">${linhaEx('Temperatura máxima', ex.temp_max, '°C')}${linhaEx('Temperatura mínima', ex.temp_min, '°C')}${linhaEx('Umidade mínima', ex.umid_min, '%', 0)}${linhaEx('Vento máximo', ex.vento_max, 'km/h', 0)}</div>
      ${res.dados_desde ? `<p class="nota" style="margin-top:10px">Dados desde ${dataHora(res.dados_desde)}.</p>` : ''}`;
    $('rosa').innerHTML = rosa(res.rosa_7d);
  }

  function rosa(r) {
    if (!r || !r.minutos) return '<div class="vazio">Sem dados de vento.</div>';
    const max = Math.max(...r.setores.map(s => s.pct), 1), C = 110, R = 84;
    const cor = ['#bae6fd', '#60a5fa', '#2563eb', '#1e3a8a'];
    const petalas = r.setores.map(s => {
      let acc = 0;
      return s.faixas_pct.map((f, k) => {
        const r0 = R * (acc / max), r1 = R * ((acc + f) / max);
        acc += f;
        if (f <= 0) return '';
        const a0 = (s.graus - 19) * Math.PI / 180, a1 = (s.graus + 19) * Math.PI / 180;
        const pt = (rr, a) => `${C + rr * Math.sin(a)},${C - rr * Math.cos(a)}`;
        return `<path d="M${pt(r0, a0)} L${pt(r1, a0)} A${r1} ${r1} 0 0 1 ${pt(r1, a1)} L${pt(r0, a1)} A${r0} ${r0} 0 0 0 ${pt(r0, a0)}Z" fill="${cor[k]}"><title>${s.direcao}: ${nf(s.pct, 1)}%</title></path>`;
      }).join('');
    }).join('');
    const aneis = [0.33, 0.66, 1].map(f => `<circle cx="${C}" cy="${C}" r="${R * f}" fill="none" stroke="var(--grade)"/>`).join('');
    const rot = DIRS.filter((_, i) => i % 2 === 0).map((d, i) => { const a = i * Math.PI / 2; return `<text x="${C + 100 * Math.sin(a)}" y="${C - 100 * Math.cos(a) + 4}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--texto-3)">${d}</text>`; }).join('');
    const f = r.faixas_kmh;
    const leg = ['< ' + f[1], `${f[1]}–${f[2]}`, `${f[2]}–${f[3]}`, '> ' + f[3]].map((t, k) => `<span><i class="bx" style="background:${cor[k]};color:${cor[k]}"></i>${t}</span>`).join('');
    const pred = r.setores.slice().sort((a, b) => b.pct - a.pct)[0];
    return `<svg viewBox="0 0 220 220" style="width:100%;max-width:260px;display:block;margin:0 auto" role="img" aria-label="Rosa dos ventos dos últimos 7 dias">${aneis}${petalas}${rot}</svg>
      <div class="graf-leg" style="justify-content:center;margin-top:8px">${leg}<span>km/h</span></div>
      <p class="nota" style="text-align:center;margin-top:6px">Predomínio de ${(NOMES_DIR[pred.direcao] || pred.direcao).toLowerCase()} (${nf(pred.pct, 0)}%) · calmo ${nf(r.calmo_pct, 0)}%</p>`;
  }

  // ---------- histórico ----------
  async function carregarHistorico() {
    const id = await estacaoId();
    if (!id) return;
    const ate = Math.floor(Date.now() / 1000), de = ate - S.histH * 3600;
    const s = await api(`/api/estacoes/${id}/serie?de=${de}&ate=${ate}`);
    const gr = s.grupos.filter(x => x.minutos > 0), lac = s.passo_s * 3;
    const passoTxt = s.passo_s < 3600 ? `${s.passo_s / 60} min` : s.passo_s < 86400 ? `${s.passo_s / 3600} h` : '1 dia';
    $('hist-info').textContent = `Dados medidos pela estação, agrupados a cada ${passoTxt}.`;
    const base = { lacunaS: lac, t0: de, t1: ate };
    grafico($('h-temp'), { ...base, unid: '°C', series: [{ nome: 'Média', cor: '--c-temp', pts: grupoPts(gr, x => x.temp_c.media), faixa: grupoPts(gr, x => x.temp_c.min).map((p, i) => [p[0], p[1], gr[i].temp_c.max]) }] });
    legenda('leg-h-temp', [['Média', '--c-temp'], ['Mín.–máx.', '--c-temp', 'fx']]);
    grafico($('h-umid'), { ...base, unid: '%', casas: 0, series: [{ nome: 'Média', cor: '--c-umid', area: true, pts: grupoPts(gr, x => x.umid_pct.media) }] });
    grafico($('h-vento'), { ...base, unid: 'km/h', zero: true, series: [
      { nome: 'Média', cor: '--c-vento', pts: grupoPts(gr, x => x.vento_kmh.media) },
      { nome: 'Máxima', cor: '--c-rajada', tracejado: true, pts: grupoPts(gr, x => x.vento_kmh.max) }] });
    legenda('leg-h-vento', [['Média', '--c-vento'], ['Máxima', '--c-rajada', 'tr']]);
    graficoChuva($('h-chuva'), 'nota-h-chuva', gr, de, ate, S.histH, 'Sem chuva no período.');
    const temPres = gr.some(x => fin(x.pressao_mar_hpa.media));
    $('h-pres').classList.toggle('compacto', !temPres);
    $('nota-h-pres').textContent = temPres ? '' : 'sem sensor de pressão no período';
    grafico($('h-pres'), { ...base, unid: 'hPa', series: [{ nome: 'Pressão', cor: '--c-pres', pts: grupoPts(gr, x => x.pressao_mar_hpa.media) }],
      vazio: 'Sem medidas de pressão: o BMP280 está sem funcionar.' });
    await carregarTabelaDias();
  }

  async function carregarTabelaDias() {
    const id = await estacaoId();
    const ate = Math.floor(Date.now() / 1000), de = ate - S.diaD * 86400;
    const s = await api(`/api/estacoes/${id}/serie?de=${de}&ate=${ate}&passo=86400`);
    const linhas = s.grupos.filter(x => x.minutos > 0).reverse();
    const temPres = linhas.some(x => fin(x.pressao_mar_hpa.media));
    $('tab-dias').innerHTML = `<thead><tr><th>Dia</th><th>Mín.</th><th>Máx.</th><th>Umidade</th>${temPres ? '<th>Pressão</th>' : ''}<th>Chuva</th><th>Vento médio</th><th>Vento máx.</th><th>Direção</th><th>Cobertura</th></tr></thead>
      <tbody>${linhas.length ? linhas.map(x => {
        const t = seg(x.inicio) + 43200, d = local(t);
        return `<tr><td>${SEM3[d.getUTCDay()]} ${ddmm(t)}</td><td>${nf(x.temp_c.min, 1)}°</td><td>${nf(x.temp_c.max, 1)}°</td><td>${nf(x.umid_pct.media, 0)}%</td>
          ${temPres ? `<td>${nf(x.pressao_mar_hpa.media, 1)}</td>` : ''}<td>${x.chuva_mm > 0 ? nf(x.chuva_mm, 1) + ' mm' : '<span class="fraco">0</span>'}</td>
          <td>${nf(x.vento_kmh.media, 1)} km/h</td><td>${nf(x.vento_kmh.max, 0)} km/h</td><td>${dirDe(x.direcao_predominante) || '—'}</td>
          <td class="${x.minutos < 1300 ? 'fraco' : ''}">${nf(Math.min(100, x.minutos / 14.4), 0)}%</td></tr>`;
      }).join('') : `<tr><td colspan="10" class="vazio">Sem dias com dados.</td></tr>`}</tbody>`;
  }

  // ---------- estação × modelo ----------
  async function carregarModelo() {
    const id = await estacaoId();
    const c = await api(`/api/estacoes/${id}/comparacao?dias=${S.cmpD}`);
    if (!c.previsao) { $('cmp-metricas').innerHTML = '<div class="cartao vazio">Previsão desativada: informe latitude e longitude em backend/config.json.</div>'; return; }
    const e = c.estatisticas, met = (r, v, u, s) => `<div class="met"><div class="met-r">${r}</div><div class="met-v">${v}<small> ${u}</small></div><div class="met-s">${s}</div></div>`;
    const vies = v => (fin(v) ? (v > 0 ? '+' : '') + nf(v, 1) : '--');
    const horas = (o, n) => (o.horas ? `${o.horas} h comparadas` : 'sem horas comparadas ainda');
    $('cmp-metricas').innerHTML = [
      met('Temperatura · erro médio', nf(e.modelo.temp_c.erro_medio, 1), '°C', `Viés ${vies(e.modelo.temp_c.vies)} °C · ${horas(e.modelo.temp_c)}`),
      met('Previsto 24 h antes', nf(e.p24.temp_c.erro_medio, 1), '°C', `Erro médio da temperatura · ${horas(e.p24.temp_c)}`),
      met('Umidade · erro médio', nf(e.modelo.umid_pct.erro_medio, 0), '%', `Viés ${vies(e.modelo.umid_pct.vies)} %`),
      met('Vento · erro médio', nf(e.modelo.vento_kmh.erro_medio, 1), 'km/h', `Viés ${vies(e.modelo.vento_kmh.vies)} km/h`),
      met('Chuva no período', nf(e.modelo.chuva_mm.medido_total, 1), 'mm medidos', `Modelo: ${nf(e.modelo.chuva_mm.previsto_total, 1)} mm · acerto em ${e.modelo.chuva_mm.dias_acerto} de ${e.modelo.chuva_mm.dias} dias`),
    ].join('');
    const hs = c.horas.map(h => ({ t: seg(h.t), m: h.medido, o: h.modelo, p: h.p24 }));
    const cde = seg(c.de), cate = seg(c.ate);
    grafico($('c-temp'), { unid: '°C', lacunaS: 3 * 3600, t0: cde, t1: cate, series: [
      { nome: 'Estação', cor: '--s-estacao', pts: hs.map(h => [h.t, h.m && h.m.temp_c]) },
      { nome: 'Modelo na hora', cor: '--s-modelo', pts: hs.map(h => [h.t, h.o && h.o.temp_c]) },
      { nome: 'Previsto 24 h antes', cor: '--s-p24', tracejado: true, pts: hs.map(h => [h.t, h.p && h.p.temp_c]) }] });
    legenda('leg-c-temp', [['Estação', '--s-estacao'], ['Modelo na hora', '--s-modelo'], ['Previsto 24 h antes', '--s-p24', 'tr']]);
    const ds = c.diario.map(d => ({ t: seg(d.inicio) + 43200, m: d.medido, o: d.modelo, p: d.p24 }));
    grafico($('c-chuva'), { unid: 'mm', zero: true, barraS: 86400, t0: cde + 43200, t1: cate - 43200, tituloDica: t => `${SEMANA[local(t).getUTCDay()]}, ${ddmm(t)}`, series: [
      { nome: 'Estação', cor: '--s-estacao', tipo: 'barra', pts: ds.map(d => [d.t, d.m && d.m.chuva_mm]) },
      { nome: 'Modelo na hora', cor: '--s-modelo', tipo: 'barra', pts: ds.map(d => [d.t, d.o && d.o.chuva_mm]) },
      { nome: 'Previsto 24 h antes', cor: '--s-p24', tipo: 'barra', pts: ds.map(d => [d.t, d.p && d.p.chuva_mm]) }], vazio: 'Sem chuva medida nem prevista no período.' });
    legenda('leg-c-chuva', [['Estação', '--s-estacao', 'bx'], ['Modelo na hora', '--s-modelo', 'bx'], ['Previsto 24 h antes', '--s-p24', 'bx']]);
    $('cmp-info').textContent = 'Viés positivo: o modelo previu acima do medido. "Modelo na hora" é o valor do modelo para a própria hora; "previsto 24 h antes" é a previsão feita um dia antes, guardada pelo servidor. As comparações ficam mais confiáveis com o passar dos dias.';
  }

  // ---------- estação (diagnóstico) ----------
  const RESET = { 1: 'ligada na energia', 3: 'pelo programa', 4: 'erro no programa', 5: 'vigia de interrupção', 6: 'vigia de tarefa', 7: 'vigia', 8: 'saída do modo de economia', 9: 'queda de tensão', 10: 'SDIO' };
  const ENVIO = { em_dia: 'Em dia', enviando: 'Enviando atrasados', sem_wifi: 'Sem Wi-Fi', sem_cartao: 'Sem cartão', sem_config: 'Servidor não configurado', erro: 'Falha no envio' };
  const BMP = { medindo: 'Medindo', parado: 'Parado', congelado: 'Valores congelados', sem_medida: 'Sem medida', ausente: 'Não encontrado' };
  const selo = (tipo, t) => `<span class="selo ${tipo}">${esc(t)}</span>`;
  const kv = (n, v) => `<div class="linha-kv"><span>${n}</span><b>${v}</b></div>`;
  const cartaoDiag = (icone, tit, st, corpo) => `<div class="cartao"><div class="diag-cab"><div class="diag-ic">${ic(icone)}</div><h3>${tit}</h3>${st || ''}</div><div class="hoje-lista">${corpo}</div></div>`;
  function sinal(rssi) {
    const n = rssi >= -55 ? 4 : rssi >= -67 ? 3 : rssi >= -75 ? 2 : rssi >= -85 ? 1 : 0;
    const q = ['muito fraco', 'fraco', 'razoável', 'bom', 'ótimo'][n];
    return `<span class="barra-sinal">${[4, 7, 10, 14].map((h, i) => `<i class="${i < n ? 'on' : ''}" style="height:${h}px"></i>`).join('')}</span>${rssi} dBm · ${q}`;
  }

  const TIPO_CHUVA = { valido: ['', 'Basculada válida'], curto: ['perigo', 'Rejeitado: contato curto'], pico: ['perigo', 'Rejeitado: pico elétrico'], repetido: ['aviso', 'Rejeitado: repetido em 250 ms'] };
  function renderPluviometro(p) {
    if (!p) { $('pluv-info').textContent = 'Histórico do pluviômetro indisponível.'; $('pluv-resumo').innerHTML = ''; $('pluv-eventos').innerHTML = ''; return; }
    const c = p.coleta;
    $('pluv-info').textContent = !c.ativa ? 'Coleta automática desligada no servidor.'
      : c.erro ? `Última tentativa sem resposta: ${c.erro}`
      : c.firmware_com_eventos === false ? 'O firmware da estação ainda não envia os eventos (requer 2026.12.01a).'
      : `Guardado pelo servidor a cada ${c.intervalo_s} s${c.ultima_leitura ? ' · lido às ' + hhmm(c.ultima_leitura) : ''}`;
    // Resumo curto: o filtro de 2 ms já foi validado com chuva real (02/12/2026).
    const d7 = p.d7 || {}, rej = d7.rejeitados || 0, val = d7.validos || 0;
    const ultRej = p.eventos.find(e => e.tipo !== 'valido');
    $('pluv-resumo').innerHTML = `<div class="diag-cab"><div class="diag-ic">${ic('chuva')}</div><h3>Últimos 7 dias</h3>${selo('', 'filtro de 2 ms ativo')}</div><div class="hoje-lista">` +
      kv('Basculadas válidas', `${val} <span class="nota">${nf(val * 0.25, 2)} mm</span>`) +
      kv('Pulsos elétricos descartados', `${rej}${ultRej ? ` <span class="nota">último ${ha(ultRej.utc)}</span>` : ''}`) +
      kv('Contato das basculadas', d7.dur_min_us ? `${nf(d7.dur_min_us / 1000, 0)} a ${nf(d7.dur_max_us / 1000, 0)} ms` : '—') + '</div>';
    $('pluv-eventos').innerHTML = p.eventos.length
      ? '<thead><tr><th>Quando</th><th>Evento</th><th>Contato fechado</th></tr></thead><tbody>' +
        p.eventos.map(e => { const t = TIPO_CHUVA[e.tipo] || ['neutro', e.tipo]; return `<tr><td>${dataHora(e.utc)}</td><td>${selo(t[0], t[1])}</td><td>${e.tipo === 'pico' ? '<span class="fraco">curto demais para medir</span>' : nf(e.dur_ms, 1) + ' ms'}</td></tr>`; }).join('') + '</tbody>'
      : '<tbody><tr><td class="fraco">Nenhum evento guardado ainda. Eles aparecem na próxima basculada ou pulso rejeitado.</td></tr></tbody>';
  }

  // Funcionamento: minutos sem registro (perdidos), reinícios e registros que a estação
  // guardou no cartão enquanto o servidor ou a rede estavam fora (enviados depois, sem perda).
  function renderDisponibilidade(d) {
    if (!d) { $('disp-info').textContent = 'Sem dados ainda.'; $('disp-resumo').innerHTML = $('disp-eventos').innerHTML = ''; return; }
    const met = (r, v, u, s) => `<div class="met"><div class="met-r">${r}</div><div class="met-v">${v}<small> ${u}</small></div><div class="met-s">${s}</div></div>`;
    const ultimo = d.eventos.find(e => e.tipo === 'reinicio');
    $('disp-info').textContent = `desde ${dataHora(d.de)}`;
    $('disp-resumo').innerHTML =
      met('Registros recebidos', nf(d.cobertura_pct, d.cobertura_pct >= 99.95 ? 0 : 2), '%', `${d.registrados.toLocaleString('pt-BR')} de ${d.esperados.toLocaleString('pt-BR')} minutos`) +
      met('Dados perdidos', d.perdidos_min, d.perdidos_min === 1 ? 'minuto' : 'minutos', d.perdidos_min ? 'estação desligada ou parada' : 'nenhum minuto faltando') +
      met('Recuperados do cartão', d.recuperados.toLocaleString('pt-BR'), 'registros', 'guardados enquanto o servidor ou a rede estavam fora') +
      met('Reinícios', d.reinicios, '', ultimo ? `último ${ha(ultimo.utc)}` : 'nenhum no período');
    const dur = s => (s < 90 ? `${Math.max(1, Math.round(s))} s` : duracao(s));
    const linha = (tipo, icone, tit, sub) => `<div class="sessao"><div class="sessao-ic ${tipo}">${ic(icone)}</div><div class="sessao-d"><b>${tit}</b><span class="sessao-s">${sub}</span></div><span></span></div>`;
    const perd = n => (n ? `${n} ${n === 1 ? 'minuto perdido' : 'minutos perdidos'}` : 'nenhum dado perdido');
    $('disp-eventos').innerHTML = d.eventos.length ? d.eventos.slice(0, 12).map(e => {
      if (e.tipo === 'reinicio') return linha(e.perdidos ? 'aviso' : 'ok', 'chip', `Estação reiniciou ${dataHora(e.utc)}`,
        `ficou ${dur(e.desligada_s)} sem registrar · ${perd(e.perdidos)}`);
      if (e.tipo === 'recuperado') return linha('ok', 'banco', `Servidor sem receber de ${dataHora(e.utc)} a ${hhmm(e.fim)}`,
        `${e.registros} registros guardados no cartão e enviados às ${hhmm(e.entregue)} · nenhum dado perdido`);
      if (e.tipo === 'sem_dados') return linha('perigo', 'alerta', `Sem registros desde ${dataHora(e.utc)}`, `${perd(e.perdidos)} até agora · a estação parou de enviar`);
      return linha('aviso', 'alerta', `Sem registros de ${dataHora(e.utc)} a ${hhmm(e.fim)}`, perd(e.perdidos));
    }).join('') : '<div class="vazio">Nenhuma queda, reinício ou atraso no período.</div>';
  }

  async function carregarEstacao() {
    const [r, lista, pluv, disp] = await Promise.all([api('/api/admin/estacao'), api('/api/estacoes'),
      api('/api/admin/pluviometro').catch(() => null), api('/api/admin/disponibilidade').catch(() => null)]);
    renderPluviometro(pluv);
    renderDisponibilidade(disp);
    const meta = lista.find(x => x.id === S.est) || lista[0];
    const d = r.dados, al = [];
    $('est-info').textContent = `Diagnóstico lido pelo servidor em ${r.fonte} · ${hhmm(r.obtido)}`;
    const online = meta && Date.now() / 1000 - seg(meta.ultimo_contato) < 600;
    if (!d) al.push(['aviso', 'wifi', 'Sem acesso direto à estação', `${r.erro} Os dados recebidos continuam abaixo; o diagnóstico depende da estação na mesma rede do servidor (${r.fonte}).`]);
    const cards = [];
    cards.push(cartaoDiag('nuvem', 'Recebimento', online ? selo('', 'Recebendo') : selo('perigo', 'Parado'),
      (meta ? kv('Último contato', `${dataHora(meta.ultimo_contato)} <span class="nota">(${ha(meta.ultimo_contato)})</span>`) +
        kv('Última leitura', dataHora(meta.ultima_leitura)) + kv('Leituras no banco', (meta.total_leituras || 0).toLocaleString('pt-BR')) +
        kv('Firmware informado', esc(meta.firmware || '—')) + kv('ID', `<code>${esc(meta.id)}</code>`) : kv('Estação', 'nenhuma ainda'))));
    if (d) {
      const bmpTxt = !d.bmp_ok && d.bmp_estado === 'medindo' ? 'Leitura fora da faixa' : BMP[d.bmp_estado] || d.bmp_estado;
      if (!d.bmp_ok) al.push(['perigo', 'pres', 'BMP280 sem medida válida', `${bmpTxt}: o módulo está com defeito. A pressão do painel vem do modelo até a troca.`]);
      if (!d.dht_ok) al.push(['perigo', 'term', 'DHT22 sem leitura', 'Temperatura e umidade do abrigo indisponíveis.']);
      if (!d.sd_ok) al.push(['perigo', 'banco', 'Cartão MicroSD com problema', 'A estação não consegue gravar os registros.']);
      if (!d.rtc_ok || d.rtc_osf) al.push(['aviso', 'alerta', 'Relógio da estação precisa de atenção', 'Confira a hora pela página da estação.']);
      if (d.envio === 'erro') al.push(['aviso', 'nuvem', 'Falha no envio ao servidor', `Código ${d.envio_erro}. A estação tenta de novo sozinha e não perde dados.`]);
      if (fin(d.wifi_rssi) && d.wifi_rssi < -80) al.push(['aviso', 'wifi', 'Sinal de Wi-Fi fraco', `${d.wifi_rssi} dBm na estação.`]);
      const envioSel = d.envio === 'em_dia' || d.envio === 'enviando' ? selo('', ENVIO[d.envio]) : selo('aviso', ENVIO[d.envio] || d.envio);
      cards.push(cartaoDiag('wifi', 'Conexão e envio', envioSel,
        kv('Rede Wi-Fi', esc(d.wifi_ssid || '—')) + kv('Sinal', d.wifi_ok ? sinal(d.wifi_rssi) : 'desconectada') + kv('IP', d.wifi_ip && S.papel === 'admin' && /^[\d.]+$/.test(d.wifi_ip)
          ? `<a href="http://${d.wifi_ip}/" target="_blank" rel="noopener">${esc(d.wifi_ip)}</a> <span class="nota">abre a página da estação (Wi-Fi de casa)</span>` : esc(d.wifi_ip || '—')) +
        kv('Último envio aceito', d.envio_ok ? `${hhmm(d.envio_ok)} <span class="nota">(${ha(d.envio_ok)})</span>` : '—') +
        kv('Envios desde que ligou', (d.envio_qtd || 0).toLocaleString('pt-BR')) +
        kv('Servidor', d.srv_url ? `<code title="${esc(d.srv_url)}">${esc(String(d.srv_url).replace(/^https?:\/\//, '').replace(/\/api\/estacao\/?$/, ''))}</code>` : '—')));
      const ok = (b, t1, t2) => (b ? selo('', t1) : selo('perigo', t2));
      cards.push(cartaoDiag('sensor', 'Sensores', null,
        kv('DHT22 (abrigo)', `${ok(d.dht_ok, 'ok', 'falha')} <span class="nota">${nf(d.dht_temp, 1)} °C · ${nf(d.umidade, 0)}%</span>`) +
        kv('BMP280 (pressão)', `${d.bmp_ok ? selo('', 'ok') : selo('perigo', bmpTxt)}${d.bmp_ok ? ` <span class="nota">${nf(d.pressao, 1)} hPa</span>` : ''}`) +
        (fin(d.bmp_temp) && d.bmp_ok ? kv('Dentro da caixa', `${nf(d.bmp_temp, 1)} °C <span class="nota">sensor do BMP280</span>`) : '') +
        kv('Anemômetro', `${nf(d.vento_kmh, 1)} km/h`) +
        kv('Biruta', `${fin(d.direcao) ? d.direcao + '° ' + (dirDe(d.direcao) || '') : '—'} <span class="nota">ADC ${d.bir_adc ?? '—'}</span>`) +
        kv('Pluviômetro', `${nf(d.chuva_mm, 2)} mm <span class="nota">${d.chuva_pulsos ?? 0} desde que ligou</span>`) +
        (d.chuva_rejeitados == null ? '' : kv('Pulsos de chuva rejeitados', (() => {
          const r = (d.chuva_eventos || []).find(e => e[1] > 1);
          return `${d.chuva_rejeitados}${r ? ` <span class="nota">último há ${duracao(d.uptime_s - r[0])}</span>` : ''}`;
        })())) +
        (d.chuva_dur_ms == null ? '' : kv('Contato do pluviômetro', `${nf(d.chuva_dur_ms, 1)} ms <span class="nota">menor ${nf(d.chuva_dur_min_ms, 1)} · mín. ${d.chuva_fechado_min_ms} ms</span>`)) +
        kv('Barramento I²C', `<code>${esc(d.i2c || '—')}</code>`)));
      cards.push(cartaoDiag('chip', 'Sistema', null,
        kv('Firmware', `<code>${esc(d.versao)}</code>`) + kv('Ligada há', duracao(d.uptime_s)) +
        kv('Último reinício', esc(RESET[d.reinicio] || `motivo ${d.reinicio}`)) + kv('Memória livre', bytes(d.memoria_livre)) +
        kv('Relógio (DS3231)', `${d.rtc_ok && !d.rtc_osf ? selo('', 'ok') : selo('aviso', 'conferir')} <span class="nota">${d.epoch ? dataHora(d.epoch) : ''}</span>`) +
        kv('Última hora pela internet', d.ntp ? ha(d.ntp) : '—')));
      cards.push(cartaoDiag('banco', 'Cartão MicroSD', d.sd_ok ? selo('', 'ok') : selo('perigo', 'falha'),
        kv('Registros desde que ligou', (d.registros || 0).toLocaleString('pt-BR')) + kv('Falhas de gravação', d.falhas_sd || 0) +
        kv('Arquivo em envio', d.envio_arq ? `<code>V2${String(d.envio_arq).padStart(6, '0')}.CSV</code> <span class="nota">byte ${(d.envio_pos || 0).toLocaleString('pt-BR')}</span>` : '—') +
        kv('Última limpeza', d.sd_limpo ? `${dataHora(d.sd_limpo)} <span class="nota">${d.sd_removidos} ${d.sd_removidos == 1 ? 'arquivo' : 'arquivos'}</span>` : '—')));
      cards.push(cartaoDiag('ajuste', 'Ajustes', null,
        kv('Altitude', `${nf(d.altitude, 0)} m`) + kv('Ajuste da pressão', `${nf(d.pressao_ajuste, 1)} hPa`) +
        kv('Correção da biruta', `${d.bir_correcao ?? 0}°${d.bir_invertida ? ' · sentido invertido' : ''}`) +
        kv('Página da estação', `<a href="${esc(r.fonte)}" target="_blank" rel="noopener">${esc(r.fonte)}</a> <span class="nota">(só na rede local)</span>`)));
    }
    if (!al.length && d) al.push(['ok', 'ok', 'Tudo funcionando', 'Sensores, cartão, relógio e envio sem problemas.']);
    renderAlertas('est-alertas', al);
    $('est-cartoes').innerHTML = cards.join('');
  }

  // ---------- servidor ----------
  function agente(a) {
    a = a || '';
    const nav = /Edg\//.test(a) ? 'Edge' : /OPR\//.test(a) ? 'Opera' : /Chrome\//.test(a) ? 'Chrome' : /Firefox\//.test(a) ? 'Firefox' : /Safari\//.test(a) ? 'Safari' : 'Navegador';
    const so = /Windows/.test(a) ? 'Windows' : /Android/.test(a) ? 'Android' : /iPhone|iPad/.test(a) ? 'iOS' : /Mac OS/.test(a) ? 'macOS' : /Linux/.test(a) ? 'Linux' : '';
    return { txt: nav + (so ? ' · ' + so : ''), movel: /Android|iPhone|iPad|Mobile/.test(a) };
  }
  // Estado gravado por backend/backup.js (tarefa "Backup Estacao", a cada 6 h).
  function cartaoBackup(b) {
    if (!b) return cartaoDiag('banco', 'Backup', selo('aviso', 'Não configurado'),
      kv('Situação', 'nenhum backup feito ainda') + kv('Como ligar', '<code>implantacao\\instalar-backup.ps1</code>'));
    const idadeH = b.ultimo_ok ? (Date.now() - Date.parse(b.ultimo_ok)) / 3600e3 : Infinity;
    const sel = !b.ok || b.nuvem_ok === false ? selo('perigo', 'Falhou') : idadeH > 13 ? selo('aviso', 'Atrasado') : selo('', 'Em dia');
    const pasta = b.pasta ? `<code title="${esc(b.pasta)}">${esc(b.pasta.split(/[\\/]/).slice(-2).join('\\'))}</code>` : 'só neste PC';
    return cartaoDiag('banco', 'Backup', sel,
      kv('Último completo', b.ultimo_ok ? `${dataHora(b.ultimo_ok)} <span class="nota">(${ha(b.ultimo_ok)})</span>` : '—') +
      (b.erro ? kv('Última tentativa', `${dataHora(b.quando)} <span class="nota">${esc(b.erro)}</span>`) : '') +
      kv('Destino', pasta) + kv('Cópias na nuvem', b.nuvem_guardados ?? '—') +
      kv('Tamanho', b.bytes ? `${bytes(b.bytes)} compactado` : '—') + kv('Leituras no backup', b.leituras != null ? b.leituras.toLocaleString('pt-BR') : '—'));
  }
  async function carregarServidor() {
    const adm = S.papel === 'admin';
    const [s, ses, log] = await Promise.all([api('/api/admin/servidor'),
      adm ? api('/api/admin/sessoes') : [], adm ? api('/api/admin/log') : { arquivo: null, linhas: [] }]);
    $('srv-info').textContent = `${s.sistema.nome} · ${s.sistema.plataforma} · atualizado às ${hhmm(s.agora)}`;
    const memUso = 1 - s.sistema.memoria_livre / s.sistema.memoria_total;
    const p = s.previsao;
    $('srv-cartoes').innerHTML = [
      cartaoDiag('servidor', 'Serviço', selo('', 'No ar'),
        kv('Ligado há', duracao(s.uptime_s)) + kv('Iniciado em', dataHora(s.iniciado)) + kv('Node.js', `<code>${esc(s.node)}</code>`) +
        kv('Processo', `pid ${s.pid} · porta ${s.porta}`) + kv('Memória do processo', bytes(s.processo.memoria_rss)) + (adm ? kv('Registro em arquivo', s.log ? 'sim' : 'não (rodando sem --log)') : '')),
      cartaoDiag('banco', 'Banco de dados', null,
        kv('Arquivo', `<code>${esc(s.banco.arquivo)}</code> · ${bytes(s.banco.bytes)}`) + kv('Leituras', s.banco.leituras.toLocaleString('pt-BR')) +
        kv('Previsões guardadas', s.banco.previsoes.toLocaleString('pt-BR')) + kv('Estações', s.banco.estacoes) +
        kv('Coleta desde', dataHora(s.banco.primeira_leitura)) + kv('Última previsão gravada', dataHora(s.banco.ultima_previsao))),
      cartaoBackup(s.backup),
      cartaoDiag('maquina', 'Computador', null,
        kv('Nome', esc(s.sistema.nome)) + kv('Sistema', esc(s.sistema.plataforma)) + kv('Ligado há', duracao(s.sistema.uptime_s)) + kv('Processadores', s.sistema.cpus) +
        `<div class="linha-kv" style="display:block"><div style="display:flex;justify-content:space-between"><span>Memória em uso</span><b>${nf(memUso * 100, 0)}% de ${bytes(s.sistema.memoria_total)}</b></div><div class="medidor"><i style="width:${memUso * 100}%"></i></div></div>`),
      cartaoDiag('nuvem', 'Previsão', p && !p.erro ? (p.desatualizada ? selo('aviso', 'Atrasada') : selo('', 'Em dia')) : selo('neutro', 'Desativada'),
        p && !p.erro ? kv('Fonte', esc(p.fonte)) + kv('Última consulta', `${dataHora(p.obtida)} <span class="nota">(${ha(p.obtida)})</span>`) +
          kv('Modelo', esc(p.modelo)) + (p.latitude != null ? kv('Coordenadas', `${nf(p.latitude, 4)}, ${nf(p.longitude, 4)}`) : '') + kv('Atualização', 'a cada 30 min') +
          (s.conjunto ? kv('Chuva combinada', s.conjunto.obtida ? `${s.conjunto.modelos} modelos <span class="nota">(${ha(s.conjunto.obtida)})</span>` : 'aguardando') : '') : kv('Situação', 'sem coordenadas ou sem resposta')),
      s.inmet ? cartaoDiag('alerta', 'Avisos do INMET', s.inmet.erro ? selo('aviso', 'Com falha') : s.inmet.conferido ? selo('', 'Em dia') : selo('neutro', 'Aguardando'),
        kv('Avisos para o local', s.inmet.conferido ? s.inmet.avisos : '—') + kv('Última conferência', s.inmet.conferido ? `${dataHora(s.inmet.conferido)} <span class="nota">(${ha(s.inmet.conferido)})</span>` : 'nenhuma ainda') + kv('Intervalo', '10 min') + (s.inmet.erro ? kv('Situação', 'sem resposta do INMET') : '')) : '',
      ...[['Weathercloud', s.weathercloud, 10], ['Weather Underground', s.wunderground, 5]].filter(x => x[1]).map(([nome, w, min]) =>
        cartaoDiag('nuvem', nome, w.erro ? selo('aviso', 'Com falha') : w.ultimo_envio ? selo('', 'Enviando') : selo('neutro', 'Aguardando'),
          kv('Último envio aceito', w.ultimo_envio ? `${dataHora(w.ultimo_envio)} <span class="nota">(${ha(w.ultimo_envio)})</span>` : 'nenhum ainda') +
          kv('Envios desde que ligou', w.enviados) + kv('Intervalo', `${min} min`) + (w.erro ? kv('Situação', esc(w.erro)) : ''))),
      cartaoDiag('cadeado', 'Acesso', s.acesso.https ? selo('', 'https') : selo('aviso', 'rede local (http)'),
        kv('Seu endereço', `<code>${esc(s.acesso.ip)}</code>`) + kv('Chave para outros sistemas', s.acesso.token_leitura ? 'configurada' : 'não configurada') +
        kv('Estação na rede', `<code>${esc(s.estacao_url)}</code>`) + kv('Sessão', 'cookie seguro, sem acesso por scripts') +
        kv('Seu acesso', adm ? 'administrador' : 'só leitura')),
    ].join('');
    if (!adm) return;
    $('sessoes').innerHTML = ses.length ? ses.map(x => {
      const a = agente(x.agente);
      return `<div class="sessao"><div class="sessao-ic">${ic(a.movel ? 'celular' : 'maquina')}</div>
        <div class="sessao-d"><b>${esc(a.txt)}</b>${x.atual ? ' ' + selo('', 'este aparelho') : ''}<span class="sessao-s">${esc(x.usuario || '—')}${x.papel === 'leitura' ? ' (só leitura)' : ''} · ${esc(x.ip || '—')} · entrou ${dataHora(x.criada)} · visto ${ha(x.visto)}</span></div>
        <span class="nota">expira ${ddmm(x.expira)}</span></div>`;
    }).join('') : '<div class="vazio">Nenhuma sessão.</div>';
    $('bencerrar').disabled = ses.length < 2;
    $('log-info').textContent = log.arquivo ? `${log.arquivo} · últimas ${log.linhas.length} linhas` : 'servidor rodando sem arquivo de registro';
    const pre = $('log'), noFim = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 20;
    pre.innerHTML = log.linhas.map(l => {
      const c = /erro|error|falha|exception/i.test(l) ? 'l-erro' : /login/i.test(l) ? 'l-login' : /^====/.test(l) ? 'l-ini' : '';
      return c ? `<span class="${c}">${esc(l)}</span>` : esc(l);
    }).join('\n') || 'Sem linhas.';
    if (noFim || !pre.dataset.lido) { pre.scrollTop = pre.scrollHeight; pre.dataset.lido = 1; }
  }
  $('bencerrar').onclick = async () => {
    if (!confirm('Encerrar todas as outras sessões? Os outros aparelhos vão precisar entrar de novo.')) return;
    try { const r = await postar('/api/admin/sessoes/encerrar'); alert(`${r.encerradas} sessão(ões) encerrada(s).`); carregarServidor(); } catch (e) { alert(e.message); }
  };

  // ---------- dados ----------
  function prepararDados() {
    const hoje = local(Date.now() / 1000), iso = d => d.toISOString().slice(0, 10);
    if (!$('csv-ate').value) { $('csv-ate').value = iso(hoje); $('csv-de').value = iso(new Date(hoje - 6 * 864e5)); }
    const rotas = [
      ['pub', '/api/publico', 'condições de agora e previsão curta'],
      ['pub', '/api/saude', 'servidor no ar'],
      ['priv', '/api/estacoes', 'estações e último contato'],
      ['priv', '/api/estacoes/{id}/atual', 'última leitura e valores calculados'],
      ['priv', '/api/estacoes/{id}/serie?de=&ate=&passo=', 'resumo por intervalo'],
      ['priv', '/api/estacoes/{id}/leituras?de=&ate=&formato=csv', 'minuto a minuto (até 31 dias)'],
      ['priv', '/api/estacoes/{id}/resumo', 'acumulados e extremos'],
      ['priv', '/api/estacoes/{id}/comparacao?dias=7', 'estação × modelo'],
      ['priv', '/api/previsao', 'previsão completa'],
    ];
    $('lista-api').innerHTML = rotas.map(([t, r, d]) => `<li><span class="${t}">${t === 'pub' ? 'aberta' : 'chave'}</span><code>${esc(r)}</code><span>${esc(d)}</span></li>`).join('');
  }
  $('fcsv').onsubmit = async ev => {
    ev.preventDefault();
    const msg = $('csv-msg');
    msg.className = 'msg';
    const off = -S.fuso * 60, de = Date.parse($('csv-de').value + 'T00:00:00Z') / 1000 + off, ate = Date.parse($('csv-ate').value + 'T00:00:00Z') / 1000 + off + 86400;
    if (!(ate > de)) { msg.className = 'msg erro'; msg.textContent = 'A data final deve ser depois da inicial.'; return; }
    if (ate - de > 31 * 86400) { msg.className = 'msg erro'; msg.textContent = 'Escolha no máximo 31 dias por arquivo.'; return; }
    const id = await estacaoId();
    msg.textContent = 'Preparando o arquivo…';
    location.href = `/api/estacoes/${encodeURIComponent(id)}/leituras?de=${de}&ate=${ate}&formato=csv`;
    setTimeout(() => { msg.textContent = 'Download iniciado.'; }, 800);
  };

  // ---------- navegação e atualização ----------
  const CARGAS = { historico: carregarHistorico, modelo: carregarModelo, estacao: carregarEstacao, servidor: carregarServidor, dados: async () => prepararDados() };
  const INTERVALO = { geral: 60, historico: 300, modelo: 900, estacao: 30, servidor: 30, dados: 0 };

  async function carregarAba(forcar) {
    const a = S.aba;
    try {
      if (a === 'geral') { await carregarPublico(); if (S.logado) await carregarGeralPrivado(); }
      else {
        if (!S.pub || Date.now() - (S.ultimaCarga.pub || 0) > 60000) await carregarPublico();
        if (S.logado && CARGAS[a]) await CARGAS[a]();
      }
      S.ultimaCarga[a] = Date.now();
    } catch (e) { if (e.message !== 'sessão') console.warn(a, e); }
  }

  function irPara() {
    let a = (location.hash || '#geral').slice(1);
    if (!['geral', 'historico', 'modelo', 'estacao', 'servidor', 'dados'].includes(a)) a = 'geral';
    if (a !== 'geral' && !S.logado) { a = 'geral'; if (S.sessaoConferida) abrirLogin(); }
    S.aba = a;
    document.querySelectorAll('.pagina').forEach(p => { p.hidden = p.dataset.pag !== a; });
    document.querySelectorAll('.abas a').forEach(l => (l.dataset.aba === a ? l.setAttribute('aria-current', 'page') : l.removeAttribute('aria-current')));
    $('dica').hidden = true;
    carregarAba();
    requestAnimationFrame(redesenharTodos);
  }
  addEventListener('hashchange', irPara);
  setInterval(() => {
    if (document.hidden) return;
    const iv = INTERVALO[S.aba];
    if (iv && Date.now() - (S.ultimaCarga[S.aba] || 0) >= iv * 1000) carregarAba();
  }, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (S.ultimaCarga[S.aba] || 0) > 30000) carregarAba(); });

  function segmento(id, campo, aoMudar) {
    $(id).addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      $(id).querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      S[campo] = Number(b.dataset.h || b.dataset.d);
      aoMudar().catch(() => {});
    });
  }
  segmento('hist-faixa', 'histH', carregarHistorico);
  segmento('dia-faixa', 'diaD', carregarTabelaDias);
  segmento('cmp-faixa', 'cmpD', carregarModelo);
  $('best-atualizar').onclick = () => carregarEstacao().catch(() => {});
  $('bsrv-atualizar').onclick = () => carregarServidor().catch(() => {});

  // ---------- login ----------
  function abrirLogin() {
    const d = $('dlogin');
    if (d.open) return;
    $('lg-erro').hidden = true;
    $('lg-http').hidden = !(location.protocol === 'http:' && !/^(localhost|127\.)/.test(location.hostname));
    d.showModal();
    setTimeout(() => ($('lg-usuario').value ? $('lg-senha') : $('lg-usuario')).focus(), 30);
  }
  $('bentrar').onclick = abrirLogin;
  document.querySelectorAll('[data-entrar]').forEach(b => (b.onclick = abrirLogin));
  $('lg-cancelar').onclick = () => $('dlogin').close();
  $('lg-ver').onclick = () => {
    const s = $('lg-senha'), ver = s.type === 'password';
    s.type = ver ? 'text' : 'password';
    $('lg-ver').setAttribute('aria-pressed', String(ver));
    $('lg-ver').ariaLabel = ver ? 'Ocultar senha' : 'Mostrar senha';
  };
  $('flogin').onsubmit = async ev => {
    ev.preventDefault();
    const erro = $('lg-erro'), bt = $('lg-entrar');
    const usuario = $('lg-usuario').value.trim(), senha = $('lg-senha').value;
    if (!usuario || !senha) { erro.textContent = 'Preencha usuário e senha.'; erro.hidden = false; return; }
    bt.disabled = true; bt.textContent = 'Entrando…'; erro.hidden = true;
    try {
      const r = await postar('/api/entrar', { usuario, senha, lembrar: $('lg-lembrar').checked });
      $('lg-senha').value = '';
      $('dlogin').close();
      entrou(r.usuario, null, r.papel);
      if (location.hash === '' || location.hash === '#geral') carregarAba(); else irPara();
    } catch (e) {
      erro.textContent = e.message || 'Não foi possível entrar.'; erro.hidden = false;
      $('lg-senha').select();
    } finally { bt.disabled = false; bt.textContent = 'Entrar'; }
  };

  function entrou(usuario, expira, papel) {
    S.logado = true; S.usuario = usuario; S.papel = papel || 'leitura';
    document.body.classList.add('logado');
    document.body.classList.toggle('leitura', S.papel !== 'admin');
    $('bentrar').hidden = true; $('usuario').hidden = false; $('abas').hidden = false;
    $('geral-priv').hidden = false; $('convite').hidden = true;
    $('usuario-nome').textContent = usuario;
    $('avatar').textContent = (usuario || '?').slice(0, 1).toUpperCase();
    $('menu-info').textContent = `Conectado como ${usuario}` + (S.papel === 'admin' ? '' : ' (só leitura)') + (expira ? ` · sessão até ${ddmm(expira)}` : '');
  }
  function saiu() {
    S.logado = false; S.usuario = null; S.papel = null; S.est = null;
    document.body.classList.remove('logado', 'leitura');
    $('bentrar').hidden = false; $('usuario').hidden = true; $('abas').hidden = true;
    $('geral-priv').hidden = true; $('convite').hidden = false; $('menu-usuario').hidden = true;
    ['est-cartoes', 'srv-cartoes', 'sessoes', 'log', 'tab-dias', 'cmp-metricas', 'acumulados', 'extremos', 'rosa'].forEach(id => { $(id).innerHTML = ''; });
  }
  function sessaoExpirou() {
    saiu();
    location.hash = '#geral';
    renderAlertas('alertas', [['aviso', 'cadeado', 'Sua sessão terminou', 'Entre de novo para ver a área privada.'], ...(S.pub ? alertasPublicos(S.pub) : [])]);
  }
  $('busuario').onclick = e => {
    e.stopPropagation();
    const m = $('menu-usuario'); m.hidden = !m.hidden;
    $('busuario').setAttribute('aria-expanded', String(!m.hidden));
  };
  document.addEventListener('click', e => { if (!e.target.closest('.usuario')) { $('menu-usuario').hidden = true; $('busuario').setAttribute('aria-expanded', 'false'); } });
  $('bsair').onclick = async () => {
    try { await postar('/api/sair'); } catch { /* sai mesmo assim */ }
    saiu();
    if (location.hash && location.hash !== '#geral') location.hash = '#geral'; else carregarAba();
  };

  // ---------- app instalado e notificações ----------
  // O service worker só funciona em https (ou localhost): pelo IP da rede local fica sem.
  const swPronto = ('serviceWorker' in navigator && window.isSecureContext)
    ? navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).catch(() => null) : Promise.resolve(null);
  const NT = { reg: null, insc: null, chave: null };
  const ehIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const b64Bytes = s => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };
  const prefsNT = () => ({ avisos: $('nt-avisos').checked, inmet: $('nt-inmet').checked, resumo: $('nt-resumo').checked, chuva: $('nt-chuva').checked, estacao: $('nt-estacao').checked });
  function estadoNT(txt, { dica = '', ativo = false, podeAtivar = true, opcoes = true } = {}) {
    $('nt-estado').textContent = txt;
    $('nt-dica').innerHTML = dica; $('nt-dica').hidden = !dica;
    $('nt-opcoes').disabled = !opcoes;
    $('nt-teste').hidden = !ativo;
    const b = $('nt-ativar');
    b.hidden = !podeAtivar && !ativo;
    b.textContent = ativo ? 'Desativar' : 'Ativar';
    b.className = 'btn ' + (ativo ? 'btn-sec' : 'btn-pri');
  }
  function erroNT(e) { $('nt-erro').textContent = e ? (e.message || String(e)) : ''; $('nt-erro').hidden = !e; }
  async function abrirNotificacoes() {
    $('menu-usuario').hidden = true;
    erroNT(null);
    $('dnotif').showModal();
    estadoNT('Verificando…', { podeAtivar: false, opcoes: false });
    if (!window.isSecureContext) {
      return estadoNT('Indisponível por este endereço.', { podeAtivar: false, opcoes: false,
        dica: 'As notificações só funcionam pelo endereço <strong>https</strong> do site (o mesmo de fora de casa). Pelo IP da rede local o navegador não permite.' });
    }
    if (ehIOS && !instalado) {
      return estadoNT('No iPhone, primeiro instale o app.', { podeAtivar: false, opcoes: false,
        dica: 'No <strong>Safari</strong>, toque em <strong>Compartilhar</strong> › <strong>Adicionar à Tela de Início</strong>. Depois abra a Estação pelo ícone novo, entre e volte aqui. (iOS 16.4 ou mais novo.)' });
    }
    if (!('PushManager' in window) || !('Notification' in window)) {
      return estadoNT('Este navegador não recebe notificações.', { podeAtivar: false, opcoes: false });
    }
    try {
      NT.reg = await Promise.race([swPronto, new Promise(r => setTimeout(() => r(null), 8000))]);
      if (!NT.reg) throw new Error('O app não terminou de carregar. Feche e abra de novo.');
      NT.chave = NT.chave || (await api('/api/push/chave')).chave;
      NT.insc = await NT.reg.pushManager.getSubscription();
      // Inscrição feita com outra chave (servidor reinstalado) não recebe nada: refaz.
      if (NT.insc && NT.insc.options && NT.insc.options.applicationServerKey) {
        const atual = new Uint8Array(NT.insc.options.applicationServerKey);
        if (atual.join() !== b64Bytes(NT.chave).join()) { await NT.insc.unsubscribe().catch(() => {}); NT.insc = null; }
      }
      if (NT.insc) {
        let r = await postar('/api/push/estado', { endpoint: NT.insc.endpoint });
        if (!r.inscrito) r = await postar('/api/push/inscrever', { inscricao: NT.insc.toJSON(), prefs: prefsNT(), agente: navigator.userAgent });
        $('nt-avisos').checked = r.prefs.avisos; $('nt-inmet').checked = r.prefs.inmet; $('nt-resumo').checked = r.prefs.resumo !== false; $('nt-chuva').checked = r.prefs.chuva; $('nt-estacao').checked = r.prefs.estacao;
        return estadoNT('Ativas neste aparelho.', { ativo: true });
      }
      if (Notification.permission === 'denied') {
        return estadoNT('Bloqueadas neste aparelho.', { podeAtivar: false, opcoes: false,
          dica: 'Libere as notificações deste site nas configurações do navegador (ou do app, no iPhone) e abra esta janela de novo.' });
      }
      estadoNT('Desativadas neste aparelho.', { dica: ehIOS || instalado ? '' : 'Dica: no Android, o menu do Chrome tem <strong>Instalar app</strong> (ou Adicionar à tela inicial).' });
    } catch (e) { estadoNT('Não foi possível verificar.', { podeAtivar: false, opcoes: false }); erroNT(e); }
  }
  $('bnotif').onclick = () => abrirNotificacoes();
  $('nt-fechar').onclick = () => $('dnotif').close();
  $('nt-ativar').onclick = async () => {
    const b = $('nt-ativar');
    erroNT(null); b.disabled = true;
    try {
      if (NT.insc) {
        const ep = NT.insc.endpoint;
        await NT.insc.unsubscribe().catch(() => {});
        NT.insc = null;
        await postar('/api/push/cancelar', { endpoint: ep }).catch(() => {});
        estadoNT('Desativadas neste aparelho.');
      } else {
        // subscribe() pede a permissão; precisa vir direto do toque no botão (iPhone).
        NT.insc = await NT.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64Bytes(NT.chave) });
        await postar('/api/push/inscrever', { inscricao: NT.insc.toJSON(), prefs: prefsNT(), agente: navigator.userAgent });
        estadoNT('Ativas neste aparelho.', { ativo: true });
      }
    } catch (e) {
      if (Notification.permission === 'denied') estadoNT('Bloqueadas neste aparelho.', { podeAtivar: false, opcoes: false,
        dica: 'Você recusou a permissão. Libere as notificações deste site nas configurações para ativar.' });
      else erroNT(e);
    } finally { b.disabled = false; }
  };
  $('nt-teste').onclick = async () => {
    const b = $('nt-teste');
    erroNT(null); b.disabled = true; b.textContent = 'Enviando…';
    try { await postar('/api/push/teste', { endpoint: NT.insc.endpoint }); b.textContent = 'Enviado'; } catch (e) { erroNT(e); b.textContent = 'Enviar teste'; }
    setTimeout(() => { b.disabled = false; b.textContent = 'Enviar teste'; }, 4000);
  };
  ['nt-avisos', 'nt-inmet', 'nt-resumo', 'nt-chuva', 'nt-estacao'].forEach(id => ($(id).onchange = async () => {
    if (!NT.insc) return;
    erroNT(null);
    try { await postar('/api/push/inscrever', { inscricao: NT.insc.toJSON(), prefs: prefsNT(), agente: navigator.userAgent }); } catch (e) { erroNT(e); }
  }));

  // ---------- início ----------
  aplicarTema();
  (async () => {
    try {
      const s = await api('/api/sessao');
      if (s.logado) entrou(s.usuario, s.expira, s.papel); else saiu();
    } catch { saiu(); }
    S.sessaoConferida = true;
    irPara();
  })();
})();
