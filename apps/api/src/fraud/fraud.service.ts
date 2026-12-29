import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import {
  FRAUD_CARD_CLOSED_MINUTES,
  FRAUD_HOLD_MAX_HOURS,
  HOLD_EXPIRY_CANCEL_HOURS,
  type FraudSign,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import type { CardRisk } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  fraudLimits,
  fraudSigns,
  hasStrongSign,
  manyOrdersSign,
  type FraudFacts,
  type FraudLimits,
} from './fraud-rules.js';
import { publicAddress } from './network-address.js';

/** A try still without a result counts as declined for this long: parallel tries cannot slip by. */
const OPEN_TRY_SECONDS = 120;

export interface CheckedAddress {
  line1: string;
  line2?: string | null | undefined;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface FraudOrderInput {
  accountId: string;
  ip: string | undefined;
  address: CheckedAddress | null;
  grandTotalMinor: number;
  digitalTotalMinor: number;
  largestQty: number;
  card: CardRisk | null;
}

/** The part of a check that is ready before the placement transaction. */
export interface PreparedCheck {
  accountId: string;
  addressHash: string | null;
  networkHash: string | null;
  limits: FraudLimits;
  facts: Pick<FraudFacts, 'deliveredOrders' | 'fraudChargebacks'>;
  signs: FraudSign[];
}

type CardTryEnd = { result: 'needs_action' | 'declined' | 'error'; declineCode?: string };

@Injectable()
export class FraudService {
  private readonly logger = new Logger(FraudService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretBoxService,
  ) {}

  /**
   * FR-P3: call before any card reaches the provider. Refuses when the account or the network has
   * too many declined tries in the last hour, else writes the open try and returns its id. If the
   * check itself fails the card may go on (`null`): checkout never breaks on it (FR-T6).
   */
  async beginCardTry(input: {
    accountId: string;
    sessionId: string;
    ip: string | undefined;
    fingerprint: string | null;
  }): Promise<string | null> {
    try {
      const limits = await this.limits();
      const networkHash = this.networkHash(input.ip);
      return await this.prisma.$transaction(async (tx) => {
        await lockAccount(tx, input.accountId);
        const byAccount = await this.closedFor(
          tx,
          Prisma.sql`"account_id" = ${input.accountId}::uuid`,
          limits.card_tries_account,
        );
        const byNetwork =
          networkHash === null
            ? null
            : await this.closedFor(
                tx,
                Prisma.sql`"network_hash" = ${networkHash}`,
                limits.card_tries_network,
              );
        const wait = Math.max(byAccount ?? 0, byNetwork ?? 0);
        if (wait > 0) {
          throw new AppError('CARD_TRIES_LIMIT', 429, {
            detail: 'Too many card attempts. Try again later or choose another way to pay.',
            extra: { retryAfterSeconds: wait },
          });
        }
        const row = await tx.fraudCardAttempt.create({
          data: {
            accountId: input.accountId,
            sessionId: input.sessionId,
            networkHash,
            fingerprint: input.fingerprint,
          },
          select: { id: true },
        });
        return row.id;
      });
    } catch (err: unknown) {
      if (err instanceof AppError) throw err;
      this.failed('card try not checked', err);
      return null;
    }
  }

  /** Seconds until the limit opens again; null while there is room. */
  private async closedFor(
    tx: Prisma.TransactionClient,
    who: Prisma.Sql,
    limit: FraudLimits['card_tries_account'],
  ): Promise<number | null> {
    if (!limit.enabled || limit.value === null) return null;
    const rows = await tx.$queryRaw<{ wait: number }[]>`
      SELECT CEIL(EXTRACT(EPOCH FROM (
        CASE WHEN "result" = 'started'
          THEN "created_at" + make_interval(secs => ${OPEN_TRY_SECONDS}::int)
          ELSE "created_at" + make_interval(mins => ${FRAUD_CARD_CLOSED_MINUTES}::int) END - now()
      )))::int AS "wait"
      FROM "fraud"."card_attempt"
      WHERE ${who} AND (
        ("result" = 'declined' AND "created_at" > now() - make_interval(mins => ${FRAUD_CARD_CLOSED_MINUTES}::int))
        OR ("result" = 'started' AND "created_at" > now() - make_interval(secs => ${OPEN_TRY_SECONDS}::int))
      )
      ORDER BY 1 DESC OFFSET ${limit.value - 1} LIMIT 1`;
    const row = rows[0];
    return row ? Math.max(1, row.wait) : null;
  }

