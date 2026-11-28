// Cuecast service worker: wakes the sharing tab when a viewer opens a link.
// The server sends a Web Push; this forwards it to open Cuecast tabs, which connect the viewer.
// No requests are made while nobody is watching.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let data = {};
      try {
        data = event.data ? event.data.json() : {};
      } catch {
        return;
      }
      if (data.type !== 'viewer') return;
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const tab of tabs) tab.postMessage({ type: 'cuecast:viewer', slug: data.slug });

      // Chrome expects a notification unless a Cuecast tab is in front. It doubles as a heads-up.
      if (tabs.some((t) => t.focused)) return;
      const title = String(data.title || 'your recording');
      await self.registration.showNotification(
        tabs.length
          ? 'Someone is watching your recording'
          : 'Someone wants to watch your recording',
        {
          body: tabs.length
            ? `“${title}” is being sent from this browser.`
            : `Open Cuecast to send “${title}”. It's stored on this computer.`,
          tag: `cuecast-viewer-${data.slug}`,
          icon: '/icon-192.png',
          data: { url: tabs.length ? '/dashboard' : '/' },
        },
      );
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    (async () => {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const tab = tabs[0];
      if (tab) return tab.focus();
      return self.clients.openWindow(url);
    })(),
  );
});
