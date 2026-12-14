// Trace — módulo de notificações do Service Worker (carregado por sw.js via importScripts).
// Notificações disparadas pelo service worker aparecem mesmo com o app em segundo plano
// e funcionam no Android (o `new Notification()` da página NÃO funciona em PWAs Android).

const TRACE_ICON = 'public/icon-192.png';

function traceShow(title, opts = {}) {
  return self.registration.showNotification(title, Object.assign({
    body: '',
    icon: TRACE_ICON,
    badge: TRACE_ICON,
    vibrate: [200, 100, 200, 100, 400],
    tag: 'trace-alert',
    renotify: true,              // vibra/toca de novo mesmo se já existir uma com a mesma tag
    requireInteraction: true,    // fica na tela até o usuário tocar
    data: {}
  }, opts));
}

// A página pede para mostrar uma notificação (útil quando a janela está dormindo/oculta)
self.addEventListener('message', event => {
  const msg = event.data || {};
  if (msg.type === 'SHOW_NOTIFICATION') {
    event.waitUntil(traceShow(msg.title || 'Trace', msg.options || {}));
  }
});

// Push do servidor (preparado para uso futuro; hoje o alerta nasce no próprio app)
self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (_) { payload = { title: 'Trace', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(traceShow(payload.title || 'Trace', { body: payload.body || '', data: payload.data || {} }));
});

// Toque na notificação: foca o app aberto ou abre de novo
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const data = event.notification.data || {};
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if ('focus' in c) {
        await c.focus();
        c.postMessage({ type: 'NOTIFICATION_CLICK', data });
        return;
      }
    }
    if (clients.openWindow) await clients.openWindow('./');
  })());
});