  async endCardTry(id: string | null, end: CardTryEnd, fingerprint: string | null): Promise<void> {
    if (id === null) return;
    await this.prisma.fraudCardAttempt
      .update({
        where: { id },
        data: {
          result: end.result,
          declineCode: end.declineCode?.slice(0, 64) ?? null,
          ...(fingerprint ? { fingerprint } : {}),
        },
      })
      .catch((err: unknown) => this.failed('card try result not saved', err));
  }

  /** FR-T4: after the card holds, before the placement transaction. Never throws (FR-T6). */
  async prepare(input: FraudOrderInput): Promise<PreparedCheck> {
    let limits = fraudLimits([]);
    let networkHash: string | null = null;
    let addressHash: string | null = null;
    try {
      networkHash = this.networkHash(input.ip);
      addressHash = this.addressHash(input.address);
      limits = await this.limits();
      const facts = await this.facts(input, addressHash, networkHash);
      return {
        accountId: input.accountId,
        addressHash,
        networkHash,
        limits,
        facts,
        signs: fraudSigns(facts, limits),
      };
    } catch (err: unknown) {
      this.failed('order check failed', err);
      return {
        accountId: input.accountId,
        addressHash,
        networkHash,
        limits,
        facts: { deliveredOrders: 0, fraudChargebacks: 0 },
        signs: [{ code: 'check_failed', value: null, limit: null }],
      };
    }
  }

  /**
   * FR-T5: first statement of the placement transaction. Two orders of one account then go one
   * after the other, and each sees the one before it.
   */
  async lockAccount(tx: Prisma.TransactionClient, accountId: string): Promise<void> {
    await lockAccount(tx, accountId);
  }

