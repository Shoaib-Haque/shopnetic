// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

function loadServiceWorker() {
  const listeners = new Map<string, (event: unknown) => void>();
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const matchAll = vi.fn().mockResolvedValue([]);
  const openWindow = vi.fn().mockResolvedValue(undefined);

  const selfObj = {
    location: { origin: 'http://localhost:3000' },
    registration: { showNotification },
    clients: { matchAll, openWindow },
    addEventListener(type: string, fn: (event: unknown) => void) {
      listeners.set(type, fn);
    },
  };

  const swCode = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
  vm.runInNewContext(swCode, { self: selfObj, URL });

  return { listeners, showNotification, matchAll, openWindow };
}

describe('Service Worker sw.js (Batch 6)', () => {
  it('shows notification on push event with title, body, icon, and url', async () => {
    const { listeners, showNotification } = loadServiceWorker();
    const pushHandler = listeners.get('push');
    expect(pushHandler).toBeTypeOf('function');

    let waitPromise: Promise<unknown> | undefined;
    pushHandler!({
      data: {
        json: () => ({
          title: 'Order SN-1 is on its way',
          body: 'Your parcel from Acme is on its way.',
          url: '/en/account/orders/SN-1',
        }),
      },
      waitUntil: (p: Promise<unknown>) => {
        waitPromise = p;
      },
    });

    await waitPromise;
    expect(showNotification).toHaveBeenCalledWith('Order SN-1 is on its way', {
      body: 'Your parcel from Acme is on its way.',
      icon: '/favicon.ico',
      data: { url: '/en/account/orders/SN-1' },
    });
  });

  it('opens same-origin URL on notificationclick and refuses foreign-origin URLs', async () => {
    const { listeners, openWindow } = loadServiceWorker();
    const clickHandler = listeners.get('notificationclick');
    expect(clickHandler).toBeTypeOf('function');

    // Same-origin relative path
    let p1: Promise<unknown> | undefined;
    clickHandler!({
      notification: { close: vi.fn(), data: { url: '/en/account/orders/SN-1' } },
      waitUntil: (p: Promise<unknown>) => {
        p1 = p;
      },
    });
    await p1;
    expect(openWindow).toHaveBeenCalledWith('http://localhost:3000/en/account/orders/SN-1');

    // Foreign-origin phishing URL -> falls back to safe origin root
    openWindow.mockClear();
    let p2: Promise<unknown> | undefined;
    clickHandler!({
      notification: { close: vi.fn(), data: { url: 'https://evil.example.com/steal' } },
      waitUntil: (p: Promise<unknown>) => {
        p2 = p;
      },
    });
    await p2;
    expect(openWindow).toHaveBeenCalledWith('http://localhost:3000/');
  });
});
