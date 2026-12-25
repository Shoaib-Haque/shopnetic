import { Injectable } from '@nestjs/common';
import {
  deliverByDate,
  resolveZone,
  totalWeightG,
  zonePrice,
  type CartShipping,
  type DeliveryEstimate,
} from '@shopnetic/contracts';
import type { ShippingZone } from '@shopnetic/db';
import { PrismaService } from '../prisma/prisma.service.js';

/** `orders.platform_shipping` holds exactly one row (DB CHECK). */
export const PLATFORM_SHIPPING_ID = 1;

/**
 * Shipping to one address, read once per request so every seller part of it is priced alike
 * (plan/50 SH-T7). The fee is per seller part, however many boxes it takes (SH-P4).
 */
export class ShippingQuote {
  constructor(
    readonly zone: ShippingZone,
    private readonly weightBySeller: ReadonlyMap<string, number>,
  ) {}

  weightG(sellerId: string): number {
    return this.weightBySeller.get(sellerId) ?? 0;
  }

  /** Before a free-shipping code (SH-T9). Nothing is charged where nothing is delivered. */
  price(sellerId: string, itemsMinor: bigint): { feeMinor: bigint; fullFeeMinor: bigint } {
    if (!this.zone.delivers) return { feeMinor: 0n, fullFeeMinor: 0n };
    return zonePrice(this.zone, this.weightG(sellerId), itemsMinor);
  }

  deliverBy(from: Date, handlingDays: number): string | null {
    return this.zone.delivers ? deliverByDate(from, handlingDays, this.zone.daysMax) : null;
  }

  cartView(sellerId: string, itemsMinor: bigint, handlingDays: number, now: Date): CartShipping {
    const { feeMinor, fullFeeMinor } = this.price(sellerId, itemsMinor);
    return {
      delivers: this.zone.delivers,
      feeMinor: Number(feeMinor),
      fullFeeMinor: Number(fullFeeMinor),
      deliverBy: this.deliverBy(now, handlingDays),
    };
  }
}

@Injectable()
export class ShippingPriceService {
  constructor(private readonly prisma: PrismaService) {}

  /** The price of a return pickup (plan/47 RT-D3); buyers' shipping comes from `quote`. */
  async getPrice(): Promise<{ flatRateMinor: bigint }> {
    return this.prisma.platformShipping.findUniqueOrThrow({
      where: { id: PLATFORM_SHIPPING_ID },
      select: { flatRateMinor: true },
    });
  }

  /** Never falls back to a guess: a missing rest zone or settings row is an error. */
  async quote(
    address: { state: string; postalCode: string },
    lines: readonly { sellerId: string; variantId: string; qty: number }[],
  ): Promise<ShippingQuote> {
    const [zones, settings, variants] = await Promise.all([
      this.liveZones(),
      this.prisma.platformShipping.findUniqueOrThrow({
        where: { id: PLATFORM_SHIPPING_ID },
        select: { defaultWeightG: true },
      }),
      this.prisma.variant.findMany({
        where: { id: { in: [...new Set(lines.map((l) => l.variantId))] } },
        select: { id: true, weightG: true },
      }),
    ]);
    const weightOf = new Map(variants.map((v) => [v.id, v.weightG]));
    const linesBySeller = new Map<string, { qty: number; weightG: number | null }[]>();
    for (const l of lines) {
      const own = linesBySeller.get(l.sellerId) ?? [];
      own.push({ qty: l.qty, weightG: weightOf.get(l.variantId) ?? null });
      linesBySeller.set(l.sellerId, own);
    }
    return new ShippingQuote(
      resolveZone(address, zones),
      new Map(
        [...linesBySeller].map(([id, own]) => [id, totalWeightG(own, settings.defaultWeightG)]),
      ),
    );
  }

  /** Quote to the buyer's default address, `null` without one (SH-T11). */
  async quoteForBuyer(
    accountId: string,
    lines: readonly { sellerId: string; variantId: string; qty: number }[],
  ): Promise<ShippingQuote | null> {
    const address = await this.defaultAddress(accountId);
    return address && this.quote(address, lines);
  }

  async estimateForBuyer(accountId: string): Promise<DeliveryEstimate> {
    const address = await this.defaultAddress(accountId);
    if (!address) return null;
    const { delivers, daysMin, daysMax } = resolveZone(address, await this.liveZones());
    return { delivers, daysMin, daysMax };
  }

  /**
   * Public visitor delivery estimate by postal/ZIP code (plan/54 SR-D13, SR-T19).
   * Returns zone delivery window and estimated base fee (using default item weight).
   */
  async estimateForPostalCode(postalCode: string): Promise<{
    postalCode: string;
    delivers: boolean;
    daysMin: number;
    daysMax: number;
    feeMinor: number;
  }> {
    const [zones, settings] = await Promise.all([
      this.liveZones(),
      this.prisma.platformShipping.findUniqueOrThrow({
        where: { id: PLATFORM_SHIPPING_ID },
        select: { defaultWeightG: true },
      }),
    ]);
    const zone = resolveZone({ state: '', postalCode }, zones);
    const { feeMinor } = zone.delivers
      ? zonePrice(zone, settings.defaultWeightG, 0n)
      : { feeMinor: 0n };
    return {
      postalCode,
      delivers: zone.delivers,
      daysMin: zone.daysMin,
      daysMax: zone.daysMax,
      feeMinor: Number(feeMinor),
    };
  }

  private liveZones(): Promise<ShippingZone[]> {
    return this.prisma.shippingZone.findMany({ where: { archivedAt: null } });
  }

  private defaultAddress(accountId: string): Promise<{ state: string; postalCode: string } | null> {
    return this.prisma.address.findFirst({
      where: { accountId, isDefault: true, deletedAt: null },
      select: { state: true, postalCode: true },
    });
  }
}
