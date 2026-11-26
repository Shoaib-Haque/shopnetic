import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import webpush from 'web-push';
import type { PrismaClient } from '@shopnetic/db';
import { NOTIFICATION_EVENT_CATALOG, type NotificationChannelType } from '@shopnetic/contracts';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import type { SmsProvider } from './sms-provider.js';

export interface NotificationDispatchDeps {
  prisma: PrismaClient;
  transporter: Transporter;
  mailFrom: string;
  smsProvider: SmsProvider;
  logger: Logger;
  vapid?: {
    publicKey: string;
    privateKey: string;
    subject: string;
  };
  now?: () => Date;
}

export function renderTemplateString(template: string, data: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, pathKey: string) => {
    const parts = pathKey.split('.');
    let cur: unknown = data;
    for (const part of parts) {
      if (cur === null || typeof cur !== 'object') return '';
      cur = (cur as Record<string, unknown>)[part];
    }
    if (cur === null || cur === undefined) return '';
    if (typeof cur === 'string' || typeof cur === 'number' || typeof cur === 'boolean') {
      return String(cur);
    }
    return '';
  });
}

export function isWithinQuietHours(
  now: Date,
  start: string | null | undefined,
  end: string | null | undefined,
  timezone: string,
): boolean {
  if (!start || !end) return false;
  try {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
    const [hStr, mStr] = formatted.split(':');
    const cur = Number(hStr) * 60 + Number(mStr);
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    const startMin = (sh ?? 0) * 60 + (sm ?? 0);
    const endMin = (eh ?? 0) * 60 + (em ?? 0);
    if (Number.isNaN(cur) || Number.isNaN(startMin) || Number.isNaN(endMin)) return false;
    if (startMin <= endMin) {
      return cur >= startMin && cur < endMin;
    }
    return cur >= startMin || cur < endMin;
  } catch {
    return false;
  }
}

export function processNotificationDispatchJob(
  deps: NotificationDispatchDeps,
): (job: Job<NotificationDispatchJob>) => Promise<void> {
  if (deps.vapid) {
    webpush.setVapidDetails(deps.vapid.subject, deps.vapid.publicKey, deps.vapid.privateKey);
  }

  return async (job) => {
    const now = deps.now ? deps.now() : new Date();
    const { eventId, eventKey, accountIds, payload } = job.data;
    const def = NOTIFICATION_EVENT_CATALOG.find((e) => e.eventKey === eventKey);
    const defaultChannels: readonly NotificationChannelType[] = def?.defaultChannels ?? [
      'in_app',
      'email',
    ];

    for (const accountId of accountIds) {
      const account = await deps.prisma.account.findUnique({
        where: { id: accountId },
        select: { id: true, email: true },
      });
      if (!account) continue;

      const prefs = await deps.prisma.notificationPreference.findMany({
        where: { accountId, eventKey },
      });
      const prefMap = new Map(prefs.map((p) => [p.channel, p]));

      for (const channel of defaultChannels) {
        const pref = prefMap.get(channel);
        const enabled = pref ? pref.enabled : true;
        if (!enabled) continue;

        // Idempotency check on (eventId, accountId, channel)
        const existingDelivery = await deps.prisma.notificationDelivery.findUnique({
          where: { eventId_accountId_channel: { eventId, accountId, channel } },
        });
        if (existingDelivery?.status === 'sent') continue;

        // Digest rate-limit check (1 hour window for digestEligible events like low_stock)
        if (def?.digestEligible) {
          const recent = await deps.prisma.notificationDelivery.findFirst({
            where: {
              accountId,
              eventKey,
              channel,
              status: 'sent',
              sentAt: { gte: new Date(now.getTime() - 60 * 60 * 1000) },
            },
          });
          if (recent) continue;
        }

        // Quiet-hours deferral for external channels
        if (
          channel !== 'in_app' &&
          pref &&
          isWithinQuietHours(now, pref.quietHoursStart, pref.quietHoursEnd, pref.timezone)
        ) {
          await deps.prisma.notificationDelivery.upsert({
            where: { eventId_accountId_channel: { eventId, accountId, channel } },
            update: { status: 'deferred', scheduledFor: new Date(now.getTime() + 60 * 60 * 1000) },
            create: {
              eventId,
              accountId,
              eventKey,
              channel,
              status: 'deferred',
              scheduledFor: new Date(now.getTime() + 60 * 60 * 1000),
            },
          });
          continue;
        }

        const requestedLocale =
          typeof payload['locale'] === 'string' && payload['locale'].trim().length > 0
            ? payload['locale'].trim()
            : 'en';
        const tpl =
          (requestedLocale !== 'en'
            ? await deps.prisma.notificationTemplate.findFirst({
                where: { eventKey, channel, locale: requestedLocale, isActive: true },
                orderBy: { version: 'desc' },
              })
            : null) ??
          (await deps.prisma.notificationTemplate.findFirst({
            where: { eventKey, channel, locale: 'en', isActive: true },
            orderBy: { version: 'desc' },
          }));
        const subject = tpl?.subject
          ? renderTemplateString(tpl.subject, payload)
          : (def?.label ?? eventKey);
        const bodyText = tpl
          ? renderTemplateString(tpl.bodyTemplate, payload)
          : JSON.stringify(payload);

        const delivery = await deps.prisma.notificationDelivery.upsert({
          where: { eventId_accountId_channel: { eventId, accountId, channel } },
          update: { attemptCount: { increment: 1 } },
          create: {
            eventId,
            accountId,
            eventKey,
            channel,
            status: 'pending',
            attemptCount: 1,
          },
        });

        try {
          let providerMessageId: string | null = null;
          if (channel === 'email') {
            const info = await deps.transporter.sendMail({
              from: deps.mailFrom,
              to: account.email,
              subject,
              text: bodyText,
            });
            providerMessageId = typeof info?.messageId === 'string' ? info.messageId : null;
          } else if (channel === 'push') {
            const subs = await deps.prisma.pushSubscription.findMany({
              where: { accountId, revokedAt: null },
            });
            for (const sub of subs) {
              if (!deps.vapid) continue;
              try {
                await webpush.sendNotification(
                  { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                  JSON.stringify({ title: subject, body: bodyText, eventKey }),
                );
              } catch (pushErr: unknown) {
                const statusCode =
                  typeof pushErr === 'object' && pushErr !== null && 'statusCode' in pushErr
                    ? Number((pushErr as { statusCode: unknown }).statusCode)
                    : 0;
                if (statusCode === 404 || statusCode === 410) {
                  await deps.prisma.pushSubscription.update({
                    where: { id: sub.id },
                    data: { revokedAt: new Date() },
                  });
                } else {
                  throw pushErr;
                }
              }
            }
          } else if (channel === 'sms') {
            const phone = typeof payload['phone'] === 'string' ? payload['phone'] : account.email;
            const res = await deps.smsProvider.send({ to: phone, text: bodyText });
            providerMessageId = res.messageId;
          }

          await deps.prisma.notificationDelivery.update({
            where: { id: delivery.id },
            data: {
              status: 'sent',
              providerMessageId,
              sentAt: now,
              lastError: null,
            },
          });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          await deps.prisma.notificationDelivery.update({
            where: { id: delivery.id },
            data: {
              status: delivery.attemptCount >= 4 ? 'dead_letter' : 'failed',
              lastError: msg.slice(0, 500),
            },
          });
          deps.logger.warn(
            { eventId, accountId, channel, err: msg },
            'notification channel failed',
          );
          throw err;
        }
      }
    }
  };
}
