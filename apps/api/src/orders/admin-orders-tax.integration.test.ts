import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import type { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { StockService } from '../inventory/stock.service.js';
import { AdminOrdersService } from './admin-orders.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('Admin order tax block (plan/33 TX-T19, integration)', () => {
  const prisma = getPrismaClient();
  // `get` reads only; payments and stock are not used.
  const service = new AdminOrdersService(
    prisma as PrismaService,
    {} as PaymentOperationsService,
    {} as StockService,
  );

  async function order(o: { calc: string | null; exempt?: boolean }) {
    return prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId: randomUUID(),
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        itemsSubtotalMinor: 1999n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 200n,
        grandTotalMinor: 2698n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: randomUUID(),
            sellerNameSnapshot: 'itest',
            status: 'picked_up',
            itemsSubtotalMinor: 1999n,
            shippingMinor: 499n,
            taxMinor: 200n,
            shippingTaxMinor: 40n,
            taxCalculationRef: o.calc,
            taxExempt: o.exempt ?? false,
            totalMinor: 2698n,
            lines: {
              create: {
                offerId: randomUUID(),
                variantId: randomUUID(),
                productId: randomUUID(),
                titleSnapshot: { en: 'Laptop' },
                qty: 1,
                unitPriceMinor: 1999n,
                lineTotalMinor: 1999n,
                taxMinor: 200n,
                taxCode: 'txcd_99999999',
              },
            },
          },
        },
      },
      include: { subOrders: true },
    });
  }

  it('Stripe-taxed parcel: split, line code, calculation and transactions with links', async () => {
    const o = await order({ calc: `taxcalc_it_${randomUUID().slice(0, 8)}` });
    const sub = o.subOrders[0]!;
    const saleRef = `tax_it_${randomUUID().slice(0, 8)}`;
    await prisma.taxTransaction.create({
      data: {
        subOrderId: sub.id,
        kind: 'sale',
        stripeRef: saleRef,
        reference: sub.id,
        amountTaxMinor: 200n,
      },
    });
    await prisma.taxTransaction.create({
      data: {
        subOrderId: sub.id,
        kind: 'reversal',
        stripeRef: `${saleRef}r`,
        reference: randomUUID(),
        amountTaxMinor: -160n,
      },
    });
    const detail = await service.get(o.id);
    const p = detail.parcels[0]!;
    expect(p.lines[0]).toMatchObject({ taxCode: 'txcd_99999999', taxMinor: 200 });
    expect(p.tax).toEqual({
      shippingTaxMinor: 40,
      exempt: false,
      calculationRef: sub.taxCalculationRef,
      transactions: [
        expect.objectContaining({
          kind: 'sale',
          stripeRef: saleRef,
          amountTaxMinor: 200,
          dashboardUrl: `https://dashboard.stripe.com/test/tax/transactions/${saleRef}`,
        }),
        expect.objectContaining({ kind: 'reversal', amountTaxMinor: -160 }),
      ],
    });
  });

  it('fake-rate parcel has no tax block; an exempt one has it', async () => {
    const plain = await service.get((await order({ calc: null })).id);
    expect(plain.parcels[0]?.tax).toBeNull();
    const exempt = await service.get((await order({ calc: null, exempt: true })).id);
    expect(exempt.parcels[0]?.tax).toMatchObject({ exempt: true, transactions: [] });
  });
});
