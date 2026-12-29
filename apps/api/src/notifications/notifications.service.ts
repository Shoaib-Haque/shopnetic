import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import {
  NOTIFICATION_EVENT_CATALOG,
  memberGetsNotice,
  memberPermissionsNow,
  notificationChannelSchema,
  notificationPayloadSchema,
  notificationTypePrefix,
  notificationTypeSchema,
  type MarketingOptOutInput,
  type NotificationAudience,
  type NotificationChannelType,
  type NotificationItem,
  type NotificationListQuery,
  type NotificationListResponse,
  type NotificationReadRequest,
  type NotificationReadResponse,
  type NotificationTemplateDto,
  type NotificationUnreadCount,
  type PreviewNotificationTemplateInput,
  type PushSubscriptionInput,
  type TestSendNotificationTemplateInput,
  type UpdateNotificationPreferencesInput,
  type UpsertNotificationTemplateInput,
} from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailQueueService } from '../queue/mail-queue.service.js';
import { renderNotificationTemplate } from './template-renderer.js';

/** `where` part for one bell; without an audience everything counts. */
function ofAudience(audience: NotificationAudience | undefined): Prisma.NotificationWhereInput {
  return audience ? { type: { startsWith: notificationTypePrefix(audience) } } : {};
}

const ALL_CHANNELS: readonly NotificationChannelType[] = ['in_app', 'email', 'push', 'sms'];

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly mailQueue?: MailQueueService,
  ) {}

  async list(accountId: string, query: NotificationListQuery): Promise<NotificationListResponse> {
    const where: Prisma.NotificationWhereInput = {
      accountId,
      ...ofAudience(query.audience),
      ...(query.unreadOnly ? { readAt: null } : {}),
      ...(query.cursor ? { id: { lt: query.cursor } } : {}),
    };
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { id: 'desc' },
        take: query.limit + 1,
      }),
      this.prisma.notification.count({
        where: { accountId, readAt: null, ...ofAudience(query.audience) },
      }),
    ]);

    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    const data: NotificationItem[] = [];
    for (const r of slice) {
      const parsedType = notificationTypeSchema.safeParse(r.type);
      const parsedPayload = notificationPayloadSchema.safeParse(r.payload);
      if (!parsedType.success || !parsedPayload.success) {
        this.logger.warn(`Skipping malformed notification row id=${r.id} type=${String(r.type)}`);
        continue;
      }
      data.push({
        id: r.id,
        type: parsedType.data,
        payload: parsedPayload.data,
        readAt: r.readAt ? r.readAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      });
    }
    const nextCursor = hasMore ? (slice.at(-1)?.id ?? null) : null;
    return { data, meta: { nextCursor, unreadCount } };
  }

  async unreadCount(
    accountId: string,
    audience?: NotificationAudience,
  ): Promise<NotificationUnreadCount> {
    const unreadCount = await this.prisma.notification.count({
      where: { accountId, readAt: null, ...ofAudience(audience) },
    });
    return { unreadCount };
  }

  async markRead(
    accountId: string,
    body: NotificationReadRequest,
  ): Promise<NotificationReadResponse> {
    const where: Prisma.NotificationWhereInput = {
      accountId,
      readAt: null,
      ...ofAudience(body.audience),
      ...(body.all ? {} : { id: { in: body.ids ?? [] } }),
    };
    const res = await this.prisma.notification.updateMany({
      where,
      data: { readAt: new Date() },
    });
    const unreadCount = await this.prisma.notification.count({
      where: { accountId, readAt: null, ...ofAudience(body.audience) },
    });
    return { updated: res.count, unreadCount };
  }

  async getPreferences(accountId: string, audience?: NotificationAudience) {
    const [saved, pushSubs, member] = await Promise.all([
      this.prisma.notificationPreference.findMany({ where: { accountId } }),
      this.prisma.pushSubscription.findMany({
        where: { accountId, revokedAt: null },
        select: { id: true, endpoint: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      }),
      audience === 'seller' ? this.shopMember(accountId) : null,
    ]);

    const savedMap = new Map(saved.map((p) => [`${p.eventKey}:${p.channel}`, p]));
    const firstWithQuiet = saved.find((p) => p.quietHoursStart && p.quietHoursEnd);

    const visibleCatalog = NOTIFICATION_EVENT_CATALOG.filter(
      (def) =>
        !def.notSentYet &&
        (!audience || def.audience === audience) &&
        (!member || memberGetsNotice(member, def.eventKey)),
    );
    const matrix = visibleCatalog.map((def) => ({
      eventKey: def.eventKey,
      audience: def.audience,
      labelKey: def.labelKey,
      category: def.category,
      digestEligible: def.digestEligible,
      channels: def.channels.map((channel) => {
        const locked = def.lockedChannels.includes(channel);
        const row = savedMap.get(`${def.eventKey}:${channel}`);
        const enabled = locked ? true : row ? row.enabled : def.defaultChannels.includes(channel);
        return { channel, enabled, locked };
      }),
    }));

    const marketingDefs = NOTIFICATION_EVENT_CATALOG.filter((m) => m.category === 'marketing');
    const marketingOptOut =
      marketingDefs.length > 0 &&
      marketingDefs.every((def) =>
        def.channels.every((ch) => savedMap.get(`${def.eventKey}:${ch}`)?.enabled === false),
      );

    return {
      catalog: matrix,
      quietHoursStart: firstWithQuiet?.quietHoursStart ?? null,
      quietHoursEnd: firstWithQuiet?.quietHoursEnd ?? null,
      timezone: firstWithQuiet?.timezone ?? saved[0]?.timezone ?? 'UTC',
      marketingOptOut,
      pushSubscriptions: pushSubs.map((s) => ({
        id: s.id,
        endpoint: s.endpoint,
        createdAt: s.createdAt.toISOString(),
      })),
    };
  }

  /** plan/53 SD-T45: a member's settings list only the notices they get; null for an owner. */
  private async shopMember(accountId: string) {
    const row = await this.prisma.sellerMember.findFirst({
      where: { accountId, removedAt: null },
      select: { role: true, permissions: true, seller: { select: { status: true } } },
    });
    return row
      ? { role: row.role, permissions: memberPermissionsNow(row.seller.status, row.permissions) }
      : null;
  }

  async updatePreferences(
    accountId: string,
    input: UpdateNotificationPreferencesInput,
    audience?: NotificationAudience,
  ) {
    const catalogByKey = new Map(NOTIFICATION_EVENT_CATALOG.map((e) => [e.eventKey, e]));
    const fields: Array<{ field: string; rule: string; message: string }> = [];
    for (let i = 0; i < input.preferences.length; i += 1) {
      const pref = input.preferences[i];
      if (!pref) continue;
      const def = catalogByKey.get(pref.eventKey);
      if (!def) {
        fields.push({
          field: `preferences.${i}.eventKey`,
          rule: 'custom',
          message: 'errors.field.invalid',
        });
        continue;
      }
      if (audience !== undefined && def.audience !== audience) {
        fields.push({
          field: `preferences.${i}.eventKey`,
          rule: 'custom',
          message: 'errors.field.invalid',
        });
      }
      if (!def.channels.includes(pref.channel)) {
        fields.push({
          field: `preferences.${i}.channel`,
          rule: 'custom',
          message: 'errors.field.invalid',
        });
      }
    }
    if (fields.length > 0) {
      throw AppError.validation(fields, 'Invalid notification preferences');
    }

    await this.prisma.$transaction(async (tx) => {
      for (const pref of input.preferences) {
        const def = catalogByKey.get(pref.eventKey);
        const isLocked = def?.lockedChannels.includes(pref.channel) ?? false;
        const effectiveEnabled = isLocked ? true : pref.enabled;
        await tx.notificationPreference.upsert({
          where: {
            accountId_eventKey_channel: {
              accountId,
              eventKey: pref.eventKey,
              channel: pref.channel,
            },
          },
          update: {
            enabled: effectiveEnabled,
            quietHoursStart: pref.quietHoursStart ?? null,
            quietHoursEnd: pref.quietHoursEnd ?? null,
            timezone: pref.timezone,
          },
          create: {
            accountId,
            eventKey: pref.eventKey,
            channel: pref.channel,
            enabled: effectiveEnabled,
            quietHoursStart: pref.quietHoursStart ?? null,
            quietHoursEnd: pref.quietHoursEnd ?? null,
            timezone: pref.timezone,
          },
        });
      }
    });
    return this.getPreferences(accountId, audience);
  }

  async setMarketingOptOut(
    accountId: string,
    input: MarketingOptOutInput,
    audience?: NotificationAudience,
  ) {
    const marketingEvents = NOTIFICATION_EVENT_CATALOG.filter((e) => e.category === 'marketing');
    await this.prisma.$transaction(async (tx) => {
      for (const ev of marketingEvents) {
        for (const channel of ALL_CHANNELS) {
          const enabled = input.disabled ? false : ev.defaultChannels.includes(channel);
          await tx.notificationPreference.upsert({
            where: {
              accountId_eventKey_channel: {
                accountId,
                eventKey: ev.eventKey,
                channel,
              },
            },
            update: { enabled },
            create: {
              accountId,
              eventKey: ev.eventKey,
              channel,
              enabled,
            },
          });
        }
      }
    });
    return this.getPreferences(accountId, audience);
  }

  async registerPushSubscription(accountId: string, input: PushSubscriptionInput) {
    const existing = await this.prisma.pushSubscription.findUnique({
      where: { endpoint: input.endpoint },
      select: { id: true, accountId: true, revokedAt: true },
    });
    if (existing && existing.accountId !== accountId && existing.revokedAt === null) {
      await this.prisma.pushSubscription.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });
      this.logger.log(
        {
          previousAccountId: existing.accountId,
          newAccountId: accountId,
          subscriptionId: existing.id,
        },
        'revoked active push subscription owned by another account on takeover',
      );
    }

    const sub = await this.prisma.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      update: {
        accountId,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: input.userAgent ?? null,
        revokedAt: null,
      },
      create: {
        accountId,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: input.userAgent ?? null,
      },
    });
    return {
      id: sub.id,
      endpoint: sub.endpoint,
      createdAt: sub.createdAt.toISOString(),
    };
  }

  async revokePushSubscription(accountId: string, endpoint: string) {
    await this.prisma.pushSubscription.updateMany({
      where: { accountId, endpoint, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { revoked: true };
  }

  async listTemplates(params: {
    eventKey?: string;
    channel?: string;
    locale?: string;
  }): Promise<NotificationTemplateDto[]> {
    const parsedChannel = params.channel
      ? notificationChannelSchema.safeParse(params.channel)
      : null;
    const rows = await this.prisma.notificationTemplate.findMany({
      where: {
        isActive: true,
        ...(params.eventKey ? { eventKey: params.eventKey } : {}),
        ...(parsedChannel?.success ? { channel: parsedChannel.data } : {}),
        ...(params.locale ? { locale: params.locale } : {}),
      },
      orderBy: [{ eventKey: 'asc' }, { channel: 'asc' }, { locale: 'asc' }],
    });

    return rows.map((t) => ({
      id: t.id,
      eventKey: t.eventKey,
      channel: t.channel,
      locale: t.locale,
      version: t.version,
      subject: t.subject,
      bodyTemplate: t.bodyTemplate,
      isActive: t.isActive,
      updatedAt: t.updatedAt.toISOString(),
    }));
  }

  async upsertTemplate(
    staffAccountId: string,
    input: UpsertNotificationTemplateInput,
    meta: { ip?: string; correlationId?: string },
  ): Promise<NotificationTemplateDto> {
    let created;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const latest = await tx.notificationTemplate.findFirst({
          where: {
            eventKey: input.eventKey,
            channel: input.channel,
            locale: input.locale,
          },
          orderBy: { version: 'desc' },
        });

        const nextVersion = (latest?.version ?? 0) + 1;
        await tx.notificationTemplate.updateMany({
          where: {
            eventKey: input.eventKey,
            channel: input.channel,
            locale: input.locale,
            isActive: true,
          },
          data: { isActive: false },
        });

        return tx.notificationTemplate.create({
          data: {
            eventKey: input.eventKey,
            channel: input.channel,
            locale: input.locale,
            version: nextVersion,
            subject: input.subject ?? null,
            bodyTemplate: input.bodyTemplate,
            isActive: true,
            updatedByAccountId: staffAccountId,
          },
        });
      });
    } catch (err: unknown) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError('CONFLICT', 409, {
          detail: 'Template was modified concurrently. Reload to view the newest version.',
        });
      }
      throw err;
    }

    if (this.audit) {
      await this.audit.record({
        actorAccountId: staffAccountId,
        action: 'notification_template.upserted',
        targetType: 'notification_template',
        targetId: created.id,
        after: {
          eventKey: created.eventKey,
          channel: created.channel,
          locale: created.locale,
          version: created.version,
        },
        ...(meta.ip ? { ip: meta.ip } : {}),
        ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
      });
    }

    return {
      id: created.id,
      eventKey: created.eventKey,
      channel: created.channel,
      locale: created.locale,
      version: created.version,
      subject: created.subject,
      bodyTemplate: created.bodyTemplate,
      isActive: created.isActive,
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  previewTemplate(input: PreviewNotificationTemplateInput) {
    return {
      subject: input.subject ? renderNotificationTemplate(input.subject, input.sampleData) : null,
      body: renderNotificationTemplate(input.bodyTemplate, input.sampleData),
    };
  }

  async testSendTemplate(
    staffAccountId: string,
    input: TestSendNotificationTemplateInput,
    meta: { ip?: string; correlationId?: string } = {},
  ) {
    const template = await this.prisma.notificationTemplate.findUnique({
      where: { id: input.templateId },
    });
    if (!template) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Notification template not found' });
    }
    if (template.channel !== 'email') {
      throw AppError.validation(
        [{ field: 'templateId', rule: 'custom', message: 'errors.field.invalid' }],
        'Test send is only supported for email templates',
      );
    }

    const renderedSubject = template.subject
      ? renderNotificationTemplate(template.subject, input.sampleData)
      : `Test: ${template.eventKey}`;
    const renderedBody = renderNotificationTemplate(template.bodyTemplate, input.sampleData);

    const staff = await this.prisma.account.findUnique({
      where: { id: staffAccountId },
      select: { email: true },
    });
    const recipientEmail = staff?.email ?? null;
    if (!recipientEmail) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Staff email address not found' });
    }

    if (template.channel === 'email' && this.mailQueue) {
      await this.mailQueue.enqueue({
        to: recipientEmail,
        subject: `[TEST] ${renderedSubject}`,
        text: renderedBody,
        key: template.eventKey,
      });
    }

    if (this.audit) {
      await this.audit.record({
        actorAccountId: staffAccountId,
        action: 'notification_template.test_sent',
        targetType: 'notification_template',
        targetId: template.id,
        after: {
          eventKey: template.eventKey,
          channel: template.channel,
          locale: template.locale,
          version: template.version,
          recipientEmail,
        },
        ...(meta.ip ? { ip: meta.ip } : {}),
        ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
      });
    }

    return {
      sent: true,
      channel: template.channel,
      recipientEmail,
      renderedSubject,
      renderedBody,
    };
  }
}
