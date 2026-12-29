import { createMailPause } from '../mail/mail-pause.js';
import type { EmailRenderer } from '../mail/email-renderer.js';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import { sendNotification, setVapidDetails } from 'web-push';
import { z } from 'zod';
import { Prisma, type PrismaClient } from '@shopnetic/db';
import {
  REALTIME_NOTIFICATION_CHANNEL,
  findNotificationEventDef,
  isAnonymizedEmail,
  notificationTypePrefix,
  parentEventKey,
  sellerNoticePermission,
  type NotificationChannelType,
  type RealtimeNotificationPush,
} from '@shopnetic/contracts';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import { isPermanentRefusal, sendErrorText } from '../mail/send-failure.js';
import { noticeMembers } from '../sellers/notice-members.js';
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

export const DOC_WAIT_DELAY_MS = 60_000;
export const DOC_WAIT_LIMIT_MS = 15 * 60 * 1000;

export const attachDocumentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('invoice'), subOrderId: z.string().uuid() }),
  z.object({
    kind: z.literal('credit_note'),
    subOrderId: z.string().uuid(),
    refundId: z.string().uuid(),
  }),
]);
export type AttachDocumentRef = z.infer<typeof attachDocumentSchema>;

export interface StoredDocumentInfo {
  number: string;
  pdfKey: string | null;
}

export type DocumentLookup = (ref: AttachDocumentRef) => Promise<StoredDocumentInfo | null>;

export interface DocumentBufferStore {
  readBuffer(key: string): Promise<Buffer | null>;
}

export interface NotificationDispatchDeps {
  prisma: PrismaClient;
  transporter: Transporter;
  mailFrom: string;
  smsProvider: SmsProvider;
  logger: Logger;
  redisPub?: NotificationRedisPublisherLike;
  dispatchQueue?: NotificationDispatchQueueLike;
  /** Without it, or when it gives `null`, the email has only its text part. */
  renderEmail?: EmailRenderer;
  storage?: DocumentBufferStore;
  findDocument?: DocumentLookup;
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
    if (
      k === 'deliveryCode' ||
      k === 'returnCode' ||
      k === 'staffNote' ||
      k === 'sentBackReason' ||
      k === '_attachDocument' ||
      k === '_docWaitSince' ||
      k === '_onlyChannel'
    ) {
      continue;
    }
    clean[k] = v;
  }
  return clean;
}

/**
 * plan/53 SD-T45: a shop notice to the owner also goes to the members who work in that area. Each
 * member gets an own job, so one address that fails does not hold up the others.
 */
async function queueForMembers(
  deps: NotificationDispatchDeps,
  data: NotificationDispatchJob,
): Promise<void> {
  const permission = sellerNoticePermission(data.eventKey);
  if (!permission || !deps.dispatchQueue) return;
  const { emailTo: _ownerAddress, accountIds, ...rest } = data;
  for (const ownerAccountId of accountIds) {
    for (const m of await noticeMembers(deps.prisma, { ownerAccountId }, permission)) {
      if (accountIds.includes(m.accountId)) continue;
      // Own event id: a member who bought from the shop also gets the buyer's notice of the event.
      const eventId = `${data.eventId}_member`;
      await deps.dispatchQueue.add(
        'dispatch',
        { ...rest, eventId, accountIds: [m.accountId], memberOfSellerId: m.sellerId },
        {
          jobId: `${eventId}_${m.accountId}_${data.eventKey}`.replace(/:/g, '_'),
          removeOnComplete: 500,
        },
      );
    }
  }
}

/** Still a member with that area, now that the notice goes out? */
async function memberStillGetsIt(
  deps: NotificationDispatchDeps,
  sellerId: string,
  memberAccountId: string | undefined,
  eventKey: string,
): Promise<boolean> {
  const permission = sellerNoticePermission(eventKey);
  if (!permission || !memberAccountId) return false;
  return (await noticeMembers(deps.prisma, { sellerId, memberAccountId }, permission)).length > 0;
}

/**
 * A message that says something wrong by now. The day before and day of reminders speak of "today"
 * and "tomorrow"; "inspect within 24 hours" is wrong some hours later. The bell keeps them all.
 */
