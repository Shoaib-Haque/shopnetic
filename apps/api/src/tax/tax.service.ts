import { Injectable, Logger } from '@nestjs/common';
import type { AddressView } from '@shopnetic/contracts';

export interface TaxQuoteSubOrder {
  itemsMinor: bigint;
  shippingMinor: bigint;
}

export interface TaxQuoteParams {
  address: AddressView | null;
  subOrders: TaxQuoteSubOrder[];
}

@Injectable()
export class TaxService {
  private readonly logger = new Logger(TaxService.name);

  quote(params: TaxQuoteParams): bigint[] {
    const rateBps = Number(process.env.TAX_FAKE_RATE_BPS ?? '825');

    return params.subOrders.map((subOrder) => {
      const taxableMinor = subOrder.itemsMinor + subOrder.shippingMinor;
      if (taxableMinor <= 0n) return 0n;
      // Half-up rounding: (taxable * rateBps + 5000) / 10000
      const taxMinor = (taxableMinor * BigInt(rateBps) + 5000n) / 10000n;
      return taxMinor;
    });
  }
}
