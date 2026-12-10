/* Private app: no persistent response cache. Data drafts are encrypted per session. */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('rokkiralli-garage-')).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
