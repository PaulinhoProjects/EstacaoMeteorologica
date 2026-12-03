// Service worker do app instalado: abre a pagina sem internet (ultima copia) e mostra as
// notificacoes enviadas pelo servidor (backend/push.js).
'use strict';
const CACHE = 'estacao-v1';
const BASICO = ['/', '/app.js', '/app.css', '/icone.svg', '/icone-192.png', '/manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASICO)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Sempre pela rede; sem conexao, a ultima copia. Dados privados (/api/*) nunca ficam guardados,
// so o resumo publico.
self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.startsWith('/api/') && u.pathname !== '/api/publico') return;
  e.respondWith(fetch(req).then(r => {
    if (r.ok && r.type === 'basic') { const copia = r.clone(); caches.open(CACHE).then(c => c.put(u.pathname === '/index.html' ? '/' : req, copia)); }
    return r;
  }).catch(() => caches.match(req, { ignoreSearch: u.pathname !== '/api/publico' })
    .then(r => r || (req.mode === 'navigate' ? caches.match('/') : Response.error()))));
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { texto: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Estação Meteorológica', {
    body: d.texto || '', icon: '/icone-192.png', badge: '/selo-96.png', lang: 'pt-BR',
    tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => {
    const aberta = l.find(c => new URL(c.url).origin === location.origin);
    return aberta ? aberta.focus() : self.clients.openWindow(url);
  }));
});
