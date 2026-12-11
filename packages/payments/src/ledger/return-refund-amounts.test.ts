import { describe, expect, it } from 'vitest';
import { ledgerAccounts } from './accounts.js';
import {
  returnCommissionReversalJournal,
  returnRefundJournal,
  returnSellerDebitMinor,
} from './journals.js';
import {
  lineCommissionShares,
  returnAdminFee,
  returnRefundAmounts,
  type ReturnRefundLineInput,
  type ReturnRefundParcelInput,
} from './return-amounts.js';

const SELLER = '0193a000-0000-7000-8000-0000000000aa';
const REFUND = '0193a000-0000-7000-8000-0000000000bb';

const noDiscountParcel = (
  over: Partial<ReturnRefundParcelInput> = {},
): ReturnRefundParcelInput => ({
  shippingMinor: 499n,
  platformShippingDiscountMinor: 0n,
  sellerShippingDiscountMinor: 0n,
  shippingTaxMinor: 40n,
  platformDiscountMinor: 0n,
  pointsDiscountMinor: 0n,
  platformAlreadyMinor: 0n,
  pointsAlreadyMinor: 0n,
  ...over,
});

const line = (over: Partial<ReturnRefundLineInput>): ReturnRefundLineInput => ({
  orderLineId: 'l1',
  qty: 1,
  alreadyQty: 0,
  lineQty: 1,
  lineTotalMinor: 1000n,
  platformDiscountMinor: 0n,
  sellerDiscountMinor: 0n,
  itemTaxMinor: 80n,
  commissionMinor: 100n,
  ...over,
});

function balanced(lines: { debitMinor: bigint; creditMinor: bigint }[]): boolean {
  const d = lines.reduce((s, l) => s + l.debitMinor, 0n);
  const c = lines.reduce((s, l) => s + l.creditMinor, 0n);
  return d === c;
}

describe('returnRefundAmounts (plan/47 RT-T7, RT-D13)', () => {
  it('Example A: mug back on changed-mind refunds $5.81, commission back $0.80', () => {
    // Parcel tee $20 + mug $10, commission 10 % = $3.00 split by line.
    const shares = lineCommissionShares(300n, [
      { id: 'a-tee', lineTotalMinor: 2000n, sellerDiscountMinor: 0n },
      { id: 'b-mug', lineTotalMinor: 1000n, sellerDiscountMinor: 0n },
    ]);
    expect(shares.get('b-mug')).toBe(100n);
    const a = returnRefundAmounts(
      noDiscountParcel(),
      [line({ orderLineId: 'b-mug', commissionMinor: shares.get('b-mug') ?? 0n })],
      'changed_mind',
      false,
      499n,
    );
    expect(a.itemsMinor).toBe(1000n);
    expect(a.itemTaxMinor).toBe(80n);
    expect(a.shippingMinor).toBe(0n);
    expect(a.buyerPickupFeeMinor).toBe(499n);
    expect(a.sellerPickupFeeMinor).toBe(0n);
    expect(a.totalMinor).toBe(581n);
    expect(a.commissionMinor).toBe(100n);
    expect(a.adminFeeMinor).toBe(20n);
    expect(a.commissionBackMinor).toBe(80n);
  });

  it('Example B as card: damaged lamp, whole parcel, seller-fault refunds $48.99 and charges the seller $4.99', () => {
    const a = returnRefundAmounts(
      noDiscountParcel(),
      [line({ lineTotalMinor: 4000n, itemTaxMinor: 360n, commissionMinor: 400n })],
      'seller_fault',
      true,
      499n,
    );
    expect(a.totalMinor).toBe(4899n);
    expect(a.shippingMinor).toBe(499n);
    expect(a.shippingTaxMinor).toBe(40n);
    expect(a.buyerPickupFeeMinor).toBe(0n);
    expect(a.sellerPickupFeeMinor).toBe(499n);
    expect(a.adminFeeMinor).toBe(80n);
    expect(a.commissionBackMinor).toBe(320n);
  });

  it('caps the admin fee at $5.00 per item', () => {
    expect(returnAdminFee(3000n, 1)).toBe(500n);
    expect(returnAdminFee(6000n, 2)).toBe(1000n);
    expect(returnAdminFee(1000n, 1)).toBe(200n);
    expect(returnAdminFee(0n, 3)).toBe(0n);
  });

  it('never keeps more admin fee than the commission it comes from', () => {
    for (const c of [0n, 1n, 4n, 99n, 2500n, 10_000n]) {
      for (const q of [1, 2, 5]) {
        const fee = returnAdminFee(c, q);
        expect(fee).toBeLessThanOrEqual(c);
        expect(fee).toBeGreaterThanOrEqual(0n);
      }
    }
  });

  it('several returns of one line add up to exactly the line', () => {
    const base = { lineQty: 3, lineTotalMinor: 1000n, itemTaxMinor: 100n, commissionMinor: 101n };
    const parts = [0, 1, 2].map((already) =>
      returnRefundAmounts(
        noDiscountParcel(),
        [line({ ...base, qty: 1, alreadyQty: already })],
        'seller_fault',
        false,
        0n,
      ),
    );
    expect(parts.reduce((s, p) => s + p.itemsMinor, 0n)).toBe(1000n);
    expect(parts.reduce((s, p) => s + p.itemTaxMinor, 0n)).toBe(100n);
    expect(parts.reduce((s, p) => s + p.commissionMinor, 0n)).toBe(101n);
  });

  it('pickup fee on changed-mind never takes the refund below 0', () => {
    const a = returnRefundAmounts(
      noDiscountParcel(),
      [line({ lineTotalMinor: 300n, itemTaxMinor: 24n })],
      'changed_mind',
      false,
      499n,
    );
    expect(a.buyerPickupFeeMinor).toBe(324n);
    expect(a.totalMinor).toBe(0n);
  });

  it('points come back in the share of the platform discount', () => {
    const a = returnRefundAmounts(
      noDiscountParcel({ platformDiscountMinor: 400n, pointsDiscountMinor: 300n }),
      [line({ platformDiscountMinor: 200n })],
      'changed_mind',
      false,
      0n,
    );
    expect(a.platformDiscountMinor).toBe(200n);
    expect(a.pointsMinor).toBe(150n);
    expect(a.itemsMinor).toBe(800n);
  });
});

