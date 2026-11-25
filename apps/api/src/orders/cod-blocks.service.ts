import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import { COD_UNPAID_LIMIT, type ClearCodBlockRequest, type CodBlock } from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Buyers who may not pay in cash any more (plan/42 OL-D24). */
@Injectable()
export class CodBlocksService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<CodBlock[]> {
    const groups = await this.prisma.codUnpaid.groupBy({
      by: ['accountId'],
      where: { clearedAt: null },
      having: { accountId: { _count: { gte: COD_UNPAID_LIMIT } } },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take: 200,
    });
    const ids = groups.map((g) => g.accountId);
    const [accounts, rows] = await Promise.all([
      this.prisma.account.findMany({
        where: { id: { in: ids } },
        select: { id: true, email: true },
      }),
      this.prisma.codUnpaid.findMany({
        where: { accountId: { in: ids }, clearedAt: null },
        include: {
          subOrder: {
            select: {
              sellerNameSnapshot: true,
              totalMinor: true,
              order: { select: { orderNumber: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const emails = new Map(accounts.map((a) => [a.id, a.email]));
    return ids.map((id) => ({
      account: { id, email: emails.get(id) ?? '' },
      parcels: rows
        .filter((r) => r.accountId === id)
        .map((r) => ({
          id: r.subOrderId,
          orderNumber: r.subOrder.order.orderNumber,
          shopName: r.subOrder.sellerNameSnapshot,
          reason: r.reason,
          amountMinor: Number(r.subOrder.totalMinor),
          createdAt: r.createdAt.toISOString(),
        })),
    }));
  }

  /** Only the parcels the admin has seen; a newer one still counts. */
  async clear(
    actor: Actor,
    accountId: string,
    body: ClearCodBlockRequest,
    meta: RequestMeta,
  ): Promise<void> {
    const parcelIds = [...new Set(body.parcelIds)];
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.codUnpaid.updateMany({
        where: { accountId, clearedAt: null, subOrderId: { in: parcelIds } },
        data: { clearedAt: new Date(), clearedBy: actor.accountId, clearNote: body.note },
      });
      if (done.count !== parcelIds.length) {
        throw AppError.conflict('CONFLICT', 'the parcels were changed; reload and try again');
      }
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.cod_block_cleared',
          targetType: 'account',
          targetId: accountId,
          after: { parcelIds, note: body.note } satisfies Prisma.InputJsonObject,
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
  }
}
