/// <reference lib="webworker" />
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope;
declare const __BIBLE_VERSION__: string;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/__/, /^\/bible\//] }));

// Bible text is versioned by content hash, so it can be cached forever. Offline downloads fill the same cache.
export const BIBLE_CACHE = `bible-${__BIBLE_VERSION__}`;
registerRoute(({ url }) => url.pathname.startsWith('/bible/'), new CacheFirst({ cacheName: BIBLE_CACHE, plugins: [new CacheableResponsePlugin({ statuses: [200] })] }));

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('bible-') && k !== BIBLE_CACHE).map((k) => caches.delete(k)))),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

// Push: the server sends data-only messages { title, body, link, tag }.
self.addEventListener('push', (event) => {
  let data: Record<string, string> = {};
  try {
    const json = event.data?.json() ?? {};
    data = { ...(json.notification ?? {}), ...(json.data ?? {}) };
  } catch {
    data = { title: event.data?.text() ?? '' };
  }
  if (!data.title) return;
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body ?? '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: data.tag || undefined,
      data: { link: data.link || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link: string = event.notification.data?.link || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const c of clients) {
        if ('focus' in c) {
          void (c as WindowClient).navigate(link);
          return (c as WindowClient).focus();
        }
      }
      return self.clients.openWindow(link);
    }),
  );
});
