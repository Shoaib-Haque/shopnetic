import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';

interface DefaultTemplateSeed {
  eventKey: string;
  channel: 'in_app' | 'email' | 'push' | 'sms';
  locale: string;
  subject: string | null;
  bodyTemplate: string;
}

const DEFAULT_TEMPLATES: readonly DefaultTemplateSeed[] = [
  {
    eventKey: 'order.placed',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} confirmed',
    bodyTemplate:
      'Thank you for your order {{orderNumber}}. We have received your order and will notify you when it ships.',
  },
  {
    eventKey: 'order.placed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} placed successfully.',
  },
  {
    eventKey: 'suborder.shipped',
    channel: 'email',
    locale: 'en',
    subject: 'Your parcel from {{sellerName}} has shipped ({{orderNumber}})',
    bodyTemplate:
      'Good news! Your parcel for order {{orderNumber}} from {{sellerName}} is on the way.',
  },
  {
    eventKey: 'suborder.shipped',
    channel: 'push',
    locale: 'en',
    subject: 'Parcel shipped',
    bodyTemplate: 'Order {{orderNumber}} from {{sellerName}} is out for delivery.',
  },
  {
    eventKey: 'suborder.delivered',
    channel: 'email',
    locale: 'en',
    subject: 'Delivered: order {{orderNumber}}',
    bodyTemplate: 'Your parcel for order {{orderNumber}} has been delivered.',
  },
  {
    eventKey: 'suborder.new',
    channel: 'email',
    locale: 'en',
    subject: 'New order {{orderNumber}} ready to pack',
    bodyTemplate: 'You received a new parcel order {{orderNumber}}. Please confirm and pack it.',
  },
  {
    eventKey: 'inventory.low_stock',
    channel: 'email',
    locale: 'en',
    subject: 'Low stock alert ({{count}} SKU(s))',
    bodyTemplate:
      'One or more of your active offers are running low on stock. Please replenish inventory.',
  },
  {
    eventKey: 'dispute.opened',
    channel: 'email',
    locale: 'en',
    subject: 'A-to-Z dispute {{caseNumber}} opened',
    bodyTemplate:
      'Dispute {{caseNumber}} has been opened for order {{orderNumber}}. Please respond within 72 hours.',
  },
  {
    eventKey: 'dispute.resolved',
    channel: 'email',
    locale: 'en',
    subject: 'Dispute {{caseNumber}} resolved',
    bodyTemplate: 'Dispute {{caseNumber}} has been resolved: {{resolutionSummary}}.',
  },
  {
    eventKey: 'price_drop',
    channel: 'push',
    locale: 'en',
    subject: 'Price drop alert',
    bodyTemplate: '{{productTitle}} in your wishlist just dropped in price.',
  },
];

export async function seedDemoNotifications(
  prisma: PrismaClient,
  _ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  for (const tpl of DEFAULT_TEMPLATES) {
    await prisma.notificationTemplate.upsert({
      where: {
        eventKey_channel_locale_version: {
          eventKey: tpl.eventKey,
          channel: tpl.channel,
          locale: tpl.locale,
          version: 1,
        },
      },
      update: {},
      create: {
        eventKey: tpl.eventKey,
        channel: tpl.channel,
        locale: tpl.locale,
        version: 1,
        subject: tpl.subject,
        bodyTemplate: tpl.bodyTemplate,
        isActive: true,
      },
    });
  }
  log.info({ count: DEFAULT_TEMPLATES.length }, 'seeded default notification templates');
}