  /**
   * Writes the check of a new order, in the placement transaction, after the order row. `true`: the
   * order waits for staff (FR-T4).
   */
  async record(
    tx: Prisma.TransactionClient,
    orderId: string,
    check: PreparedCheck,
    card: { tryId: string | null; fingerprint: string | null; holdEndsAt: Date | null },
  ): Promise<boolean> {
    const ordersInDay = await tx.order.count({
      where: { accountId: check.accountId, placedAt: { gt: hoursAgo(24) } },
    });
    const many = manyOrdersSign(ordersInDay, check.facts, check.limits);
    const signs = many ? [...check.signs, many] : check.signs;
    const strong = hasStrongSign(signs);
    // Read here, not in `prepare`: a check that failed must still wait (FR-T6).
    const isHeld = strong && fraudLimits(await tx.fraudSetting.findMany()).holds.enabled;
    const now = new Date();
    await tx.fraudOrderCheck.create({
      data: {
        orderId,
        accountId: check.accountId,
        state: isHeld ? 'held' : signs.length === 0 ? 'clear' : 'noted',
        wouldHold: strong,
        deadlineAt: isHeld ? holdDeadline(now, card.holdEndsAt) : null,
        signs: signs.map((s) => ({ ...s })),
        addressHash: check.addressHash,
        networkHash: check.networkHash,
      },
    });
    if (card.tryId !== null) {
      await tx.fraudCardAttempt.updateMany({
        where: { id: card.tryId },
        data: {
          result: 'approved',
          orderId,
          ...(card.fingerprint ? { fingerprint: card.fingerprint } : {}),
        },
      });
    }
    if (isHeld) {
      const { orderNumber } = await tx.order.update({
        where: { id: orderId },
        data: { heldAt: now },
        select: { orderNumber: true },
      });
      await tx.orderEvent.create({
        data: { orderId, type: 'payment_check_started', payload: {}, actorType: 'system' },
      });
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'order',
          aggregateId: orderId,
          eventType: DomainEvent.ORDER_HELD,
          payload: { orderId, orderNumber },
        },
      });
    }
    return isHeld;
  }

  private async limits(): Promise<FraudLimits> {
    return fraudLimits(await this.prisma.fraudSetting.findMany());
  }

  private async facts(
    input: FraudOrderInput,
    addressHash: string | null,
    networkHash: string | null,
  ): Promise<FraudFacts> {
    const { accountId } = input;
    const fingerprint = input.card?.fingerprint ?? null;
    const [deliveredOrders, earlierOrders, chargebacks, declined, onCard, onAddress, onNetwork] =
      await Promise.all([
        // FR-T18: a digital part is "delivered" seconds after it is bought, so it counts only
        // when it is two weeks old; else one cheap file would make any buyer look known.
        this.prisma.order.count({
          where: {
            accountId,
            subOrders: {
              some: {
                status: 'delivered',
                OR: [{ kind: 'physical' }, { deliveredAt: { lt: hoursAgo(14 * 24) } }],
              },
            },
          },
        }),
        this.prisma.order.count({ where: { accountId } }),
        this.prisma.$queryRaw<{ n: number }[]>`
          SELECT COUNT(DISTINCT c."id")::int AS "n"
          FROM "payment"."chargeback" c
          JOIN "orders"."sub_order" s ON s."id" = c."sub_order_id"
          JOIN "orders"."order" o ON o."id" = s."order_id"
          WHERE c."reason" = 'fraudulent' AND c."outcome" IS DISTINCT FROM 'won'
            AND (o."account_id" = ${accountId}::uuid OR EXISTS (
              SELECT 1 FROM "fraud"."card_attempt" a
              WHERE a."order_id" = o."id" AND a."fingerprint" = ${fingerprint}))`,
        this.prisma.fraudCardAttempt.findMany({
          where: {
            accountId,
            result: 'declined',
            createdAt: { gt: hoursAgo(24) },
            fingerprint: { not: null },
          },
          distinct: ['fingerprint'],
          select: { fingerprint: true },
        }),
        fingerprint === null
          ? []
          : this.prisma.fraudCardAttempt.findMany({
              where: {
                fingerprint,
                result: 'approved',
                createdAt: { gt: hoursAgo(30 * 24) },
                accountId: { not: accountId },
              },
              distinct: ['accountId'],
              select: { accountId: true },
            }),
        addressHash === null
          ? []
          : this.prisma.fraudOrderCheck.findMany({
              where: {
                addressHash,
                createdAt: { gt: hoursAgo(30 * 24) },
                accountId: { not: accountId },
              },
              distinct: ['accountId'],
              select: { accountId: true },
            }),
        networkHash === null
          ? []
          : this.prisma.fraudOrderCheck.findMany({
              where: {
                networkHash,
                createdAt: { gt: hoursAgo(24) },
                accountId: { not: accountId },
              },
              distinct: ['accountId'],
              select: { accountId: true },
            }),
      ]);
    return {
      grandTotalMinor: input.grandTotalMinor,
      digitalTotalMinor: input.digitalTotalMinor,
      largestQty: input.largestQty,
      deliveredOrders,
      earlierOrders,
      fraudChargebacks: chargebacks[0]?.n ?? 0,
      otherDeclinedCards: declined.filter((d) => d.fingerprint !== fingerprint).length,
      accountsOnCard: fingerprint === null ? 0 : onCard.length + 1,
      accountsOnAddress: addressHash === null ? 0 : onAddress.length + 1,
      accountsOnNetwork: networkHash === null ? 0 : onNetwork.length + 1,
      card: input.card,
    };
  }

  private networkHash(ip: string | undefined): string | null {
    const address = publicAddress(ip);
    return address === null ? null : this.secrets.keyedHash('fraud-network', address);
  }

  private addressHash(address: CheckedAddress | null): string | null {
    if (address === null) return null;
    const { line1, line2, city, state, postalCode, country } = address;
    const text = [line1, line2 ?? '', city, state, postalCode.slice(0, 5), country]
      .map((p) =>
        p
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim(),
      )
      .join('|');
    return this.secrets.keyedHash('fraud-address', text);
  }

  private failed(what: string, err: unknown): void {
    this.logger.error(`Fraud: ${what}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** FR-T8: 48 hours, but before the job that cancels orders whose card hold runs out. */
export function holdDeadline(now: Date, cardHoldEndsAt: Date | null): Date {
  const latest = now.getTime() + FRAUD_HOLD_MAX_HOURS * 3_600_000;
  if (cardHoldEndsAt === null) return new Date(latest);
  return new Date(
    Math.min(latest, cardHoldEndsAt.getTime() - HOLD_EXPIRY_CANCEL_HOURS * 3_600_000),
  );
}

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 3_600_000);
}

async function lockAccount(tx: Prisma.TransactionClient, accountId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fraud:${accountId}`}, 0))`;
}
