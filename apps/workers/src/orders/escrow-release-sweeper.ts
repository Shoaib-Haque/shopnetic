import { Prisma, type PrismaClient } from '@shopnetic/db';
import {
  ESCROW_RELEASE_DAYS,
  escrowDaysFor,
  type PartKind,
  REALTIME_NOTIFICATION_CHANNEL,
  SELLER_NOTICE_PERMISSION,
  notificationTypePrefix,
  type NotificationPayload,
  type RealtimeNotificationPush,
} from '@shopnetic/contracts';
import {
  holdReserveOnRelease,
  ledgerAccounts,
  postJournal,
  providerShippingTax,
  escrowTakenByChargebacks,
  escrowTakenByReturns,
  releaseJournalAfterReturns,
  type PaymentLogger,
} from '@shopnetic/payments';
import { noticeMembers } from '../sellers/notice-members.js';
import type { RedisPublisherLike } from './order-notifications.js';

export const ESCROW_RELEASE_QUEUE_NAME = 'escrow-release';
export const ESCROW_RELEASE_SCHEDULER_ID = 'escrow-release-every-hour';

export interface EscrowReleaseResult {
  released: number;
  skipped: number;
}

export interface EscrowReleaseDeps {
  prisma: PrismaClient;
  redisPub?: RedisPublisherLike;
  logger: PaymentLogger;
  startAt?: Date | null;
  now?: Date;
}

/**
 * Hourly escrow-release job (plan/42 section 8, OL-9):
 * Moves delivered sub-orders' net seller proceeds from `escrow:{sellerId}` to
 * `seller_available:{sellerId}` 7 days after delivery (for COD, only once handed in).
 * When the seller has a payout reserve (plan/45 PO-T3), the reserve share of the release is held
 * in `seller_reserve:{sellerId}` in the same transaction.
 * Also creates a seller bell notification + publishes to Redis.
 */