describe('return refund journals (plan/47 RT-T9)', () => {
  const a = returnRefundAmounts(
    noDiscountParcel(),
    [line({ commissionMinor: 100n })],
    'changed_mind',
    false,
    499n,
  );

  it('Example A before release: escrow gives $10.00, card gets $5.81, pickup $4.99 to shipping revenue', () => {
    const seller = returnSellerDebitMinor(a);
    expect(seller).toBe(1000n);
    const j = returnRefundJournal(REFUND, 'RT-261212-AAAAAA', a, [
      { account: ledgerAccounts.escrow(SELLER), debitMinor: seller },
    ]);
    expect(balanced(j.lines)).toBe(true);
    const by = (code: string) => j.lines.find((l) => l.account.code === code);
    expect(by(`escrow:${SELLER}`)?.debitMinor).toBe(1000n);
    expect(by('tax_payable')?.debitMinor).toBe(80n);
    expect(by('gateway_clearing')?.creditMinor).toBe(581n);
    expect(by('shipping_revenue')?.creditMinor).toBe(499n);
    expect(j.refType).toBe('refund');
    expect(j.refId).toBe(REFUND);
  });

  it('Example A commission: $0.80 back, $0.20 admin fee stays in commission revenue', () => {
    const j = returnCommissionReversalJournal(
      REFUND,
      'RT-261212-AAAAAA',
      a.commissionBackMinor,
      ledgerAccounts.sellerAvailable(SELLER),
    );
    expect(j?.lines.find((l) => l.account.code === 'commission_revenue')?.debitMinor).toBe(80n);
  });

  it('after release the seller side can be split between available and receivable', () => {
    const j = returnRefundJournal(REFUND, 'RT-261212-AAAAAA', a, [
      { account: ledgerAccounts.sellerAvailable(SELLER), debitMinor: 300n },
      { account: ledgerAccounts.sellerReceivable(SELLER), debitMinor: 700n },
    ]);
    expect(balanced(j.lines)).toBe(true);
  });

  it('refuses a seller side that does not match the refund', () => {
    expect(() =>
      returnRefundJournal(REFUND, 'RT-261212-AAAAAA', a, [
        { account: ledgerAccounts.escrow(SELLER), debitMinor: 999n },
      ]),
    ).toThrow();
  });

  it('balances with platform discount, points and refunded shipping discounts', () => {
    const b = returnRefundAmounts(
      noDiscountParcel({
        platformDiscountMinor: 400n,
        pointsDiscountMinor: 100n,
        platformShippingDiscountMinor: 100n,
        sellerShippingDiscountMinor: 50n,
      }),
      [line({ platformDiscountMinor: 400n, sellerDiscountMinor: 100n, lineTotalMinor: 2000n })],
      'seller_fault',
      true,
      499n,
    );
    const j = returnRefundJournal(REFUND, 'RT-1', b, [
      { account: ledgerAccounts.escrow(SELLER), debitMinor: returnSellerDebitMinor(b) },
    ]);
    expect(balanced(j.lines)).toBe(true);
    expect(b.totalMinor).toBe(1500n + 80n + 349n + 40n);
  });
});
