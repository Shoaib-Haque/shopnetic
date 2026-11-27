import { DEFAULT_NOTIFICATION_TEMPLATES, NOTIFICATION_EVENT_CATALOG } from '@shopnetic/contracts';
import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';

const LEGACY_PHASE16_TEMPLATE_KEYS = [
  'dispute.opened',
  'dispute.resolved',
  'inventory.low_stock',
  'order.placed',
  'suborder.delivered',
  'suborder.new',
  'suborder.shipped',
];

const SEEDED_EVENT_KEYS = new Set(DEFAULT_NOTIFICATION_TEMPLATES.map((t) => t.eventKey));
const SPLIT_PARENT_EVENT_KEYS = NOTIFICATION_EVENT_CATALOG.map((e) => e.eventKey).filter(
  (k) => !SEEDED_EVENT_KEYS.has(k),
);

export async function seedDemoNotifications(
  prisma: PrismaClient,
  _ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  await prisma.notificationTemplate.updateMany({
    where: {
      eventKey: { in: [...LEGACY_PHASE16_TEMPLATE_KEYS, ...SPLIT_PARENT_EVENT_KEYS] },
      isActive: true,
    },
    data: { isActive: false },
  });

  for (const tpl of DEFAULT_NOTIFICATION_TEMPLATES) {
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
  log.info(
    { count: DEFAULT_NOTIFICATION_TEMPLATES.length },
    'seeded default notification templates',
  );
}
