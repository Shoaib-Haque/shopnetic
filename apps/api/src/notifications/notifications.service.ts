import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import {
  notificationPayloadSchema,
  notificationTypeSchema,
  type NotificationItem,
  type NotificationListQuery,
  type NotificationListResponse,
  type NotificationReadRequest,
  type NotificationReadResponse,
  type NotificationUnreadCount,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(accountId: string, query: NotificationListQuery): Promise<NotificationListResponse> {
    const where: Prisma.NotificationWhereInput = {
      accountId,
      ...(query.unreadOnly ? { readAt: null } : {}),
      ...(query.cursor ? { id: { lt: query.cursor } } : {}),
    };
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { id: 'desc' },
        take: query.limit + 1,
      }),
      this.prisma.notification.count({ where: { accountId, readAt: null } }),
    ]);

    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    const data: NotificationItem[] = slice.map((r) => ({
      id: r.id,
      type: notificationTypeSchema.parse(r.type),
      payload: notificationPayloadSchema.parse(r.payload),
      readAt: r.readAt ? r.readAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    }));
    const nextCursor = hasMore ? (slice.at(-1)?.id ?? null) : null;
    return { data, meta: { nextCursor, unreadCount } };
  }

  async unreadCount(accountId: string): Promise<NotificationUnreadCount> {
    const unreadCount = await this.prisma.notification.count({
      where: { accountId, readAt: null },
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
      ...(body.all ? {} : { id: { in: body.ids ?? [] } }),
    };
    const res = await this.prisma.notification.updateMany({
      where,
      data: { readAt: new Date() },
    });
    const unreadCount = await this.prisma.notification.count({
      where: { accountId, readAt: null },
    });
    return { updated: res.count, unreadCount };
  }
}
