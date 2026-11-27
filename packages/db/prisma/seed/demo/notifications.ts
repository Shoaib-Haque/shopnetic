import { DEFAULT_NOTIFICATION_TEMPLATES } from '@shopnetic/contracts';
import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';

/** Event keys the code sends; every template for another key is retired (old Phase-16 keys,
 * split parent keys, removed events like price_drop). Admin versions of these keys are kept. */
const SEEDED_EVENT_KEYS = [...new Set(DEFAULT_NOTIFICATION_TEMPLATES.map((t) => t.eventKey))];

export async function seedDemoNotifications(
  prisma: PrismaClient,
  _ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  await prisma.notificationTemplate.updateMany({
    where: { eventKey: { notIn: SEEDED_EVENT_KEYS }, isActive: true },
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
