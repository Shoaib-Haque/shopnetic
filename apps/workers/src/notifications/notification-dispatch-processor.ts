import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import { sendNotification, setVapidDetails } from 'web-push';
import { Prisma, type PrismaClient } from '@shopnetic/db';
import {
  REALTIME_NOTIFICATION_CHANNEL,
  findNotificationEventDef,
  isAnonymizedEmail,
  parentEventKey,
  type NotificationChannelType,
  type RealtimeNotificationPush,
} from '@shopnetic/contracts';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import type { SmsProvider } from './sms-provider.js';

export interface NotificationDispatchQueueLike {
  add(
    name: string,
    data: NotificationDispatchJob,
    opts?: { jobId?: string; delay?: number; removeOnComplete?: boolean | number },
  ): Promise<unknown>;
}

export interface NotificationRedisPublisherLike {
  publish(channel: string, message: string): Promise<number>;
}

export interface NotificationDispatchDeps {
  prisma: PrismaClient;
  transporter: Transporter;
  mailFrom: string;
  smsProvider: SmsProvider;
  logger: Logger;
  redisPub?: NotificationRedisPublisherLike;
  dispatchQueue?: NotificationDispatchQueueLike;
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

function clockMinutesInTz(date: Date, timezone: string): number | null {
  try {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
    const [hStr, mStr] = formatted.split(':');
    const mins = Number(hStr) * 60 + Number(mStr);
    return Number.isNaN(mins) ? null : mins;
  } catch {
    return null;
  }
}

export function isWithinQuietHours(
  now: Date,
  start: string | null | undefined,
  end: string | null | undefined,
  timezone: string,
): boolean {
  if (!start || !end) return false;
  const cur = clockMinutesInTz(now, timezone);
  if (cur === null) return false;
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const startMin = (sh ?? 0) * 60 + (sm ?? 0);
  const endMin = (eh ?? 0) * 60 + (em ?? 0);
  if (Number.isNaN(startMin) || Number.isNaN(endMin)) return false;
  if (startMin <= endMin) {
    return cur >= startMin && cur < endMin;
  }
  return cur >= startMin || cur < endMin;
}

/**
 * Computes delay in ms until `quietHoursEnd` in the user's timezone (+ 60s buffer).
 */
export function computeQuietHoursEndDelayMs(
  now: Date,
  start: string | null | undefined,
  end: string | null | undefined,
  timezone: string,
): number {
  const FALLBACK_MS = 60 * 60 * 1000;
  if (!start || !end) return FALLBACK_MS;
  const cur = clockMinutesInTz(now, timezone);
  if (cur === null) return FALLBACK_MS;
  const [eh, em] = end.split(':').map(Number);
  const endMin = (eh ?? 0) * 60 + (em ?? 0);
  if (Number.isNaN(endMin)) return FALLBACK_MS;
  let deltaMin = endMin - cur;
  if (deltaMin <= 0) deltaMin += 24 * 60;
  return (deltaMin + 1) * 60 * 1000;
}

function stripSensitiveFields(payload: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (k === 'deliveryCode' || k === 'staffNote' || k === 'sentBackReason') continue;
    clean[k] = v;
  }
  return clean;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export function processNotificationDispatchJob(
  deps: NotificationDispatchDeps,
): (job: Job<NotificationDispatchJob>) => Promise<void> {
  if (deps.vapid) {
    setVapidDetails(deps.vapid.subject, deps.vapid.publicKey, deps.vapid.privateKey);
  }

  return async (job) => {
    const now = deps.now ? deps.now() : new Date();
    const { eventId, eventKey, accountIds, payload, correlationId, emailTo } = job.data;
    const def = findNotificationEventDef(eventKey);
    const prefEventKey = def?.eventKey ?? parentEventKey(eventKey);
    const channelsToEvaluate: readonly NotificationChannelType[] = def?.channels ?? [
      'in_app',
      'email',
    ];
    const safePayload = stripSensitiveFields(payload ?? {});

    for (const accountId of accountIds) {
      const account = await deps.prisma.account.findUnique({
        where: { id: accountId },
        select: { id: true, email: true },
      });
      if (!account) continue;

      const allAccountPrefs = await deps.prisma.notificationPreference.findMany({
        where: { accountId },
      });
      const eventPrefs = allAccountPrefs.filter((p) => p.eventKey === prefEventKey);
      const prefMap = new Map(eventPrefs.map((p) => [p.channel, p]));

      // Marketing opt-out blocks every channel for marketing events only when all marketing prefs are disabled.
      if (def?.category === 'marketing') {
        const prefByPair = new Map(
          allAccountPrefs.map((p) => [`${p.eventKey}:${p.channel}`, p.enabled]),
        );
        const marketingDef = def;
        const optedOutAll = marketingDef.channels.every(
          (ch) => prefByPair.get(`${marketingDef.eventKey}:${ch}`) === false,
        );
        if (optedOutAll) {
          continue;
        }
      }

      const quietPref =
        eventPrefs.find((p) => p.quietHoursStart && p.quietHoursEnd) ??
        allAccountPrefs.find((p) => p.quietHoursStart && p.quietHoursEnd);

      for (const channel of channelsToEvaluate) {
        if (channel === 'in_app' && safePayload['_skipInApp'] === true) {
          continue;
        }
        // plan/43 BM-D3: an anonymized account has no real address (`.invalid` never delivers).
        if (channel === 'email' && isAnonymizedEmail(emailTo ?? account.email)) continue;

        const isLocked = def?.lockedChannels.includes(channel) ?? false;
        const pref = prefMap.get(channel);
        const defaultEnabled = def ? def.defaultChannels.includes(channel) : true;
        const enabled = isLocked ? true : pref ? pref.enabled : defaultEnabled;
        if (!enabled) continue;

        // Idempotency check on (eventId, accountId, channel)
        const existingDelivery = await deps.prisma.notificationDelivery.findUnique({
          where: { eventId_accountId_channel: { eventId, accountId, channel } },
        });
        if (existingDelivery?.status === 'sent') continue;

        // Digest rate-limit check (1 hour window for digestEligible events)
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

        // Quiet-hours deferral: push & sms (all events) and marketing email; never transactional email or in_app.
        const quietEligible =
          channel === 'push' ||
          channel === 'sms' ||
          (channel === 'email' && def?.category === 'marketing');
        if (
          quietEligible &&
          quietPref &&
          isWithinQuietHours(
            now,
            quietPref.quietHoursStart,
            quietPref.quietHoursEnd,
            quietPref.timezone,
          )
        ) {
          const delayMs = computeQuietHoursEndDelayMs(
            now,
            quietPref.quietHoursStart,
            quietPref.quietHoursEnd,
            quietPref.timezone,
          );
          const scheduledFor = new Date(now.getTime() + delayMs);
          await deps.prisma.notificationDelivery.upsert({
            where: { eventId_accountId_channel: { eventId, accountId, channel } },
            update: { status: 'deferred', scheduledFor },
            create: {
              eventId,
              accountId,
              eventKey,
              channel,
              status: 'deferred',
              scheduledFor,
            },
          });
          if (deps.dispatchQueue) {
            await deps.dispatchQueue.add(
              'dispatch-deferred',
              { eventId, eventKey, accountIds: [accountId], payload, correlationId },
              {
                delay: delayMs,
                jobId: `${eventId}_${accountId}_deferred_${scheduledFor.getTime()}`,
                removeOnComplete: 500,
              },
            );
          }
          continue;
        }

        const requestedLocale =
          typeof safePayload['locale'] === 'string' && safePayload['locale'].trim().length > 0
            ? safePayload['locale'].trim()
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

        const fallbackSubject =
          typeof safePayload['_fallbackSubject'] === 'string'
            ? safePayload['_fallbackSubject']
            : eventKey;
        const fallbackText =
          typeof safePayload['_fallbackText'] === 'string'
            ? safePayload['_fallbackText']
            : JSON.stringify(safePayload);

        const subject = tpl?.subject
          ? renderTemplateString(tpl.subject, safePayload)
          : fallbackSubject;
        const bodyText = tpl ? renderTemplateString(tpl.bodyTemplate, safePayload) : fallbackText;

        let pushSubs: Array<{ id: string; endpoint: string; p256dh: string; auth: string }> = [];
        if (channel === 'push') {
          if (!deps.vapid) continue;
          pushSubs = await deps.prisma.pushSubscription.findMany({
            where: { accountId, revokedAt: null },
            select: { id: true, endpoint: true, p256dh: true, auth: true },
          });
          if (pushSubs.length === 0) continue;
        }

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
          if (channel === 'in_app') {
            const rawInApp =
              typeof safePayload['_inAppPayload'] === 'object' &&
              safePayload['_inAppPayload'] !== null
                ? (safePayload['_inAppPayload'] as Record<string, unknown>)
                : safePayload;
            let createdRow: { id: string; createdAt: Date } | null = null;
            try {
              createdRow = await deps.prisma.notification.create({
                data: {
                  accountId,
                  eventId,
                  type: prefEventKey,
                  payload: rawInApp as Prisma.InputJsonValue,
                },
                select: { id: true, createdAt: true },
              });
            } catch (err: unknown) {
              if (!isUniqueViolation(err)) throw err;
            }
            if (createdRow && deps.redisPub && def) {
              try {
                const unreadCount = await deps.prisma.notification.count({
                  where: { accountId, readAt: null },
                });
                const pushMsg: RealtimeNotificationPush = {
                  accountId,
                  audience: def.audience,
                  notification: {
                    id: createdRow.id,
                    type: prefEventKey as RealtimeNotificationPush['notification']['type'],
                    payload: rawInApp as RealtimeNotificationPush['notification']['payload'],
                    readAt: null,
                    createdAt: createdRow.createdAt.toISOString(),
                  },
                  unreadCount,
                };
                await deps.redisPub.publish(REALTIME_NOTIFICATION_CHANNEL, JSON.stringify(pushMsg));
              } catch (pubErr: unknown) {
                deps.logger.warn(
                  {
                    eventId,
                    accountId,
                    err: pubErr instanceof Error ? pubErr.message : String(pubErr),
                  },
                  'realtime notification publish failed',
                );
              }
            }
          } else if (channel === 'email') {
            const info = await deps.transporter.sendMail({
              from: deps.mailFrom,
              to: emailTo ?? account.email,
              subject,
              text: bodyText,
            });
            providerMessageId = typeof info?.messageId === 'string' ? info.messageId : null;
          } else if (channel === 'push') {
            const pushUrl =
              typeof safePayload['url'] === 'string' && safePayload['url'].startsWith('/')
                ? safePayload['url']
                : '/';
            const pushPayload = JSON.stringify({
              title: subject,
              body: bodyText,
              url: pushUrl,
            });
            let deliveredCount = 0;
            let lastNonGoneErr: unknown = null;
            for (const sub of pushSubs) {
              try {
                await sendNotification(
                  { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                  pushPayload,
                  { TTL: 86400, urgency: 'normal' },
                );
                deliveredCount++;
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
                  deps.logger.warn(
                    {
                      eventId,
                      accountId,
                      subscriptionId: sub.id,
                      err: pushErr instanceof Error ? pushErr.message : String(pushErr),
                    },
                    'web-push delivery to subscription failed',
                  );
                  lastNonGoneErr = pushErr;
                }
              }
            }
            if (deliveredCount === 0 && lastNonGoneErr !== null) {
              throw lastNonGoneErr;
            }
          } else if (channel === 'sms') {
            const phone =
              typeof safePayload['phone'] === 'string' && safePayload['phone'].trim().length > 0
                ? safePayload['phone'].trim()
                : null;
            if (!phone) {
              deps.logger.warn(
                { eventId, accountId, channel },
                'skipping sms notification without phone number',
              );
              continue;
            }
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
