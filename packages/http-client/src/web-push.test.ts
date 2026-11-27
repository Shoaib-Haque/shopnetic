// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableWebPush, getWebPushStatus, urlBase64ToUint8Array } from './web-push.js';

describe('web-push client helper (Batch 6)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('converts base64url VAPID key to Uint8Array', () => {
    const raw = Buffer.alloc(65, 9).toString('base64url');
    const bytes = urlBase64ToUint8Array(raw);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(9);
  });

  it('returns unsupported when PushManager or serviceWorker is unavailable', async () => {
    // jsdom lacks PushManager/serviceWorker by default
    expect(await getWebPushStatus()).toBe('unsupported');
    expect(
      await enableWebPush({
        publicKeyUrl: '/api/notifications/push/public-key',
        subscribeUrl: '/api/notifications/push/subscribe',
      }),
    ).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('returns denied when Notification.requestPermission is denied', async () => {
    Object.defineProperty(window, 'PushManager', { value: function () {}, configurable: true });
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { register: vi.fn(), getRegistration: vi.fn() },
      configurable: true,
    });
    vi.stubGlobal('Notification', {
      permission: 'default',
      requestPermission: vi.fn().mockResolvedValue('denied'),
    });

    const res = await enableWebPush({
      publicKeyUrl: '/api/notifications/push/public-key',
      subscribeUrl: '/api/notifications/push/subscribe',
    });
    expect(res).toEqual({ ok: false, reason: 'denied' });
  });

  it('registers sw.js, subscribes with VAPID key, and posts real subscription when granted', async () => {
    const p256dh = Buffer.alloc(65, 3).toString('base64url');
    const auth = Buffer.alloc(16, 5).toString('base64url');
    const vapidPub = Buffer.alloc(65, 2).toString('base64url');

    const subscribe = vi.fn().mockResolvedValue({
      endpoint: 'https://fcm.googleapis.com/fcm/send/real-1',
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/real-1',
        keys: { p256dh, auth },
      }),
    });
    const reg = {
      pushManager: {
        getSubscription: vi.fn().mockResolvedValue(null),
        subscribe,
      },
    };
    const register = vi.fn().mockResolvedValue(reg);

    Object.defineProperty(window, 'PushManager', { value: function () {}, configurable: true });
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        register,
        getRegistration: vi.fn().mockResolvedValue(reg),
        ready: Promise.resolve(reg),
      },
      configurable: true,
    });
    vi.stubGlobal('Notification', {
      permission: 'default',
      requestPermission: vi.fn().mockResolvedValue('granted'),
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { publicKey: vapidPub } })))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: 'sub-1',
              endpoint: 'https://fcm.googleapis.com/fcm/send/real-1',
              createdAt: '2026-11-27T00:00:00Z',
            },
          }),
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const res = await enableWebPush({
      publicKeyUrl: '/api/notifications/push/public-key',
      subscribeUrl: '/api/notifications/push/subscribe',
    });

    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(subscribe).toHaveBeenCalledWith(
      expect.objectContaining({
        userVisibleOnly: true,
        applicationServerKey: expect.any(Uint8Array),
      }),
    );
    expect(res).toEqual({
      ok: true,
      subscription: {
        id: 'sub-1',
        endpoint: 'https://fcm.googleapis.com/fcm/send/real-1',
        createdAt: '2026-11-27T00:00:00Z',
      },
    });
  });
});
