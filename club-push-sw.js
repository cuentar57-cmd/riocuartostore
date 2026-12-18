/* Push-only service worker: deliberately no fetch/cache interception. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
const routes = new Set(['/', '/#sellados', '/#seminuevos', '/#accesorios']);
self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch {}
  const url = routes.has(payload.url) ? payload.url : '/';
  event.waitUntil(self.registration.showNotification(
    typeof payload.title === 'string' ? payload.title.slice(0,70) : 'iPhone Club',
    {body:typeof payload.body === 'string' ? payload.body.slice(0,240) : 'Tenemos novedades para vos.',
     icon:'/club-icon-192.png?v=2',badge:'/club-badge-96.png?v=2',data:{url}}
  ));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = routes.has(event.notification.data?.url) ? event.notification.data.url : '/';
  const url = new URL(path,self.location.origin).href;
  event.waitUntil((async()=>{
    const tabs = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const existing = tabs.find(t=>t.url===url);
    if(existing) return existing.focus();
    // Never navigate an existing administrator tab away from its work.
    return self.clients.openWindow(url);
  })());
});
