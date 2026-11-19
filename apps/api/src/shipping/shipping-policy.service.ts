import { Inject, Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';

export interface SellerShippingQuote {
  flatRateMinor: bigint;
  freeOverMinor: bigint | null;
  shippingMinor: bigint;
}

export interface ShippingPolicyRecord {
  sellerId: string;
  flatRateMinor: bigint;
  freeOverMinor: bigint | null;
  currency: string;
}

export interface ShippingPolicyDbClient {
  shippingPolicy: {
    findUnique(args: { where: { sellerId: string } }): Promise<ShippingPolicyRecord | null>;
  };
}

@Injectable()
export class ShippingPolicyService {
  constructor(
    @Inject(PrismaService) private readonly prisma: ShippingPolicyDbClient,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
  ) {}

  async calculateShipping(
    sellerId: string,
    itemsSubtotalMinor: bigint,
  ): Promise<SellerShippingQuote> {
    const defaultFlatMinor =
      this.env?.SHIPPING_DEFAULT_FLAT_MINOR !== undefined
        ? BigInt(this.env.SHIPPING_DEFAULT_FLAT_MINOR)
        : 599n;

    const policy = await this.prisma.shippingPolicy.findUnique({
      where: { sellerId },
    });

    const flatRateMinor = policy ? policy.flatRateMinor : defaultFlatMinor;
    const freeOverMinor = policy ? policy.freeOverMinor : null;

    if (freeOverMinor !== null && itemsSubtotalMinor >= freeOverMinor) {
      return {
        flatRateMinor,
        freeOverMinor,
        shippingMinor: 0n,
      };
    }

    return {
      flatRateMinor,
      freeOverMinor,
      shippingMinor: flatRateMinor,
    };
  }
}
