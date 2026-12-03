#pragma once
#include <Arduino.h>

// Pagina do painel local. Sem fontes, bibliotecas ou imagens externas (funciona sem
// internet). Duas vistas: a publica (#), limpa, so com o tempo agora e o historico; e a
// de configuracao (#config), aberta com a senha da estacao, com estado, parametros
// tecnicos e ajustes. Tema claro, escuro ou automatico (escolha guardada no aparelho).
const char PAGINA_HTML[] PROGMEM = R"rawliteral(<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#0d5ea8">
<title>Estação Meteorológica</title>
<style>
:root{--bg:#f2f5f9;--card:#fff;--tx:#122033;--mut:#62728a;--bd:#e3e9f0;--ac:#0d6efd;--temp:#f2711c;--umi:#1c7ed6;--pres:#7048e8;--vento:#0ca678;--chuva:#228be6;--ok:#2f9e44;--warn:#f08c00;--err:#e03131;color-scheme:light}
@media(prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0b1118;--card:#141c26;--tx:#e6edf5;--mut:#9aa8b9;--bd:#233041;--ac:#4dabf7;--temp:#ff922b;--umi:#4dabf7;--pres:#9775fa;--vento:#38d9a9;--chuva:#74c0fc;color-scheme:dark}}
:root[data-theme=dark]{--bg:#0b1118;--card:#141c26;--tx:#e6edf5;--mut:#9aa8b9;--bd:#233041;--ac:#4dabf7;--temp:#ff922b;--umi:#4dabf7;--pres:#9775fa;--vento:#38d9a9;--chuva:#74c0fc;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tx);font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.w{max-width:1100px;margin:0 auto;padding:0 16px 32px}
.n{font-variant-numeric:tabular-nums}
.top{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:16px 0 12px}
.top h1{font-size:1.15rem;margin:0}.top p{margin:0;font-size:.8rem;color:var(--mut)}
.acts{display:flex;align-items:center;gap:8px}
.pill{display:flex;align-items:center;gap:8px;font-size:.8rem;color:var(--mut);background:var(--card);border:1px solid var(--bd);border-radius:99px;padding:6px 12px;white-space:nowrap}
.ic{width:36px;height:36px;display:grid;place-items:center;border-radius:50%;border:1px solid var(--bd);background:var(--card);color:var(--tx);cursor:pointer;font-size:1rem;text-decoration:none;flex-shrink:0}
.pt{width:9px;height:9px;border-radius:50%;background:var(--ok);flex-shrink:0}.pt.off{background:var(--err)}.pt.am{background:var(--warn)}
.hero{border-radius:22px;padding:22px;color:#fff;background:linear-gradient(160deg,#1b8ef2,#0d5ea8 55%,#0a3d6e);display:grid;grid-template-columns:1.2fr 1fr;gap:16px;align-items:end}
.hero.noite{background:linear-gradient(160deg,#25335a,#141d3a 60%,#0b1026)}
.hero.chuva{background:linear-gradient(160deg,#5b7083,#3b4d5f 55%,#243241)}
.lb{font-size:.75rem;opacity:.85;text-transform:uppercase;letter-spacing:.07em;font-weight:600}
.big{font-size:clamp(3.4rem,14vw,5.2rem);font-weight:250;line-height:1.05;letter-spacing:-.04em}
.big sup{font-size:.4em;vertical-align:.95em}
.sub{font-size:.95rem;margin-top:4px;opacity:.95}
.hb{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.hb div{background:rgba(255,255,255,.13);border-radius:13px;padding:9px 12px}
.hb b{display:block;font-size:1.1rem}.hb span{font-size:.7rem;opacity:.85;text-transform:uppercase}
h2{font-size:1.05rem;margin:26px 2px 10px}
.g3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.g2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.c{background:var(--card);border:1px solid var(--bd);border-radius:16px;padding:15px;min-width:0}
.th{color:var(--mut);font-size:.76rem;font-weight:650;text-transform:uppercase;letter-spacing:.05em}
.v{font-size:1.9rem;font-weight:650;letter-spacing:-.02em;margin-top:8px;line-height:1.1}
.v small{font-size:.9rem;font-weight:500;color:var(--mut);margin-left:3px}
.l{display:grid;grid-template-columns:1fr auto;gap:3px 10px;font-size:.86rem;margin-top:8px}
.l span{color:var(--mut)}.l b{font-weight:600;text-align:right}
.bar{height:7px;border-radius:9px;background:var(--bd);margin-top:10px;overflow:hidden}.bar i{display:block;height:100%;background:var(--umi);width:0}
.ve{display:flex;gap:14px;align-items:center}.rosa{width:92px;height:92px;flex-shrink:0}
.s2{grid-column:span 2}.tec .st{gap:4px;margin-top:8px}.tec .si{padding:4px 9px}
.fx{display:inline-flex;background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:3px}
.fx button{font:inherit;font-size:.84rem;border:0;background:none;color:var(--mut);padding:5px 13px;border-radius:7px;cursor:pointer}.fx button.on{background:var(--ac);color:#fff}
.hd{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:26px 2px 10px}.hd h2{margin:0}
a.b{font-size:.84rem;color:var(--ac);background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:6px 12px;text-decoration:none}
.ch canvas{display:block;width:100%;height:180px;margin-top:6px;touch-action:pan-y}.ch{position:relative}
.cv{font-size:.82rem;color:var(--mut);min-height:1.2em}
.tip{position:absolute;pointer-events:none;background:var(--tx);color:var(--card);font-size:.75rem;padding:4px 8px;border-radius:7px;white-space:nowrap;transform:translate(-50%,-115%);display:none}
.st{display:grid;gap:6px;margin-top:10px}
.si{display:flex;align-items:center;gap:8px;font-size:.86rem;padding:7px 10px;border-radius:10px;background:var(--bg);overflow-wrap:anywhere}
.pr{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;font-size:.84rem;margin-top:10px}
.pr span{color:var(--mut)}.pr b{font-weight:600;text-align:right;overflow-wrap:anywhere}.pr i{grid-column:1/-1;font-style:normal;font-size:.72rem;font-weight:650;text-transform:uppercase;letter-spacing:.05em;color:var(--mut);margin-top:8px;border-top:1px solid var(--bd);padding-top:8px}
form{display:grid;gap:8px;margin-top:10px}
label{display:grid;gap:3px;font-size:.78rem;color:var(--mut);font-weight:600}
input{font:inherit;font-size:.95rem;color:var(--tx);background:var(--bg);border:1px solid var(--bd);border-radius:9px;padding:8px 10px;min-width:0}
.ck{display:flex;align-items:center;gap:8px;font-weight:500}
.lr{display:grid;gap:6px}.lr:empty{display:none}
.lr button{font:inherit;font-size:.9rem;display:flex;justify-content:space-between;gap:10px;text-align:left;color:var(--tx);background:var(--bg);border:1px solid var(--bd);border-radius:9px;padding:9px 11px;cursor:pointer}
.lr button span{color:var(--mut);font-size:.8rem;white-space:nowrap}.lr button.on{border-color:var(--ac);box-shadow:0 0 0 1px var(--ac)}
.bt{display:flex;gap:8px;flex-wrap:wrap}
button.p{font:inherit;font-weight:650;color:#fff;background:var(--ac);border:1.5px solid var(--ac);border-radius:9px;padding:8px 14px;cursor:pointer}
button.p.o{background:none;color:var(--ac)}button.p.a{background:#e8590c;border-color:#e8590c;color:#fff}
.m{font-size:.8rem;color:var(--mut);min-height:1.2em}
.ent{max-width:380px;margin:40px auto}
.cfgtop{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px}
.cfgtop a{color:var(--ac);text-decoration:none;font-size:.9rem}
.nav{display:flex;gap:6px;flex-wrap:wrap;margin-top:14px}
.nav a{font-size:.84rem;color:var(--tx);background:var(--card);border:1px solid var(--bd);border-radius:99px;padding:5px 12px;text-decoration:none}
footer{margin-top:26px;text-align:center;font-size:.75rem;color:var(--mut)}
[hidden]{display:none!important}
@media(max-width:820px){.g3{grid-template-columns:1fr 1fr}.g2{grid-template-columns:1fr}}
@media(max-width:540px){.hero{grid-template-columns:1fr;padding:16px}.g3{gap:10px}.c{padding:13px}.v{font-size:1.55rem}.s2,.wide,.vw,.cpr,.tec{grid-column:1/-1}.pill #atual{display:none}.pill{padding:10px}}
</style>
</head>
<body>
<div class="w">
<header class="top"><div style="min-width:0"><h1 id="nome">Estação Meteorológica</h1><p id="data">Conectando…</p></div>
<div class="acts"><div class="pill" title="Conexão com a estação"><span class="pt off" id="pt"></span><span id="atual">Sem dados</span></div>
<button class="ic" id="btema" type="button" title="Tema" aria-label="Tema">◐</button>
<a class="ic" id="bcfg" href="#config" title="Configuração" aria-label="Configuração">⚙</a></div></header>

<main id="ver">
<section class="hero" id="hero">
 <div><div class="lb">Agora</div><div class="big n"><span id="temp">--</span><sup>°C</sup></div>
  <div class="sub" id="cond">—</div><div class="sub n">Mín. <b id="tmin">--</b> · Máx. <b id="tmax">--</b> hoje</div></div>
 <div class="hb n"><div><span>Umidade</span><b id="hu">--</b></div><div><span>Vento</span><b id="hv">--</b></div>
  <div><span>Pressão</span><b id="hp">--</b></div><div><span>Chuva hoje</span><b id="hc">--</b></div></div>
</section>

<h2>Condições</h2>
<section class="g3">
 <div class="c"><div class="th">Temperatura do ar</div><div class="v n"><span id="t1">--</span><small>°C</small></div>
  <div class="l n"><span>Mín. / máx. hoje</span><b id="tmm">--</b></div></div>
 <div class="c"><div class="th">Umidade</div><div class="v n"><span id="umi">--</span><small>%</small></div><div class="bar"><i id="umib"></i></div>
  <div class="l n"><span>Mín. / máx. hoje</span><b id="umm">--</b></div></div>
 <div class="c cpr"><div class="th" id="ptit">Pressão</div><div class="v n"><span id="pres">--</span><small>hPa</small></div>
  <div class="l n"><span>Mín. / máx. hoje</span><b id="pmm">--</b><span id="plb">No local</span><b id="ploc">--</b></div></div>
 <div class="c vw"><div class="th">Vento</div><div class="ve"><svg class="rosa" viewBox="0 0 100 100" id="rosa"></svg>
  <div style="flex:1;min-width:0"><div class="v n" style="margin-top:0"><span id="vel">--</span><small>km/h</small></div>
  <div class="l n"><span>Vem de</span><b id="dir">—</b><span>Máx. (média 1 min) na última hora</span><b id="vmax">--</b></div></div></div></div>
 <div class="c wide"><div class="th">Chuva</div><div class="v n"><span id="chd">--</span><small>mm hoje</small></div>
  <div class="l n"><span>Últimos 10 min</span><b id="ch10">--</b><span>Última hora</span><b id="chh">--</b><span>Últimas 24 h</span><b id="ch24">--</b></div></div>
 <div class="c tec"><div class="th">Estação</div><div class="st" id="tec"></div></div>
</section>

<div class="hd"><h2>Histórico</h2><div class="bt"><div class="fx" id="fx"><button data-h="1">1 h</button><button data-h="6" class="on">6 h</button><button data-h="24">24 h</button></div><a class="b" href="/csv">CSV do dia</a></div></div>
<section class="g2" id="charts"></section>
<footer id="rod">Valores medidos por esta estação. Horários no fuso deste aparelho.</footer>
</main>

<main id="cfg" hidden>
<div class="cfgtop"><a href="#">← Voltar ao painel</a><button class="p o" type="button" id="bsair" hidden>Sair</button></div>
<div class="c ent" id="login"><div class="th">Configuração</div>
 <form id="fent"><label>Senha da estação<input id="adm" type="password" maxlength="63" autocomplete="current-password"></label>
 <div class="bt"><button class="p" type="submit">Entrar</button></div>
 <div class="m" id="ment">A mesma senha da rede Estacao-Meteo.</div></form></div>

<div id="area" hidden>
<nav class="nav"><a href="#s-est">Estado</a><a href="#s-par">Parâmetros</a><a href="#s-aj">Ajustes</a><a href="#s-man">Manutenção</a></nav>
<h2 id="s-est">Estado</h2>
<section class="g2">
 <div class="c"><div class="th">Funcionamento</div><div class="st" id="st"></div></div>
 <div class="c"><div class="th">Conexões</div><div class="st" id="cx"></div></div>
</section>

<h2 id="s-par">Parâmetros</h2>
<section class="g2">
 <div class="c"><div class="th">Leituras e calibrações</div><div class="pr n" id="par1"></div></div>
 <div class="c"><div class="th">Sistema e envio</div><div class="pr n" id="par2"></div></div>
</section>

<h2 id="s-aj">Ajustes</h2>
<section class="g2">
 <div class="c"><div class="th">Pressão atmosférica</div>
  <form id="fp"><label>Altitude do local (metros acima do nível do mar)<input id="palt" type="number" inputmode="numeric" min="-100" max="5000" step="1"></label>
  <label>Ajuste do sensor (hPa, opcional)<input id="paj" type="number" inputmode="decimal" min="-20" max="20" step="0.1"></label>
  <div class="bt"><button class="p" type="submit">Salvar</button></div>
  <div class="m" id="mp">Com a altitude, a página mostra a pressão ao nível do mar, comparável à de aeroportos e previsões. O ajuste corrige o sensor se ele diferir de uma referência confiável. O cartão guarda sempre o valor lido, sem ajuste.</div></form></div>
 <div class="c"><div class="th">Biruta</div><div class="m" id="binfo" style="margin-top:10px">—</div>
  <div class="m">Na instalação: vire a biruta para o norte, espere 5 s e toque no botão.</div>
  <div class="bt" style="margin-top:8px"><button class="p o" type="button" id="bnorte">Está apontando para o norte</button><button class="p o" type="button" id="bzero">Sem correção</button></div>
  <label class="ck" style="margin-top:8px"><input type="checkbox" id="binv">Sentido de giro invertido (leste e oeste trocados)</label>
  <div class="m" id="mb"></div></div>
 <div class="c"><div class="th">Wi-Fi local (casa ou fazenda)</div>
  <form id="fw"><label>Rede<input id="wssid" maxlength="32" autocomplete="off" autocapitalize="off"></label><div class="lr" id="lr"></div>
  <label>Senha<input id="wsenha" type="password" maxlength="63" autocomplete="new-password"></label>
  <div class="bt"><button class="p" type="submit">Salvar e conectar</button><button class="p o" type="button" id="bscan">Buscar redes</button><button class="p o" type="button" id="besq">Esquecer</button></div>
  <div class="m" id="mw">A rede própria da estação continua ativa. Ela pode cair por alguns segundos ao conectar.</div></form></div>
 <div class="c"><div class="th">Servidor</div>
  <form id="fs"><label>Endereço para envio<input id="surl" maxlength="160" placeholder="https://meu-servidor.com.br/api/estacao" autocapitalize="off"></label>
  <label>Token<input id="stok" type="password" maxlength="96" autocomplete="off"></label>
  <label class="ck"><input type="checkbox" id="sre">Reenviar todo o histórico do cartão</label>
  <div class="bt"><button class="p" type="submit">Salvar</button></div><div class="m" id="ms"></div></form></div>
 <div class="c"><div class="th">Relógio</div><div class="m" id="rinfo" style="margin-top:10px">—</div>
  <div class="bt" style="margin-top:8px"><button class="p o" type="button" id="bhora">Atualizar hora</button></div>
  <div class="m" id="mh">Usa a hora deste aparelho (celular ou PC). Com Wi-Fi e internet, a estação acerta sozinha.</div></div>
 <div class="c"><div class="th">Nome</div>
  <form id="fn"><label>Nome da estação<input id="fnome" maxlength="40" autocomplete="off"></label>
  <div class="bt"><button class="p" type="submit">Salvar</button></div><div class="m" id="mn"></div></form></div>
</section>

<h2 id="s-man">Manutenção</h2>
<section class="g2">
 <div class="c"><div class="th">Acesso</div>
  <form id="fa"><label>Nova senha da estação<input id="anova" type="password" maxlength="63" autocomplete="new-password"></label>
  <label>Repita a nova senha<input id="anova2" type="password" maxlength="63" autocomplete="new-password"></label>
  <div class="bt"><button class="p" type="submit">Trocar senha</button></div>
  <div class="m" id="ma">Vale para a rede Estacao-Meteo e para esta área. Esqueceu? Segure o botão BOOT da placa por 10 s: volta a senha de fábrica.</div></form></div>
 <div class="c"><div class="th">Firmware</div><div class="m" id="vinfo" style="margin-top:10px">—</div>
  <form id="fu"><label>Atualizar firmware (arquivo .bin)<input id="ubin" type="file" accept=".bin"></label>
  <div class="bar" id="ubar" style="display:none"><i></i></div>
  <div class="bt"><button class="p" type="submit">Enviar atualização</button><button class="p o" type="button" id="brei">Reiniciar estação</button></div>
  <div class="m" id="mu">A coleta continua durante o envio. Se a versão nova falhar ao iniciar, a estação volta sozinha para a anterior.</div></form></div>
 <div class="c"><div class="th">Cartão MicroSD</div><div class="m" id="sdinfo" style="margin-top:10px">—</div>
  <div class="bt"><button class="p a" type="button" id="blsd">Apagar registros do cartão</button></div>
  <div class="m" id="msd">Apaga os arquivos de registro para recomeçar a coleta. Calibrações, Wi-Fi, servidor e senha continuam. O que já chegou ao servidor não é apagado lá.</div></div>
</section>
</div>
</main>
</div>
<script>
const $=i=>document.getElementById(i),css=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const fin=v=>v!=null&&isFinite(v),nf=(v,d)=>fin(v)?v.toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d}):'--';
const PT=['N','NE','L','SE','S','SO','O','NO'],NM={N:'Norte',NE:'Nordeste',L:'Leste',SE:'Sudeste',S:'Sul',SO:'Sudoeste',O:'Oeste',NO:'Noroeste'};
const ponto=g=>fin(g)&&g>=0?PT[Math.round(g/45)%8]:null,hm=t=>new Date(t).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
const ls=(k,v)=>{try{if(v===undefined)return localStorage.getItem(k);v===null?localStorage.removeItem(k):localStorage.setItem(k,v)}catch(e){return null}};
const ss=(k,v)=>{try{if(v===undefined)return sessionStorage.getItem(k);v===null?sessionStorage.removeItem(k):sessionStorage.setItem(k,v)}catch(e){return null}};
let horas=6,d=null,rows=new Map(),ultimo=0,agora=Date.now(),regAnt=null,senha=ss('adm')||'';

// ---------- tema ----------
const TEMAS=['auto','light','dark'],TN={auto:'Tema automático',light:'Tema claro',dark:'Tema escuro'};
function tema(t){if(t=='auto')document.documentElement.removeAttribute('data-theme');else document.documentElement.setAttribute('data-theme',t);
 $('btema').title=$('btema').ariaLabel=TN[t];$('btema').textContent=t=='light'?'☀':t=='dark'?'☾':'◐';ls('tema',t=='auto'?null:t);graficos();if(d)render()}
$('btema').onclick=()=>{const a=ls('tema')||'auto';tema(TEMAS[(TEMAS.indexOf(a)+1)%3])};

// ---------- pressao ----------
// Pressao ao nivel do mar pela atmosfera padrao (calculada a partir da altitude informada).
const ajP=p=>fin(p)&&d?p+(d.pressao_ajuste||0):p;
const marP=p=>fin(p)&&d&&d.altitude?p*Math.pow(1-.0065*d.altitude/288.15,-5.255):p;
const pAj=p=>marP(ajP(p));

// ---------- dados ----------
async function vivo(){try{const r=await fetch('/dados',{cache:'no-store'});if(!r.ok)throw 0;d=await r.json();ultimo=Date.now();if(d.epoch)agora=d.epoch*1000;
 if(regAnt!=null&&d.registros!=regAnt)setTimeout(()=>hist(1),400);regAnt=d.registros;render()}catch(e){}relogio()}
function relogio(){const s=ultimo?Math.round((Date.now()-ultimo)/1000):null,on=s!=null&&s<20;$('pt').className='pt'+(on?'':' off');$('atual').textContent=on?(s<3?'Ao vivo':'Há '+s+' s'):'Sem conexão'}
const N=v=>v===''||v==null?NaN:+v;
async function hist(h){try{const t=await(await fetch('/historico?h='+h,{cache:'no-store'})).text();
 for(const l of t.split('\n')){if(!/^\d{4}-/.test(l))continue;const c=l.trim().split(',');if(c.length<17)continue;const ms=Date.parse(c[0]);if(!fin(ms))continue;
  rows.set(ms,{t:ms,bp:N(c[4]),dt:N(c[5]),du:N(c[6]),ch:N(c[9]),cb:N(c[8]),vk:N(c[12]),up:N(c[16])})}
 const lim=agora-26*3600e3;for(const k of rows.keys())if(k<lim)rows.delete(k);render()}catch(e){}}
// Cada registro leva o horario do fim do minuto medido (o de 00:00 ainda e do dia anterior).
const serie=t0=>[...rows.values()].filter(r=>r.t>t0).sort((a,b)=>a.t-b.t);
const mm=(a,f,x)=>{const v=a.map(f).filter(fin);if(fin(x))v.push(x);return v.length?[Math.min(...v),Math.max(...v)]:[NaN,NaN]};
const soma=a=>a.reduce((s,r)=>s+(fin(r.ch)?r.ch:0),0);

function render(){
 const m0=new Date(agora);m0.setHours(0,0,0,0);
 const hoje=serie(m0.getTime()),hora=serie(agora-3600e3),dez=serie(agora-600e3),dia=serie(agora-864e5);
 const T=d?d.dht_temp:NaN,U=d?d.umidade:NaN,PL=d?ajP(d.pressao):NaN,P=d?pAj(d.pressao):NaN,V=d?d.vento_kmh:NaN,alt=d&&d.altitude;
 // Chuva do minuto em curso (ainda nao gravado): contador ao vivo menos o total desde
 // o boot no ultimo registro da mesma sessao.
 const ul=[...rows.values()].filter(r=>fin(r.cb)&&fin(r.up)&&d&&r.up<=d.uptime_s&&r.t>=agora-d.uptime_s*1e3-60e3).sort((a,b)=>a.t-b.t).pop();
 const pend=d&&ul&&fin(d.chuva_mm)?Math.max(0,d.chuva_mm-ul.cb*.25):0;
 const ult=rows.size?rows.get(Math.max(...rows.keys())):null,c10=soma(dez)+pend;
 const chH=soma(hoje)+pend,noite=(h=>h<6||h>=18)(new Date(agora).getHours()),agoraChove=pend>0||(ult&&ult.ch>0&&agora-ult.t<150e3),chove=agoraChove||c10>0;
 if(d){$('nome').textContent=document.title=d.nome;$('data').textContent=d.epoch?new Date(agora).toLocaleString('pt-BR',{weekday:'long',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}):'Relógio sem horário'}
 $('hero').className='hero'+(chove?' chuva':noite?' noite':'');
 $('temp').textContent=nf(T,1);$('cond').textContent=agoraChove?'Chovendo agora · '+nf(c10*6,1)+' mm/h':chove?'Chuva nos últimos 10 min':chH>0?'Sem chuva agora':'Sem chuva hoje';
 const[tn,tx]=mm(hoje,r=>r.dt,T);$('tmin').textContent=nf(tn,1)+'°';$('tmax').textContent=nf(tx,1)+'°';
 $('hu').textContent=nf(U,0)+' %';$('hv').textContent=nf(V,1)+' km/h';$('hp').textContent=nf(P,0)+' hPa';$('hc').textContent=nf(chH,1)+' mm';
 $('t1').textContent=nf(T,1);$('tmm').textContent=nf(tn,1)+' / '+nf(tx,1)+' °C';
 $('umi').textContent=nf(U,1);$('umib').style.width=(fin(U)?Math.max(0,Math.min(100,U)):0)+'%';
 const[un,ux]=mm(hoje,r=>r.du,U);$('umm').textContent=nf(un,0)+' / '+nf(ux,0)+' %';
 $('ptit').textContent=alt?'Pressão ao nível do mar':'Pressão no local';$('pres').textContent=nf(P,1);
 const[pn,px]=mm(hoje,r=>pAj(r.bp),P);$('pmm').textContent=nf(pn,1)+' / '+nf(px,1);
 $('plb').hidden=$('ploc').hidden=!alt;$('plb').textContent='No local ('+nf(alt,0)+' m)';$('ploc').textContent=nf(PL,1)+' hPa';
 const g=d?d.direcao:-1,p=ponto(g);$('vel').textContent=nf(V,1);$('dir').textContent=p?NM[p]+' ('+g+'°)':'—';
 const vh=hora.map(r=>r.vk).filter(fin);$('vmax').textContent=vh.length?nf(Math.max(...vh),1)+' km/h':'--';rosa(g);
 $('chd').textContent=nf(chH,2);$('chh').textContent=nf(soma(hora)+pend,2)+' mm';$('ch10').textContent=nf(c10,2)+' mm · '+nf(c10*6,1)+' mm/h';$('ch24').textContent=nf(soma(dia)+pend,2)+' mm';
 $('rod').textContent='Valores medidos por esta estação'+(alt?'; pressão ao nível do mar calculada pela altitude informada':'')+'. Horários no fuso deste aparelho.';
 G[2].n=alt?'Pressão ao nível do mar':'Pressão no local';$('n-p').textContent=G[2].n;
 tecnico();
 if(!$('cfg').hidden&&!$('area').hidden)config();graficos();
}
// Quadro "Estação": envio ao servidor, Wi-Fi, internet (hora sincronizada), tempo ligada e cartão.
function tecnico(){if(!d){$('tec').innerHTML=it(0,'Sem conexão com a estação');return}
 const ag=s=>s<60?Math.max(0,Math.round(s))+' s':tempo(s),ep=d.epoch||Date.now()/1e3;
 const E={em_dia:[1,'Servidor em dia'],enviando:[2,'Enviando pendentes'],sem_wifi:[2,'Envio aguardando Wi-Fi'],sem_config:[2,'Servidor não configurado'],sem_cartao:[0,'Envio parado: cartão'],erro:[0,'Servidor sem resposta']}[d.envio]||[2,'Envio: —'];
 const q=d.wifi_rssi>=-55?'ótimo':d.wifi_rssi>=-67?'bom':d.wifi_rssi>=-75?'razoável':'fraco',hNtp=d.ntp?ep-d.ntp:null;
 $('tec').innerHTML=it(E[0],E[1]+(d.envio_ok?' · há '+ag(ep-d.envio_ok):''))+
  it(d.wifi_ok?(d.wifi_rssi>=-75?1:2):0,d.wifi_ok?'Wi-Fi '+q+' · '+d.wifi_rssi+' dBm':'Wi-Fi desconectado')+
  it(hNtp!=null&&hNtp<3*3600?1:2,hNtp==null?'Internet: sem hora ainda':hNtp<3*3600?'Internet ok · hora há '+ag(hNtp):'Internet sem resposta há '+ag(hNtp))+
  it(1,'Ligada há '+tempo(d.uptime_s))+it(d.sd_ok?1:0,d.sd_ok?'Cartão ok · '+d.registros+' registros':'Cartão com falha')}
function rosa(g){const bd=css('--bd'),mu=css('--mut'),ac=css('--vento');
 let s='<circle cx="50" cy="50" r="44" fill="none" stroke="'+bd+'" stroke-width="2"/>';
 [['N',0],['L',90],['S',180],['O',270]].forEach(([t,a])=>{const r=a*Math.PI/180;s+='<text x="'+(50+Math.sin(r)*32)+'" y="'+(54-Math.cos(r)*32)+'" text-anchor="middle" font-size="11" font-weight="700" fill="'+(t=='N'?'#e03131':mu)+'">'+t+'</text>'});
 if(fin(g)&&g>=0)s+='<g transform="rotate('+g+' 50 50)"><line x1="50" y1="80" x2="50" y2="26" stroke="'+ac+'" stroke-width="3.5" stroke-linecap="round"/><path d="M50 18 58 32 50 28 42 32Z" fill="'+ac+'"/></g>';
 $('rosa').innerHTML=s+'<circle cx="50" cy="50" r="3" fill="'+css('--tx')+'"/>'}

// ---------- graficos ----------
const G=[{id:'t',n:'Temperatura do ar',k:r=>r.dt,c:'--temp',u:'°C',dc:1},{id:'u',n:'Umidade',k:r=>r.du,c:'--umi',u:'%',dc:0},
 {id:'p',n:'Pressão',k:r=>pAj(r.bp),c:'--pres',u:'hPa',dc:1},{id:'v',n:'Vento (média por minuto)',k:r=>r.vk,c:'--vento',u:'km/h',dc:1,z:1},{id:'c',n:'Chuva por minuto',k:r=>r.ch,c:'--chuva',u:'mm',dc:2,z:1,b:1}];
$('charts').innerHTML=G.map(c=>'<div class="c ch'+(c.b?' wide':'')+'"><div class="th" id="n-'+c.id+'">'+c.n+'</div><div class="cv" id="c-'+c.id+'"></div><canvas id="g-'+c.id+'"></canvas><div class="tip"></div></div>').join('');
const hv={};
function graficos(){if($('ver').hidden)return;const t1=agora,t0=t1-horas*3600e3,dd=serie(t0);for(const c of G)graf(c,dd,t0,t1)}
function graf(c,dd,t0,t1){const cv=$('g-'+c.id),k=devicePixelRatio||1,w=cv.clientWidth,h=cv.clientHeight;if(!w)return;
 cv.width=w*k;cv.height=h*k;const x=cv.getContext('2d');x.scale(k,k);const L=38,R=6,T=8,B=22,mu=css('--mut'),bd=css('--bd');
 let mn=Infinity,mx=-Infinity;for(const r of dd){const v=c.k(r);if(fin(v)){mn=Math.min(mn,v);mx=Math.max(mx,v)}}
 const cab=$('c-'+c.id);x.font='12px system-ui';x.fillStyle=mu;
 if(!fin(mn)){x.textAlign='center';x.fillText('Aguardando registros',w/2,h/2);cab.textContent='';c.geo=null;return}
 cab.textContent=c.b?'Total no período: '+nf(soma(dd),2)+' mm':'Mín. '+nf(mn,c.dc)+' · Máx. '+nf(mx,c.dc)+' '+c.u;
 if(c.z)mn=Math.min(0,mn);const sp=c.b?.25:c.id=='u'?5:c.id=='p'?2:1;
 if(mx-mn<sp){if(c.z)mx=mn+sp;else{const m=(mx+mn)/2;mn=m-sp/2;mx=m+sp/2}}if(!c.z){const q=(mx-mn)*.1;mn-=q;mx+=q}
 const X=t=>L+(t-t0)/(t1-t0)*(w-L-R),Y=v=>T+(1-(v-mn)/(mx-mn))*(h-T-B);x.strokeStyle=bd;x.lineWidth=1;
 for(let i=0;i<4;i++){const v=mn+(mx-mn)*i/3,y=Y(v);x.beginPath();x.setLineDash([3,4]);x.moveTo(L,y);x.lineTo(w-R,y);x.stroke();x.setLineDash([]);x.textAlign='right';x.fillText(nf(v,(mx-mn)<4?1:0),L-5,y+4)}
 x.textAlign='center';const ps=(horas<=1?15:horas<=6?60:240)*60e3,fz=new Date(t0).getTimezoneOffset()*60e3;
 for(let t=Math.ceil((t0-fz)/ps)*ps+fz;t<=t1;t+=ps){const px=X(t);if(px>L+12&&px<w-R-12)x.fillText(hm(t),px,h-6)}
 const cor=css(c.c);x.fillStyle=x.strokeStyle=cor;
 if(c.b){const bw=Math.max(1.5,(w-L-R)/(horas*60)*.8);for(const r of dd){const v=c.k(r);if(v>0)x.fillRect(X(r.t-30e3)-bw/2,Y(v),bw,Y(0)-Y(v))}}
 else{const sg=[];let a=[],an=null;for(const r of dd){const v=c.k(r);if(!fin(v)||(an&&r.t-an>180e3)){if(a.length)sg.push(a);a=[]}if(fin(v)){a.push([X(r.t),Y(v)]);an=r.t}}if(a.length)sg.push(a);
  for(const q of sg){if(q.length>1){const gr=x.createLinearGradient(0,T,0,h-B);gr.addColorStop(0,cor+'55');gr.addColorStop(1,cor+'00');
    x.beginPath();x.moveTo(q[0][0],h-B);for(const e of q)x.lineTo(e[0],e[1]);x.lineTo(q[q.length-1][0],h-B);x.fillStyle=gr;x.fill()}
   x.beginPath();q.forEach((e,i)=>i?x.lineTo(e[0],e[1]):x.moveTo(e[0],e[1]));x.lineWidth=2;x.strokeStyle=cor;x.stroke();
   if(q.length==1){x.beginPath();x.arc(q[0][0],q[0][1],2.5,0,7);x.fillStyle=cor;x.fill()}}}
 c.geo={X,Y,dd,L,R,w,h,T,B,t0,t1};if(hv[c.id]!=null)dica(c,hv[c.id])}
function dica(c,px){const g=c.geo,cv=$('g-'+c.id),tip=cv.nextElementSibling;if(!g){tip.style.display='none';return}
 const t=g.t0+(px-g.L)/(g.w-g.L-g.R)*(g.t1-g.t0);let b=null,bd=Infinity;for(const r of g.dd){const e=Math.abs(r.t-t);if(e<bd&&fin(c.k(r))){bd=e;b=r}}
 if(!b||bd>15*60e3){tip.style.display='none';return}const x=cv.getContext('2d'),X=g.X(b.t);
 x.strokeStyle=css('--mut');x.lineWidth=1;x.beginPath();x.moveTo(X,g.T);x.lineTo(X,g.h-g.B);x.stroke();
 tip.textContent=hm(b.t)+' · '+nf(c.k(b),c.dc)+' '+c.u;tip.style.display='block';
 tip.style.left=Math.min(Math.max(cv.offsetLeft+X,70),cv.offsetLeft+g.w-70)+'px';tip.style.top=(cv.offsetTop+g.Y(c.k(b)))+'px'}
for(const c of G){const cv=$('g-'+c.id),mv=e=>{hv[c.id]=e.clientX-cv.getBoundingClientRect().left;graficos()};
 cv.onpointermove=cv.onpointerdown=mv;cv.onpointerleave=()=>{delete hv[c.id];cv.nextElementSibling.style.display='none';graficos()}}
$('fx').onclick=e=>{const b=e.target.closest('button');if(!b)return;horas=+b.dataset.h;for(const x of $('fx').children)x.classList.toggle('on',x==b);graficos()};

// ---------- configuracao ----------
const it=(c,t)=>'<div class="si"><span class="pt'+(c==1?'':c==2?' am':' off')+'"></span>'+t+'</div>';
const BE={parado:'BMP280 responde, mas está parado (não mede) · reconfigurando',sem_medida:'BMP280 responde, aguardando a medida variar',congelado:'BMP280 com leitura congelada há 30 s · reconfigurando',medindo:'BMP280 medindo, mas valores fora da faixa'};
const ESC=s=>String(s).replace(/[&<>"]/g,c=>'&#'+c.charCodeAt(0)+';');
const RZ={1:'ligada na energia',3:'reinício pelo painel ou atualização',4:'falha do programa',5:'falha do programa',6:'vigia (travamento)',7:'vigia (travamento)',8:'vigia (travamento)',9:'queda de tensão',11:'botão EN',12:'reinício interno'};
const par=a=>a.map(([k,v])=>k[0]=='#'?'<i>'+k.slice(1)+'</i>':'<span>'+k+'</span><b>'+v+'</b>').join('');
const tempo=s=>{const dd=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);return(dd?dd+' d ':'')+(h?h+' h ':'')+m+' min'};
const dh=t=>t?new Date(t*1e3).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
function config(){if(!d)return;
 $('st').innerHTML=it(d.rtc_ok&&!d.rtc_osf?1:d.rtc_ok||d.hora_ntp?2:0,d.rtc_ok?(d.rtc_osf?'Relógio: conferir hora':'Relógio DS3231'):d.hora_ntp?'DS3231 com falha · usando hora da internet':'Relógio sem horário')+
  it(d.sd_ok?1:0,d.sd_ok?'Cartão MicroSD':'Cartão com falha')+it(d.dht_ok?1:0,'DHT22 · temperatura e umidade do ar')+it(d.bmp_ok?(d.bmp_end==119?2:1):0,d.bmp_ok?(d.bmp_end==119?'BMP280 no endereço 0x77: conferir o fio SDO no GND':'BMP280 · pressão'):(BE[d.bmp_estado]||'BMP280 sem resposta · I²C: '+(d.i2c||'nenhum endereço')+' · nova tentativa a cada 5 s'))+
  it(1,d.registros+' registros nesta sessão'+(d.falhas_sd?' · '+d.falhas_sd+' falhas de gravação':''))+
  it(1,'Ligada há '+tempo(d.uptime_s)+' · '+(RZ[d.reinicio]||'reinício '+d.reinicio))+it(d.memoria_livre>40000?1:2,'Memória livre '+Math.round(d.memoria_livre/1024)+' kB');
 const E={sem_config:[2,'Servidor não configurado'],sem_wifi:[2,'Envio aguardando Wi-Fi local'],sem_cartao:[0,'Envio parado: cartão indisponível'],
  em_dia:[1,'Envio em dia'+(d.envio_ok?' · último às '+hm(d.envio_ok*1e3):'')],enviando:[2,'Enviando registros pendentes…'],
  erro:[0,'Envio com erro '+(d.envio_erro>0?'HTTP '+d.envio_erro:d.envio_erro==-1?'(servidor não respondeu)':'('+d.envio_erro+')')+' · tentando de novo']}[d.envio]||[0,'—'];
 $('cx').innerHTML=it(1,'Rede própria Estacao-Meteo · 192.168.4.1')+
  (d.wifi_ssid?it(d.wifi_ok?1:0,d.wifi_ok?'Wi-Fi '+ESC(d.wifi_ssid)+' · '+d.wifi_ip+' · '+d.wifi_rssi+' dBm':'Conectando a '+ESC(d.wifi_ssid)+'…'):it(2,'Wi-Fi local não configurado'))+
  (d.wifi_ok?it(1,'Endereço na rede local: http://'+d.host+'.local'):'')+it(d.ntp?1:2,d.ntp?'Hora pela internet às '+hm(d.ntp*1e3):'Hora pela internet: ainda não')+it(E[0],E[1])+
  (d.senha_padrao?it(2,'Senha ainda é a de fábrica: troque em Manutenção › Acesso'):'');
 const g=d.dir_tabela;
 $('par1').innerHTML=par([['#Ar (abrigo, DHT22)'],['Temperatura',nf(d.dht_temp,1)+' °C'],['Umidade',nf(d.umidade,1)+' %'],
  ['#Pressão (BMP280, dentro da caixa)'],['Lida pelo sensor',nf(d.pressao,1)+' hPa'],...(d.pressao_est==null?[]:[['Estimada (temp. do abrigo)',nf(d.pressao_est,1)+' hPa · paliativo']]),['Ajuste do sensor',(d.pressao_ajuste>0?'+':'')+nf(d.pressao_ajuste,1)+' hPa'],
  ['No local, ajustada',nf(ajP(d.pressao),1)+' hPa'],['Altitude informada',d.altitude?nf(d.altitude,0)+' m':'não informada'],['Ao nível do mar (calc.)',d.altitude?nf(pAj(d.pressao),1)+' hPa':'—'],
  ['Interior da caixa',nf(d.bmp_temp,1)+' °C'],['Barramento I²C',d.i2c==null?'—':(d.i2c||'nenhum endereço')+(d.bmp_tent?' · '+d.bmp_tent+' tentativas':'')],
  ['BMP280: estado',d.bmp_estado==null?'—':d.bmp_estado+' · modo 0x'+(d.bmp_ctrl|0).toString(16).padStart(2,'0')+(d.bmp_reconf?' · '+d.bmp_reconf+' reconfigurações':'')],
  ['BMP280: medida bruta',d.bmp_estado==null||d.bmp_estado=='ausente'?'—':'P '+d.bmp_bruto_p+' · T '+d.bmp_bruto_t],
  ['#Chuva e vento'],['Basculadas desde que ligou',d.chuva_pulsos+' ('+nf(d.chuva_mm,2)+' mm · 0,25 mm cada)'],['Pulsos de chuva rejeitados',d.chuva_rejeitados==null?'—':d.chuva_rejeitados+(d.chuva_eventos&&d.chuva_eventos.find(e=>e[1]>1)?' · último há '+tempo(d.uptime_s-d.chuva_eventos.find(e=>e[1]>1)[0]):'')],['Contato fechado (último / menor)',d.chuva_dur_ms==null?'—':nf(d.chuva_dur_ms,1)+' / '+nf(d.chuva_dur_min_ms,1)+' ms · mínimo aceito '+d.chuva_fechado_min_ms+' ms'],['Vento agora',nf(d.vento_kmh,1)+' km/h'],
  ['Biruta: leitura ADC',d.bir_adc>=0?d.bir_adc:'—'],['Biruta: tabela Ciclus',g>=0?g+'°':'—'],['Biruta: correção',d.bir_correcao+'°'+(d.bir_invertida?' · sentido invertido':'')],['Direção final',d.direcao>=0?d.direcao+'°':'—']]);
 $('par2').innerHTML=par([['#Identificação'],['Nome',ESC(d.nome)],['ID no servidor',d.id],['Firmware',d.versao],
  ['#Relógio'],['Hora da estação (UTC)',d.epoch?new Date(d.epoch*1e3).toISOString().slice(0,19).replace('T',' '):'—'],['Última hora pela internet',dh(d.ntp)],
  ['#Rede'],['Wi-Fi local',d.wifi_ssid?ESC(d.wifi_ssid):'—'],['IP',d.wifi_ok?d.wifi_ip:'—'],['Sinal',d.wifi_ok?d.wifi_rssi+' dBm':'—'],
  ['#Envio'],['Servidor',d.srv_url?ESC(d.srv_url):'—'],['Token',d.srv_token?'definido':'—'],['Arquivo / posição',d.envio_arq?'V2'+String(d.envio_arq).padStart(6,'0')+'.CSV · byte '+(d.envio_pos||0):'—'],
  ['Enviados nesta sessão',d.envio_qtd],['Último envio aceito',dh(d.envio_ok)],
  ['#Sistema'],['Ligada há',tempo(d.uptime_s)],['Último reinício',RZ[d.reinicio]||d.reinicio],['Memória livre',Math.round(d.memoria_livre/1024)+' kB'],['Registros / falhas no cartão',d.registros+' / '+d.falhas_sd]]);
 $('sdinfo').textContent=d.sd_limpando?'Apagando os registros…':d.sd_limpo?'Última limpeza: '+dh(d.sd_limpo)+' · '+d.sd_removidos+' arquivo(s) apagado(s)':'Nenhuma limpeza feita por esta página.';
 if(!$('fw').dataset.ok){$('fw').dataset.ok=1;$('wssid').value=d.wifi_ssid;$('surl').value=d.srv_url;$('fnome').value=d.nome;$('palt').value=d.altitude;$('paj').value=d.pressao_ajuste||0}
 $('wsenha').placeholder=d.wifi_ssid?'vazio = manter a atual':'senha da rede';$('stok').placeholder=d.srv_token?'definido · vazio = manter':'opcional';
 const dif=d.epoch?Math.round(d.epoch-ultimo/1e3):null,ruim=!d.rtc_ok||d.rtc_osf||dif==null||Math.abs(dif)>60;
 $('rinfo').textContent=!d.rtc_ok?'Relógio sem horário válido: acerte a hora.':d.rtc_osf?'O relógio parou em algum momento: acerte a hora.':'Diferença para este aparelho: '+(dif>0?'+':'')+dif+' s';
 $('bhora').className='p '+(ruim?'a':'o');
 const pb=ponto(d.direcao);$('binfo').textContent=pb?'Leitura agora: '+NM[pb]+' ('+d.direcao+'°) · correção '+d.bir_correcao+'°'+(d.bir_invertida?' · sentido invertido':''):'Biruta sem leitura.';
 $('binv').checked=d.bir_invertida;$('vinfo').textContent='Versão instalada: '+d.versao}

// vistas: # = painel publico; #config = configuracao (pede a senha uma vez por sessao)
let vistaAnt=null;
function vista(){const cfg=location.hash.startsWith('#config')||location.hash.startsWith('#s-'),troca=cfg!==vistaAnt;vistaAnt=cfg;
 if(troca&&!location.hash.startsWith('#s-'))scrollTo(0,0);
 $('ver').hidden=cfg;$('cfg').hidden=!cfg;$('bcfg').hidden=cfg;$('login').hidden=!!senha;$('area').hidden=!senha;$('bsair').hidden=!senha;
 if(cfg){if(!senha)setTimeout(()=>$('adm').focus(),50);else config()}else graficos()}
addEventListener('hashchange',vista);
$('fent').onsubmit=async e=>{e.preventDefault();const s=$('adm').value;$('ment').textContent='Conferindo…';
 try{const r=await fetch('/entrar',{method:'POST',headers:{'X-Senha':s}});if(!r.ok){$('ment').textContent=await r.text();return}
  senha=s;ss('adm',s);$('adm').value='';$('ment').textContent='A mesma senha da rede Estacao-Meteo.';vista()}catch(x){$('ment').textContent='Sem conexão com a estação.'}};
$('bsair').onclick=()=>{senha='';ss('adm',null);location.hash=''};

async function post(url,dados,msg,ok){$(msg).textContent='Enviando…';
 try{const r=await fetch(url,{method:'POST',headers:{'X-Senha':senha},body:new URLSearchParams(dados)});
  if(r.status==401){senha='';ss('adm',null);vista();$('ment').textContent='Senha mudou ou expirou: entre de novo.';return false}
  $(msg).textContent=r.ok?ok:await r.text();if(r.ok)setTimeout(vivo,1500);return r.ok}
 catch(e){$(msg).textContent='Sem conexão com a estação.'}}
$('fp').onsubmit=e=>{e.preventDefault();post('/pressao',{altitude:$('palt').value||0,ajuste:$('paj').value||0},'mp','Salvo.')};
$('fn').onsubmit=e=>{e.preventDefault();post('/config',{nome:$('fnome').value.trim()},'mn','Salvo.')};
$('fw').onsubmit=e=>{e.preventDefault();post('/wifi',{ssid:$('wssid').value,senha:$('wsenha').value},'mw','Salvo. Conectando… confira em Conexões.').then(o=>{if(o)$('wsenha').value=''})};
$('besq').onclick=()=>{if(confirm('Esquecer a rede Wi-Fi local?'))post('/wifi',{esquecer:1},'mw','Rede esquecida.').then(o=>{if(o)$('wssid').value=''})};
$('bscan').onclick=async()=>{$('mw').textContent='Buscando redes…';try{const r=await fetch('/redes');if(!r.ok)throw await r.text();const l=await r.json();
 const vis=new Set(),lr=$('lr');lr.innerHTML='';
 for(const n of l){if(!n.ssid||vis.has(n.ssid))continue;vis.add(n.ssid);
  const b=document.createElement('button');b.type='button';b.innerHTML=ESC(n.ssid)+'<span>'+(n.rssi>-60?'sinal forte':n.rssi>-75?'sinal médio':'sinal fraco')+(n.aberta?' · aberta':'')+'</span>';
  b.onclick=()=>{$('wssid').value=n.ssid;for(const x of lr.children)x.classList.toggle('on',x==b);$('wsenha').focus()};lr.appendChild(b)}
 $('mw').textContent=vis.size?'Toque na rede e digite a senha.':'Nenhuma rede encontrada.'}catch(e){$('mw').textContent=typeof e=='string'?e:'Falha na busca.'}};
$('fs').onsubmit=e=>{e.preventDefault();const re=$('sre').checked;if(re&&!confirm('Reenviar todo o histórico do cartão? O servidor deve ignorar repetidos.'))return;
 post('/servidor',{url:$('surl').value.trim(),token:$('stok').value,reenviar:re?1:0},'ms','Salvo.').then(o=>{if(o){$('stok').value='';$('sre').checked=false}})};
$('bhora').onclick=()=>post('/hora',{epoch:Math.round(Date.now()/1e3)},'mh','Hora atualizada. Confira a diferença acima.');
$('bnorte').onclick=()=>{if(confirm('A biruta está apontando para o norte agora?'))post('/biruta',{acao:'norte'},'mb','Norte calibrado.')};
$('bzero').onclick=()=>{if(confirm('Remover a correção da biruta?'))post('/biruta',{acao:'zerar'},'mb','Correção removida.')};
$('binv').onchange=()=>post('/biruta',{acao:'sentido',invertida:$('binv').checked?1:0},'mb','Sentido salvo.').then(o=>{if(!o&&d)$('binv').checked=d.bir_invertida});
$('fa').onsubmit=e=>{e.preventDefault();const n=$('anova').value;if(n!=$('anova2').value){$('ma').textContent='As duas senhas não conferem.';return}
 post('/senha',{nova:n},'ma','Senha trocada. Reconecte-se à rede Estacao-Meteo com a senha nova.').then(o=>{if(o){senha=n;ss('adm',n);$('anova').value=$('anova2').value=''}})};
$('blsd').onclick=()=>{if(prompt('Apagar TODOS os registros do cartão? Não dá para desfazer.\nDigite APAGAR para confirmar.')!=='APAGAR'){$('msd').textContent='Nada foi apagado.';return}
 post('/limpar_cartao',{confirmar:'APAGAR'},'msd','Pedido aceito. A coleta recomeça no próximo minuto.').then(o=>{if(o){rows.clear();setTimeout(()=>location.reload(),6000)}})};
$('brei').onclick=()=>{if(confirm('Reiniciar a estação?'))post('/reiniciar',{},'mu','Reiniciando… a página volta sozinha.')};
$('fu').onsubmit=e=>{e.preventDefault();const f=$('ubin').files[0];if(!f){$('mu').textContent='Escolha o arquivo .bin.';return}
 if(!confirm('Instalar '+f.name+' ('+Math.round(f.size/1024)+' kB)?'))return;
 const fd=new FormData();fd.append('arquivo',f,f.name);const x=new XMLHttpRequest(),bar=$('ubar');
 x.open('POST','/atualizar');x.setRequestHeader('X-Senha',senha);bar.style.display='block';
 x.upload.onprogress=p=>{if(p.lengthComputable){bar.firstChild.style.width=(p.loaded/p.total*100)+'%';$('mu').textContent='Enviando… '+Math.round(p.loaded/p.total*100)+'%'}};
 x.onload=()=>{bar.style.display='none';$('mu').textContent=x.status==200?'Atualização instalada. A estação está reiniciando; a página volta em cerca de 30 s.':x.responseText||'Falha ('+x.status+').'};
 x.onerror=()=>{bar.style.display='none';$('mu').textContent='A conexão caiu durante o envio. Tente de novo.'};x.send(fd)};

addEventListener('resize',graficos);
tema(ls('tema')||'auto');vista();vivo();hist(24);setInterval(vivo,5000);setInterval(relogio,1000);setInterval(()=>hist(1),60000);
</script>
</body>
</html>)rawliteral";
