import { describe, expect, it } from 'vitest';
import {
  NOTIFICATION_EVENT_CATALOG,
  notificationPreferenceItemSchema,
  pushSubscriptionInputSchema,
  realtimeGatewayEventSchema,
  upsertNotificationTemplateInputSchema,
} from './notifications.js';

describe('Notification contracts (Batch 16a)', () => {
  it('has unique eventKeys, audience, channels, and labelKey in NOTIFICATION_EVENT_CATALOG', () => {
    const keys = NOTIFICATION_EVENT_CATALOG.map((e) => e.eventKey);
    expect(new Set(keys).size).toBe(keys.length);
    for (const item of NOTIFICATION_EVENT_CATALOG) {
      expect(item.defaultChannels.length).toBeGreaterThan(0);
      expect(item.channels.length).toBeGreaterThan(0);
      expect(item.labelKey.startsWith('events.')).toBe(true);
      expect(['buyer', 'seller']).toContain(item.audience);
    }
  });

  it('validates 24h quietHoursStart/quietHoursEnd and paired bounds', () => {
    expect(
      notificationPreferenceItemSchema.safeParse({
        eventKey: 'order.placed',
        channel: 'email',
        enabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        timezone: 'America/New_York',
      }).success,
    ).toBe(true);

    // Invalid clock time
    expect(
      notificationPreferenceItemSchema.safeParse({
        eventKey: 'order.placed',
        channel: 'email',
        enabled: true,
        quietHoursStart: '25:99',
        quietHoursEnd: '07:00',
      }).success,
    ).toBe(false);

    // Unpaired start without end
    expect(
      notificationPreferenceItemSchema.safeParse({
        eventKey: 'order.placed',
        channel: 'email',
        enabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: null,
      }).success,
    ).toBe(false);
  });

  it('rejects non-https endpoints and fake/wrong-length push keys, accepts real 65B p256dh + 16B auth', () => {
    const validP256dh = Buffer.alloc(65, 4).toString('base64url');
    const validAuth = Buffer.alloc(16, 7).toString('base64url');

    expect(
      pushSubscriptionInputSchema.safeParse({
        endpoint: 'http://push.example.com/sub',
        keys: { p256dh: validP256dh, auth: validAuth },
      }).success,
    ).toBe(false);

    expect(
      pushSubscriptionInputSchema.safeParse({
        endpoint: 'https://fcm.googleapis.com/fcm/send/123',
        keys: { p256dh: 'webpush-client-key', auth: 'webpush-client-auth' },
      }).success,
    ).toBe(false);

    expect(
      pushSubscriptionInputSchema.safeParse({
        endpoint: 'https://fcm.googleapis.com/fcm/send/123',
        keys: { p256dh: validP256dh, auth: validAuth },
      }).success,
    ).toBe(true);

    const pushEvents = NOTIFICATION_EVENT_CATALOG.filter((e) => e.channels.includes('push')).map(
      (e) => e.eventKey,
    );
    expect(pushEvents.sort()).toEqual([
      'buyer.campaign_started',
      'buyer.parcel_delivered',
      'buyer.parcel_picked_up',
      'buyer.payment_refunded',
      'seller.dispute_opened',
      'seller.order_cancelled',
      'seller.order_new',
    ]);
  });

  it('validates realtimeGatewayEventSchema namespaces and template upsert', () => {
    expect(
      realtimeGatewayEventSchema.safeParse({
        namespace: '/catalog',
        room: 'product:123',
        event: 'stock.updated',
        data: { remaining: 3 },
      }).success,
    ).toBe(true);

    expect(
      upsertNotificationTemplateInputSchema.safeParse({
        eventKey: 'order.placed',
        channel: 'email',
        locale: 'en',
        subject: 'Order {{orderNumber}}',
        bodyTemplate: 'Hello {{name}}',
      }).success,
    ).toBe(true);
  });
});
