import { Injectable } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import type { ShippingPriceView, UpdateShippingPriceRequest } from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** `orders.platform_shipping` holds exactly one row (DB CHECK). */
const PRICE_ID = 1;

export interface ShippingPrice {
  flatRateMinor: bigint;
  /** `null` = never free. */
  freeOverMinor: bigint | null;
}

interface RequestMeta {
  ip?: string;
  correlationId?: string;
}

/** Shipping for one parcel, i.e. one seller's part of the order (plan/42 OL-D18). */
export function calculateShipping(price: ShippingPrice, itemsSubtotalMinor: bigint): bigint {
  if (price.freeOverMinor !== null && itemsSubtotalMinor >= price.freeOverMinor) return 0n;
  return price.flatRateMinor;
}

@Injectable()
export class ShippingPriceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Read once per request, so every parcel of it is priced alike. Never falls back to a guess. */
  async getPrice(): Promise<ShippingPrice> {
    return this.prisma.platformShipping.findUniqueOrThrow({
      where: { id: PRICE_ID },
      select: { flatRateMinor: true, freeOverMinor: true },
    });
  }

  async getView(): Promise<ShippingPriceView> {
    const row = await this.prisma.platformShipping.findUniqueOrThrow({ where: { id: PRICE_ID } });
    const editor = row.updatedBy
      ? await this.prisma.account.findUnique({
          where: { id: row.updatedBy },
          select: { email: true },
        })
      : null;
    return {
      ...toAmounts(row),
      currency: 'USD',
      updatedBy: row.updatedBy ? { id: row.updatedBy, email: editor?.email ?? null } : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async update(
    input: UpdateShippingPriceRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<ShippingPriceView> {
    const before = await this.prisma.$transaction(async (tx) => {
      // Lock the row: two staff saving at once must not both pass the stale check.
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM orders.platform_shipping WHERE id = ${PRICE_ID} FOR UPDATE`,
      );
      const current = await tx.platformShipping.findUniqueOrThrow({ where: { id: PRICE_ID } });
      if (Date.parse(input.expectedUpdatedAt) !== current.updatedAt.getTime()) {
        throw new AppError('CONFLICT', 409, {
          detail: 'shipping price changed since it was loaded',
        });
      }
      const amounts = toAmounts(current);
      if (
        amounts.flatRateMinor === input.flatRateMinor &&
        amounts.freeOverMinor === input.freeOverMinor
      ) {
        return null; // nothing changed: no write, no audit row
      }
      await tx.platformShipping.update({
        where: { id: PRICE_ID },
        data: {
          flatRateMinor: BigInt(input.flatRateMinor),
          freeOverMinor: input.freeOverMinor === null ? null : BigInt(input.freeOverMinor),
          updatedBy: actor.accountId,
        },
      });
      return amounts;
    });

    if (before) {
      await this.audit.record({
        actorAccountId: actor.accountId,
        action: 'orders.shipping_price_updated',
        targetType: 'platform_shipping',
        targetId: String(PRICE_ID),
        before,
        after: { flatRateMinor: input.flatRateMinor, freeOverMinor: input.freeOverMinor },
        ...(meta.ip ? { ip: meta.ip } : {}),
        ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
      });
    }
    return this.getView();
  }
}

function toAmounts(price: ShippingPrice): { flatRateMinor: number; freeOverMinor: number | null } {
  return {
    flatRateMinor: Number(price.flatRateMinor),
    freeOverMinor: price.freeOverMinor === null ? null : Number(price.freeOverMinor),
  };
}
