// Service worker of 知筑: only for push notices. It caches nothing, so pages always come from the server.
// The message arrives encrypted for this browser; the browser decrypts it before this code sees it.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: '知筑', body: event.data ? event.data.text() : '' }; }
  const link = typeof data.link === 'string' && data.link.startsWith('/') ? data.link : '/';
  event.waitUntil(self.registration.showNotification(String(data.title || '知筑').slice(0, 120), {
    body: String(data.body || '').slice(0, 300), tag: String(data.tag || 'zhizhu'), renotify: true,
    icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { link },
  }));
});
// Opening a notice: bring a 知筑 window forward on that page, or open one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.link || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of windows) if (w.url.startsWith(self.location.origin)) { await w.focus(); return w.navigate(target).catch(() => {}); }
    return self.clients.openWindow(target);
  })());
});
