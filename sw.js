// Trace Service Worker — fica na RAIZ do site para controlar todo o escopo.
// Notificações (alerta, clique, push) ficam em arquivo separado, mas no MESMO service worker
importScripts('sw-notify.js');

const CACHE = 'trace-v13';
const PRECACHE = [
  './',
  'public/icon-192.png',
  'public/icon-512.png'
];
const CDN = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // allSettled: um arquivo que falhe não impede a instalação
    await Promise.allSettled([
      ...PRECACHE.map(u => c.add(u)),
      ...CDN.map(u => c.add(new Request(u, { mode: 'no-cors' })))
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // API e tiles de mapa/geocodificação: sempre rede (dados em tempo real)
  if (url.pathname.endsWith('api.php') || url.pathname.includes('/api/') ||
      url.hostname.includes('tile') || url.hostname.includes('nominatim') ||
      url.hostname.includes('arcgisonline')) return;

  // Navegação: rede primeiro, cache como fallback offline
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put('./', copy));
        return res;
      }).catch(() => caches.match('./').then(r => r || new Response('<h1>Sem conexão</h1>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })))
    );
    return;
  }

  // manifest nunca passa pelo cache
  if (url.pathname.endsWith('manifest.json')) return;

  // Estáticos: cache imediato + atualização em segundo plano
  e.respondWith(
    caches.match(req).then(cached => {
      const net = fetch(req).then(res => {
        const ct = (res && res.headers && res.headers.get('content-type')) || '';
        const challenge = ct.indexOf('text/html') !== -1 && req.destination !== 'document';  // página de desafio da hospedagem
        if (res && !challenge && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});
