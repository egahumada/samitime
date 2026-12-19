const CACHE_NAME = 'samitime-shell-v21-manual-months-milu-visits';

const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/src/styles/tokens.css',
  '/src/styles/app.css',
  '/src/app.js',
  '/src/config.js',
  '/src/domain/shifts.js',
  '/src/domain/calendar.js',
  '/src/domain/visits.js',
  '/src/domain/activities.js',
  '/src/domain/household.js',
  '/src/domain/export.js',
  '/src/domain/notifications.js',
  '/src/state/store.js',
  '/src/services/theme.js',
  '/src/services/pwa.js',
  '/src/services/pattern-lock.js',
  '/src/services/supabase-auth.js',
  '/src/services/supabase-db.js',
  '/src/services/shifts-db.js',
  '/src/services/calendar-sources.js',
  '/src/services/visits-db.js',
  '/src/services/activities-db.js',
  '/src/services/household-db.js',
  '/src/services/pdf-generator.js',
  '/src/services/calendar-export.js',
  '/src/services/notifications-db.js',
  '/src/services/sami-behavior.js',
  '/src/ui/icons.js',
  '/src/ui/components/navigation.js',
  '/src/ui/components/pattern-pad.js',
  '/src/ui/components/sami-companion.js',
  '/src/ui/components/toast.js',
  '/src/ui/views/auth-view.js',
  '/src/ui/views/lock-view.js',
  '/src/ui/views/home-view.js',
  '/src/ui/views/shifts-view.js',
  '/src/ui/views/calendar-view.js',
  '/src/ui/views/visits-view.js',
  '/src/ui/views/activities-view.js',
  '/src/ui/views/settings-view.js',
  '/src/ui/views/invite-modal.js',
  '/src/ui/views/export-modal.js',
  '/src/ui/views/notifications-modal.js',
  '/assets/character/pose-ready.png',
  '/assets/character/pose-celebrating.png',
  '/assets/character/pose-thumbsup.png',
  '/assets/character/pose-pointing.png',
  '/assets/character/pose-cheering.png',
  '/assets/character/pose-diving.png',
  '/assets/character/pose-kicking.png',
  '/assets/character/pose-running.png',
  '/icons/icon.svg',
  '/icons/icon-180.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache Supabase Auth/REST requests or cross-origin API calls
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/auth/') || url.pathname.startsWith('/rest/')) return;

  // Network-first for navigation, JS/CSS source code, and runtime config so updates take effect cleanly
  if (
    request.mode === 'navigate' ||
    url.pathname === '/index.html' ||
    url.pathname.startsWith('/src/')
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && url.pathname !== '/src/config.js') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || (request.mode === 'navigate' ? caches.match('/index.html') : undefined))
        )
    );
    return;
  }

  // Stale-while-revalidate for static assets
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification?.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      if (clients.length > 0) {
        return clients[0].focus();
      }
      return self.clients.openWindow('/');
    })
  );
});
