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
    eventKey: 'seller.order_new',
    channel: 'email',
    locale: 'en',
    subject: 'New order {{orderNumber}}',
    bodyTemplate: '{{intro}}\n\n{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.order_new',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'New parcel order {{orderNumber}} received.',
  },
  {
    eventKey: 'buyer.order_confirmed',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} confirmed by {{sellerName}}',
    bodyTemplate:
      '{{sellerName}} confirmed your order and is getting it ready.\n\n{{itemsText}}\n\n{{cardParagraph}}{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_confirmed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} confirmed by {{sellerName}}.',
  },
  {
    eventKey: 'buyer.parcel_picked_up',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate:
      'Your parcel from {{sellerName}} is on its way.\n\n{{itemsText}}\n\n{{deliveryCodeNote}}{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_picked_up',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Parcel for order {{orderNumber}} is on its way.',
  },
  {
    eventKey: 'buyer.parcel_picked_up',
    channel: 'push',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate: 'Your parcel from {{sellerName}} is on its way.',
  },
  {
    eventKey: 'buyer.attempt_failed',
    channel: 'email',
    locale: 'en',
    subject: '{{attemptSubject}}',
    bodyTemplate:
      'We could not deliver your parcel from {{sellerName}} because {{whyReason}}.\n\n{{nextStepText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.attempt_failed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Delivery attempt #{{attemptNo}} failed for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.parcel_returning',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is coming back',
    bodyTemplate:
      '{{returningReasonText}}\n\n{{itemsText}}\n\nWhen you have it, mark it as received back.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.parcel_returning',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Parcel for order {{orderNumber}} is coming back.',
  },
  {
    eventKey: 'buyer.parcel_stopped',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: parcel from {{sellerName}} stopped',
    bodyTemplate:
      'We stopped the delivery of your parcel from {{sellerName}}. It goes back to the seller.\n\n{{itemsText}}\n\n{{refundText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_delivered',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} was delivered',
    bodyTemplate:
      'Your parcel from {{sellerName}} was delivered.\n\n{{itemsText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_delivered',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} was delivered.',
  },
  {
    eventKey: 'buyer.parcel_delivered',
    channel: 'push',
    locale: 'en',
    subject: 'Order {{orderNumber}} was delivered',
    bodyTemplate: 'Your parcel from {{sellerName}} was delivered.',
  },
  {
    eventKey: 'buyer.order_cancelled',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: parcel from {{sellerName}} cancelled',
    bodyTemplate: '{{cancelIntro}}\n\n{{itemsText}}\n\n{{moneyText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_cancelled',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} from {{sellerName}} was cancelled.',
  },
  {
    eventKey: 'seller.order_cancelled',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} was cancelled',
    bodyTemplate:
      '{{cancelIntro}}\n\n{{reasonBlock}}{{itemsText}}\n\n{{restockBlock}}{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.order_cancelled',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} was cancelled.',
  },
  {
    eventKey: 'buyer.payment_refunded',
    channel: 'email',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate:
      'We refunded {{amountFormatted}} to your card for your parcel from {{sellerName}}. Your bank may need a few days to show it.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.payment_refunded',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Refund of {{amountFormatted}} issued for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_refund_failed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Refund failed for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_declined',
    channel: 'email',
    locale: 'en',
    subject: 'Payment problem with order {{orderNumber}}',
    bodyTemplate:
      'We could not charge {{amountFormatted}} to your card for your parcel from {{sellerName}}. You were not charged and the parcel was not sent.\n\n{{nextText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.payment_declined',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Payment declined for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.payment_declined',
    channel: 'email',
    locale: 'en',
    subject: 'Payment declined for order {{orderNumber}}',
    bodyTemplate: '{{declinedIntro}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.payment_declined',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Buyer payment declined for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.ship_by_reminder',
    channel: 'email',
    locale: 'en',
    subject: '{{reminderSubject}}',
    bodyTemplate: '{{reminderIntro}}\n\n{{shipByBlock}}{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.ship_by_reminder',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Ship-by reminder for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.hold_expiring',
    channel: 'email',
    locale: 'en',
    subject: 'Action needed: card hold for order {{orderNumber}} expires in 2 days',
    bodyTemplate:
      "The buyer's card hold expires in 2 days. Please pack this order soon so it can be picked up before it is cancelled.\n\n{{itemsText}}\n\n{{sellerLink}}\n",
  },
  {
    eventKey: 'seller.hold_expiring',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Card hold for order {{orderNumber}} expires in 2 days.',
  },
  {
    eventKey: 'seller.escrow_released',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Escrow funds released for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.dispute_opened',
    channel: 'email',
    locale: 'en',
    subject: 'A-to-Z dispute {{caseNumber}} opened',
    bodyTemplate:
      'Dispute {{caseNumber}} has been opened for order {{orderNumber}}. Please respond within 72 hours.\n',
  },
  {
    eventKey: 'seller.dispute_opened',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Dispute {{caseNumber}} opened for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.dispute_opened',
    channel: 'push',
    locale: 'en',
    subject: 'Dispute {{caseNumber}} opened',
    bodyTemplate: 'A-to-Z dispute opened for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_refunded',
    channel: 'push',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate: 'We refunded {{amountFormatted}} for your parcel from {{sellerName}}.',
  },
  {
    eventKey: 'seller.order_new',
    channel: 'push',
    locale: 'en',
    subject: 'New order {{orderNumber}}',
    bodyTemplate: 'You received a new parcel order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.order_cancelled',
    channel: 'push',
    locale: 'en',
    subject: 'Order {{orderNumber}} was cancelled',
    bodyTemplate: 'Order {{orderNumber}} was cancelled.',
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
      // Never overwrite admin-edited v1 or newer versions on re-seed.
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