export function isTooLate(eventKey: string, dueAt: Date, now: Date): boolean {
  if (eventKey.startsWith('seller.ship_by_reminder')) {
    return dueAt.toISOString().slice(0, 10) !== now.toISOString().slice(0, 10);
  }
  if (eventKey === 'seller.return_inspect_reminder') {
    return now.getTime() - dueAt.getTime() > 4 * 3_600_000;
  }
  return false;
}

/** Bells that share one unread entry, and what they share: the chat, or the buyer's question. */
const ONE_UNREAD_PER: Partial<Record<string, string>> = {
  'buyer.message_new': 'threadId',
  'seller.message_new': 'threadId',
  'buyer.question_answered': 'questionId',
};

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/**
 * The message is out: a database error here must not send it again, so it is tried a few times and
 * then only logged. A crash in between sends it twice, as before.
 */
async function markSent(
  deps: NotificationDispatchDeps,
  delivery: { id: string; eventId: string; channel: NotificationChannelType },
  providerMessageId: string | null,
  sentAt: Date,
): Promise<void> {
  for (let tryNo = 1; tryNo <= 3; tryNo++) {
    try {
      await deps.prisma.notificationDelivery.update({
        where: { id: delivery.id },
        data: { status: 'sent', providerMessageId, sentAt, lastError: null },
      });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, tryNo * 200));
    }
  }
  deps.logger.error(
    { eventId: delivery.eventId, channel: delivery.channel },
    'message sent but not marked as sent',
  );
}

