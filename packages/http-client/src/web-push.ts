export type WebPushStatus = 'unsupported' | 'denied' | 'enabled' | 'disabled';

export interface WebPushSubscribeResult {
  ok: true;
  subscription: { id: string; endpoint: string; createdAt: string };
}

export type WebPushSubscribeError = {
  ok: false;
  reason: 'unsupported' | 'denied' | 'no_vapid_key' | 'failed';
};

/**
 * Converts a URL-safe base64 VAPID public key string into a `Uint8Array`
 * suitable for `PushManager.subscribe({ applicationServerKey })`.
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function getWebPushStatus(): Promise<WebPushStatus> {
  if (!isWebPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!reg) return 'disabled';
    const sub = await reg.pushManager.getSubscription();
    return sub ? 'enabled' : 'disabled';
  } catch {
    return 'disabled';
  }
}

export async function getCurrentPushEndpoint(): Promise<string | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!reg) return null;
    const sub = await reg.pushManager.getSubscription();
    return sub?.endpoint ?? null;
  } catch {
    return null;
  }
}

/**
 * Registers `/sw.js`, requests notification permission, fetches the server VAPID public key,
 * creates a real PushManager subscription, and saves it on the backend.
 */
export async function enableWebPush(opts: {
  publicKeyUrl: string;
  subscribeUrl: string;
}): Promise<WebPushSubscribeResult | WebPushSubscribeError> {
  if (!isWebPushSupported()) return { ok: false, reason: 'unsupported' };
  try {
    const permission =
      Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') {
      return { ok: false, reason: 'denied' };
    }

    const keyRes = await fetch(opts.publicKeyUrl, { cache: 'no-store' });
    if (!keyRes.ok) return { ok: false, reason: 'no_vapid_key' };
    const keyJson = (await keyRes.json().catch(() => null)) as {
      data?: { publicKey?: string | null };
    } | null;
    const publicKey = keyJson?.data?.publicKey;
    if (!publicKey) return { ok: false, reason: 'no_vapid_key' };

    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    const sub =
      existing ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      }));
    const raw = sub.toJSON();
    const endpoint = raw.endpoint ?? sub.endpoint;
    const p256dh = raw.keys?.['p256dh'];
    const auth = raw.keys?.['auth'];
    if (!endpoint || !p256dh || !auth) return { ok: false, reason: 'failed' };

    const res = await fetch(opts.subscribeUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        endpoint,
        keys: { p256dh, auth },
        userAgent: navigator.userAgent,
      }),
    });
    const json = (await res.json().catch(() => null)) as {
      data?: { id: string; endpoint: string; createdAt: string };
    } | null;
    if (!res.ok || !json?.data) return { ok: false, reason: 'failed' };
    return { ok: true, subscription: json.data };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export async function unsubscribeBrowserPush(): Promise<string | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!reg) return null;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return null;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    return endpoint;
  } catch {
    return null;
  }
}

export async function disableWebPush(opts: {
  unsubscribeUrl: string;
  fallbackEndpoint?: string;
}): Promise<string | null> {
  const browserEndpoint = await unsubscribeBrowserPush();
  const endpoint = browserEndpoint ?? opts.fallbackEndpoint ?? null;
  if (!endpoint) return null;
  await fetch(opts.unsubscribeUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });
  return endpoint;
}