export async function sweepEscrowRelease({
  prisma,
  redisPub,
  logger,
  startAt = null,
  now = new Date(),
}: EscrowReleaseDeps): Promise<EscrowReleaseResult> {
  // plan/51 DG-T19: a digital part is held 14 days after its release, a parcel 7 after delivery.
  const cutoff = new Date(now.getTime() - ESCROW_RELEASE_DAYS * 86_400_000);
  const digitalCutoff = new Date(now.getTime() - escrowDaysFor('digital') * 86_400_000);
  const cutoffOf = (kind: PartKind): Date => (kind === 'digital' ? digitalCutoff : cutoff);
  const startClause = startAt ? Prisma.sql`AND o."placed_at" >= ${startAt}` : Prisma.empty;

  const candidates = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT s."id"
    FROM "orders"."sub_order" s
    JOIN "orders"."order" o ON o."id" = s."order_id"
    WHERE s."status" = 'delivered'
      AND s."commission_minor" IS NOT NULL
      AND s."delivered_at" <= CASE WHEN s."kind" = 'digital' THEN ${digitalCutoff} ELSE ${cutoff} END
      ${startClause}
      -- plan/47 RT5: a replacement parcel was never paid; nothing is held for it.
      AND s."replacement_of_return_id" IS NULL
      AND (
        o."payment_method_type" = 'card'
        -- The wallet paid it all at placement: there is no cash to hand in.
        OR s."wallet_paid_minor" >= s."total_minor"
        OR EXISTS (
          SELECT 1 FROM "payment"."cash_collection" cc
          WHERE cc."sub_order_id" = s."id" AND cc."handin_id" IS NOT NULL
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM "ledger"."journal" j
        WHERE j."type" = 'release'
          AND j."ref_type" = 'sub_order'
          AND j."ref_id" = s."id"
      )
      AND NOT EXISTS (
        SELECT 1 FROM "review"."dispute_case" dc
        WHERE dc."sub_order_id" = s."id"
          AND dc."status" IN ('opened', 'seller_response_pending', 'under_review')
      )
      AND NOT EXISTS (
        SELECT 1 FROM "payment"."chargeback" cb
        WHERE cb."sub_order_id" = s."id"
          AND (
            cb."closed_at" IS NULL
            -- Lost: the wallet part of the parcel is still the seller's, once the loss is booked.
            OR (cb."outcome" = 'lost' AND (
              s."wallet_paid_minor" = 0
              OR NOT EXISTS (
                SELECT 1 FROM "ledger"."journal" lj
                WHERE lj."type" = 'chargeback_lost' AND lj."ref_type" = 'chargeback'
                  AND lj."ref_id" = cb."id"
              )
            ))
          )
      )
    ORDER BY s."delivered_at" ASC, s."id" ASC
    LIMIT 200`);

  let released = 0;
  let skipped = 0;

  for (const row of candidates) {
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${row.id}::uuid FOR UPDATE`,
        );
        const sub = await tx.subOrder.findUnique({
          where: { id: row.id },
          select: {
            id: true,
            orderId: true,
            sellerId: true,
            status: true,
            deliveredAt: true,
            kind: true,
            itemsSubtotalMinor: true,
            platformDiscountMinor: true,
            sellerDiscountMinor: true,
            shippingMinor: true,
            platformShippingDiscountMinor: true,
            sellerShippingDiscountMinor: true,
            taxMinor: true,
            shippingTaxMinor: true,
            taxCalculationRef: true,
            totalMinor: true,
            walletPaidMinor: true,
            commissionMinor: true,
            order: { select: { orderNumber: true, currency: true, paymentMethodType: true } },
          },
        });
        if (
          !sub ||
          sub.status !== 'delivered' ||
          sub.commissionMinor === null ||
          sub.deliveredAt === null ||
          sub.deliveredAt > cutoffOf(sub.kind)
        ) {
          return null;
        }
        if (sub.order.paymentMethodType === 'cod' && sub.walletPaidMinor < sub.totalMinor) {
          const cc = await tx.cashCollection.findUnique({
            where: { subOrderId: sub.id },
            select: { handinId: true },
          });
          if (!cc?.handinId) return null;
        }
        const openDispute = tx.disputeCase
          ? await tx.disputeCase.findFirst({
              where: {
                subOrderId: sub.id,
                status: { in: ['opened', 'seller_response_pending', 'under_review'] },
              },
              select: { id: true },
            })
          : null;
        if (openDispute) return null;
        const chargebacks = tx.chargeback
          ? await tx.chargeback.findMany({
              where: { subOrderId: sub.id, OR: [{ closedAt: null }, { outcome: 'lost' }] },
              select: { id: true, closedAt: true },
            })
          : [];
        let takenByChargebacks = 0n;
        if (chargebacks.length > 0) {
          if (sub.walletPaidMinor === 0n || chargebacks.some((c) => c.closedAt === null)) {
            return null;
          }
          const ids = chargebacks.map((c) => c.id);
          const booked = await tx.ledgerJournal.count({
            where: { type: 'chargeback_lost', refType: 'chargeback', refId: { in: ids } },
          });
          if (booked < ids.length) return null;
          takenByChargebacks = await escrowTakenByChargebacks(tx, ids, sub.sellerId);
        }

        // plan/47 RT-T9: return refunds before release already took their part from escrow.
        const taken = takenByChargebacks + (await escrowTakenByReturns(tx, sub.id, sub.sellerId));
        const draft = releaseJournalAfterReturns(
          { subOrderId: sub.id, sellerId: sub.sellerId },
          {
            itemsMinor: sub.itemsSubtotalMinor,
            platformDiscountMinor: sub.platformDiscountMinor,
            sellerDiscountMinor: sub.sellerDiscountMinor,
            shippingMinor: sub.shippingMinor,
            platformShippingDiscountMinor: sub.platformShippingDiscountMinor,
            sellerShippingDiscountMinor: sub.sellerShippingDiscountMinor,
            taxMinor: sub.taxMinor,
            shippingTaxMinor: providerShippingTax(sub),
            totalMinor: sub.totalMinor,
          },
          sub.commissionMinor,
          taken,
        );
        if (!draft) return null;

        const posted = await postJournal(tx, draft);
        if (!posted.created) return null;

        const availableCode = ledgerAccounts.sellerAvailable(sub.sellerId).code;
        const releasedMinor = draft.lines
          .filter((l) => l.account.code === availableCode)
          .reduce((sum, l) => sum + l.creditMinor - l.debitMinor, 0n);
        await holdReserveOnRelease(tx, {
          sellerId: sub.sellerId,
          subOrderId: sub.id,
          releasedMinor,
          now,
        });

        const seller = await tx.seller.findUnique({
          where: { id: sub.sellerId },
          select: { accountId: true },
        });
        if (!seller) return { pushes: [] };

        const payload: NotificationPayload = {
          orderId: sub.orderId,
          subOrderId: sub.id,
          orderNumber: sub.order.orderNumber,
          amountMinor: Number(
            sub.itemsSubtotalMinor -
              sub.sellerDiscountMinor -
              sub.commissionMinor -
              takenByChargebacks,
          ),
          currency: sub.order.currency,
        };
        const members = await noticeMembers(
          tx,
          { sellerId: sub.sellerId },
          SELLER_NOTICE_PERMISSION['seller.escrow_released'],
        );
        const pushes: RealtimeNotificationPush[] = [];
        for (const accountId of [seller.accountId, ...members.map((m) => m.accountId)]) {
          const existingNotif = await tx.notification.findFirst({
            where: { accountId, eventId: `escrow_release:${sub.id}` },
            select: { id: true },
          });
          if (existingNotif) continue;

          const created = await tx.notification.create({
            data: {
              accountId,
              eventId: `escrow_release:${sub.id}`,
              type: 'seller.escrow_released',
              payload,
            },
          });
          const unreadCount = await tx.notification.count({
            where: {
              accountId,
              readAt: null,
              type: { startsWith: notificationTypePrefix('seller') },
            },
          });
          pushes.push({
            accountId,
            audience: 'seller',
            notification: {
              id: created.id,
              type: 'seller.escrow_released',
              payload,
              readAt: null,
              createdAt: created.createdAt.toISOString(),
            },
            unreadCount,
          });
        }
        return { pushes };
      });

      if (!outcome) {
        skipped++;
        continue;
      }
      released++;
      for (const push of redisPub ? outcome.pushes : []) {
        try {
          await redisPub?.publish(REALTIME_NOTIFICATION_CHANNEL, JSON.stringify(push));
        } catch (err: unknown) {
          logger.warn(
            { subOrderId: row.id, err: err instanceof Error ? err.message : String(err) },
            'escrow release realtime publish failed',
          );
        }
      }
    } catch (err: unknown) {
      skipped++;
      logger.warn(
        { subOrderId: row.id, err: err instanceof Error ? err.message : String(err) },
        'escrow release failed for sub-order',
      );
    }
  }

  if (released > 0 || skipped > 0) {
    logger.info({ released, skipped }, 'escrow release sweeper finished');
  }
  return { released, skipped };
}