export function processNotificationDispatchJob(
  deps: NotificationDispatchDeps,
): (job: Job<NotificationDispatchJob>) => Promise<void> {
  if (deps.vapid) {
    setVapidDetails(deps.vapid.subject, deps.vapid.publicKey, deps.vapid.privateKey);
  }

  const sendUnlessPaused = createMailPause();

  return async (job) => {
    const now = deps.now ? deps.now() : new Date();
    const { eventId, eventKey, accountIds, payload, correlationId, emailTo, memberOfSellerId } =
      job.data;
    // When it was meant to go out: a message held back by quiet hours is not late.
    const dueAt = new Date((job.timestamp ?? now.getTime()) + (job.opts?.delay ?? 0));
    /** One channel that fails does not hold up the others; the job is tried again at the end. */
    let failure: unknown = null;
    const def = findNotificationEventDef(eventKey);
    const prefEventKey = def?.eventKey ?? parentEventKey(eventKey);
    const channelsToEvaluate: readonly NotificationChannelType[] = def?.channels ?? [
      'in_app',
      'email',
    ];
    const safePayload = stripSensitiveFields(payload ?? {});
    const onlyChannel = payload?.['_onlyChannel'] === 'email' ? 'email' : null;
    const lookupDocument: DocumentLookup =
      deps.findDocument ??
      (async (ref) => {
        const docModel = (deps.prisma as Partial<PrismaClient>).document;
        if (!docModel) return null;
        return ref.kind === 'invoice'
          ? docModel.findFirst({
              where: { kind: 'invoice', subOrderId: ref.subOrderId },
              select: { number: true, pdfKey: true },
            })
          : docModel.findFirst({
              where: { kind: 'credit_note', refundId: ref.refundId },
              select: { number: true, pdfKey: true },
            });
      });

    if (memberOfSellerId) {
      if (!(await memberStillGetsIt(deps, memberOfSellerId, accountIds[0], eventKey))) return;
    } else if (job.name !== 'dispatch-deferred') {
      await queueForMembers(deps, job.data);
    }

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
        if (onlyChannel && channel !== onlyChannel) {
          continue;
        }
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
        // Refused for good on an earlier try.
        if (existingDelivery?.status === 'dead_letter') continue;
        // A later job of its own sends this one; a second try of this job must not add another.
        if (
          existingDelivery?.status === 'deferred' &&
          existingDelivery.scheduledFor !== null &&
          existingDelivery.scheduledFor > now &&
          job.name !== 'dispatch-deferred'
        ) {
          continue;
        }
        if ((channel === 'email' || channel === 'push') && isTooLate(eventKey, dueAt, now)) {
          await deps.prisma.notificationDelivery.upsert({
            where: { eventId_accountId_channel: { eventId, accountId, channel } },
            update: { status: 'dead_letter', lastError: 'too late to send' },
            create: {
              eventId,
              accountId,
              eventKey,
              channel,
              status: 'dead_letter',
              lastError: 'too late to send',
            },
          });
          deps.logger.warn({ jobId: job.id, eventId, eventKey, channel }, 'too late to send');
          continue;
        }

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
          // First the job, then the row: a row without its job would never be sent.
          if (deps.dispatchQueue) {
            await deps.dispatchQueue.add(
              'dispatch-deferred',
              {
                eventId,
                eventKey,
                accountIds: [accountId],
                payload,
                correlationId,
                ...(memberOfSellerId ? { memberOfSellerId } : {}),
                // The later push must still know when it is too late (plan/49 CM-T38).
                ...(job.data.pushExpiresAt ? { pushExpiresAt: job.data.pushExpiresAt } : {}),
              },
              {
                delay: delayMs,
                jobId: `${eventId}_${accountId}_deferred_${scheduledFor.getTime()}`,
                removeOnComplete: 500,
              },
            );
          }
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

        let emailAttachments:
          | Array<{ filename: string; content: Buffer; contentType: string }>
          | undefined;
        if (channel === 'email' && payload?.['_attachDocument'] !== undefined) {
          const parsedAttach = attachDocumentSchema.safeParse(payload['_attachDocument']);
          if (!parsedAttach.success) {
            deps.logger.warn(
              { eventId, accountId },
              'invalid _attachDocument payload; email sent without attachment',
            );
          } else {
            const attachRef = parsedAttach.data;
            const doc = await lookupDocument(attachRef);
            if (!doc || !doc.pdfKey) {
              const rawWaitSince = payload['_docWaitSince'];
              const parsedWaitSince =
                typeof rawWaitSince === 'string' ? Date.parse(rawWaitSince) : Number.NaN;
              const waitSinceMs = Number.isFinite(parsedWaitSince)
                ? parsedWaitSince
                : now.getTime();
              const waitedMs = Math.max(0, now.getTime() - waitSinceMs);
              if (waitedMs < DOC_WAIT_LIMIT_MS) {
                const scheduledFor = new Date(now.getTime() + DOC_WAIT_DELAY_MS);
                if (deps.dispatchQueue) {
                  const n = Math.floor(waitedMs / DOC_WAIT_DELAY_MS);
                  const waitSinceIso = new Date(waitSinceMs).toISOString();
                  await deps.dispatchQueue.add(
                    'dispatch-deferred',
                    {
                      eventId,
                      eventKey,
                      accountIds: [accountId],
                      payload: {
                        ...payload,
                        _docWaitSince: waitSinceIso,
                        _onlyChannel: 'email',
                      },
                      correlationId,
                      ...(memberOfSellerId ? { memberOfSellerId } : {}),
                      ...(emailTo !== undefined ? { emailTo } : {}),
                    },
                    {
                      delay: DOC_WAIT_DELAY_MS,
                      jobId: `${eventId}_${accountId}_doc_${n}`,
                      removeOnComplete: 500,
                    },
                  );
                }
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
                continue;
              }
              deps.logger.warn(
                { eventId, accountId, kind: attachRef.kind, subOrderId: attachRef.subOrderId },
                'document not ready; email sent without it',
              );
            } else if (deps.storage) {
              try {
                const buf = await deps.storage.readBuffer(doc.pdfKey);
                if (buf) {
                  emailAttachments = [
                    {
                      filename: `${doc.number}.pdf`,
                      content: buf,
                      contentType: 'application/pdf',
                    },
                  ];
                } else {
                  deps.logger.warn(
                    {
                      eventId,
                      accountId,
                      kind: attachRef.kind,
                      subOrderId: attachRef.subOrderId,
                      pdfKey: doc.pdfKey,
                    },
                    'document pdf missing from storage; email sent without it',
                  );
                }
              } catch (readErr: unknown) {
                deps.logger.warn(
                  {
                    eventId,
                    accountId,
                    kind: attachRef.kind,
                    subOrderId: attachRef.subOrderId,
                    pdfKey: doc.pdfKey,
                    err: readErr instanceof Error ? readErr.message : String(readErr),
                  },
                  'document pdf read failed; email sent without it',
                );
              }
            }
          }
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
            const sharedBy = ONE_UNREAD_PER[prefEventKey];
            const sharedId = sharedBy ? rawInApp[sharedBy] : undefined;
            if (sharedBy && typeof sharedId === 'string') {
              // Two quick messages are handled in parallel: take turns, so the second finds the
              // first one's row instead of adding its own (one unread entry per thread or question, MS-T13).
              createdRow = await deps.prisma.$transaction(async (tx) => {
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('message_bell_' || ${accountId} || ${sharedId}))`;
                const replayed = await tx.notification.findFirst({
                  where: { accountId, eventId },
                  select: { id: true, createdAt: true },
                });
                if (replayed) return replayed;
                const existingUnread = await tx.notification.findFirst({
                  where: {
                    accountId,
                    type: prefEventKey,
                    readAt: null,
                    payload: { path: [sharedBy], equals: sharedId },
                  },
                  orderBy: { createdAt: 'desc' },
                  select: { id: true },
                });
                const data = { eventId, payload: rawInApp as Prisma.InputJsonValue };
                return existingUnread
                  ? tx.notification.update({
                      where: { id: existingUnread.id },
                      data: { ...data, createdAt: now },
                      select: { id: true, createdAt: true },
                    })
                  : tx.notification.create({
                      data: { ...data, accountId, type: prefEventKey },
                      select: { id: true, createdAt: true },
                    });
              });
            }
            if (!createdRow) {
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
            }
            if (createdRow && deps.redisPub && def) {
              try {
                const unreadCount = await deps.prisma.notification.count({
                  where: {
                    accountId,
                    readAt: null,
                    type: { startsWith: notificationTypePrefix(def.audience) },
                  },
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
            const html = await deps.renderEmail?.({
              subject,
              text: bodyText,
              key: eventKey,
              vars: safePayload,
              subOrderId:
                typeof safePayload['subOrderId'] === 'string'
                  ? safePayload['subOrderId']
                  : undefined,
            });
            const info = await sendUnlessPaused(() =>
              deps.transporter.sendMail({
                from: deps.mailFrom,
                to: emailTo ?? account.email,
                subject,
                text: bodyText,
                ...(html ? { html } : {}),
                ...(emailAttachments ? { attachments: emailAttachments } : {}),
              }),
            );
            providerMessageId = typeof info?.messageId === 'string' ? info.messageId : null;
          } else if (channel === 'push') {
            let pushTtlSeconds = 86400;
            if (typeof job.data.pushExpiresAt === 'string') {
              const expiresMs = Date.parse(job.data.pushExpiresAt);
              if (Number.isFinite(expiresMs)) {
                const remainingSec = Math.floor((expiresMs - now.getTime()) / 1000);
                if (remainingSec <= 0) {
                  await deps.prisma.notificationDelivery.update({
                    where: { id: delivery.id },
                    data: { status: 'failed', lastError: 'push expired' },
                  });
                  continue;
                }
                pushTtlSeconds = Math.min(86400, remainingSec);
              }
            }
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
                  { TTL: pushTtlSeconds, urgency: 'normal' },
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

          await markSent(deps, { id: delivery.id, eventId, channel }, providerMessageId, now);
        } catch (err: unknown) {
          // An address or message the mail server refuses for good is not tried again.
          const isFinal = channel === 'email' && isPermanentRefusal(err);
          const reason =
            channel === 'email'
              ? sendErrorText(err)
              : err instanceof Error
                ? err.message
                : String(err);
          await deps.prisma.notificationDelivery.update({
            where: { id: delivery.id },
            data: {
              status: isFinal ? 'dead_letter' : 'failed',
              lastError: reason.slice(0, 500),
            },
          });
          const line = { jobId: job.id, eventId, eventKey, channel, err: reason };
          if (isFinal) deps.logger.error(line, 'notification refused for good');
          else deps.logger.warn(line, 'notification channel failed');
          if (!isFinal) failure ??= err;
        }
      }
    }
    if (failure !== null) throw failure;
  };
}
