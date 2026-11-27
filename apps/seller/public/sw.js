/* global self */
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { title: 'Shopnetic Seller', body: event.data.text() };
  }
  const title =
    typeof payload.title === 'string' && payload.title ? payload.title : 'Shopnetic Seller';
  const body = typeof payload.body === 'string' ? payload.body : '';
  const icon = typeof payload.icon === 'string' && payload.icon ? payload.icon : '/favicon.ico';
  const rawUrl =
    typeof payload.url === 'string'
      ? payload.url
      : payload.data && typeof payload.data.url === 'string'
        ? payload.data.url
        : '/';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon,
      data: { url: rawUrl },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/';

  let targetUrl = self.location.origin + '/';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin === self.location.origin) {
      targetUrl = parsed.href;
    }
  } catch {
    targetUrl = self.location.origin + '/';
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url === targetUrl && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
