import type { PrismaClient } from '@shopnetic/db';
import { providerShippingTax, refundAmounts, type ParcelAmounts } from '../ledger/amounts.js';
import { parseUtcDay, type UtcDayBounds } from './utc-day.js';

const USD = 'USD';

export interface DailySellerAccumulator {
  day: Date;
  sellerId: string;
  currency: string;
  paidParcels: number;
  units: number;
  placedParcels: number;
  itemSalesMinor: bigint;
  shippingChargedMinor: bigint;
  grossSalesMinor: bigint;
  sellerDiscountMinor: bigint;
  platformDiscountMinor: bigint;
  taxCollectedMinor: bigint;
  buyerPaidMinor: bigint;
  commissionMinor: bigint;
  refundsCount: number;
  refundsMinor: bigint;
  refundedWithoutTaxMinor: bigint;
  refundedTaxMinor: bigint;
  refundedUnits: number;
  netSalesMinor: bigint;
  cancelledBuyer: number;
  cancelledSeller: number;
  cancelledAdmin: number;
  cancelledSystem: number;
}

export interface DailyProductAccumulator {
  day: Date;
  sellerId: string;
  productId: string;
  variantId: string;
  currency: string;
  categoryId: string | null;
  units: number;
  itemSalesMinor: bigint;
  refundedUnits: number;
  refundedItemMinor: bigint;
}

export interface DailySellerMoneyAccumulator {
  day: Date;
  sellerId: string;
  currency: string;
  commissionMinor: bigint;
  refundMinor: bigint;
  reserveHoldMinor: bigint;
  reserveReleaseMinor: bigint;
  owedOffsetMinor: bigint;
  payoutTransferMinor: bigint;
  payoutTransferReversalMinor: bigint;
  payoutOutsideMinor: bigint;
  releaseMinor: bigint;
  commissionReversalMinor: bigint;
  chargebackLostMinor: bigint;
}

export interface DailyPlatformRowData {
  day: Date;
  currency: string;
  orders: number;
  paidParcels: number;
  units: number;
  placedOrders: number;
  placedParcels: number;
  itemSalesMinor: bigint;
  shippingChargedMinor: bigint;
  grossSalesMinor: bigint;
  sellerDiscountMinor: bigint;
  platformDiscountMinor: bigint;
  taxCollectedMinor: bigint;
  buyerPaidMinor: bigint;
  commissionMinor: bigint;
  commissionReversalMinor: bigint;
  refundsCount: number;
  refundsMinor: bigint;
  refundedWithoutTaxMinor: bigint;
  refundedTaxMinor: bigint;
  refundedUnits: number;
  netSalesMinor: bigint;
  cardFeesMinor: bigint;
  chargebackOpenedCount: number;
  chargebackOpenedMinor: bigint;
  chargebackFeeMinor: bigint;
  chargebackLostCount: number;
  chargebackLostMinor: bigint;
  payoutsSentMinor: bigint;
  platformNetMinor: bigint;
  cancelledBuyer: number;
  cancelledSeller: number;
  cancelledAdmin: number;
  cancelledSystem: number;
}

export interface DailyOpsRowData {
  day: Date;
  sellersApplied: number;
  sellersApproved: number;
  sellerApprovalHours: bigint;
  kycReviewed: number;
  kycReviewHours: bigint;
  disputesOpened: number;
  disputesResolved: number;
  disputeResolveHours: bigint;
  fraudReportsOpened: number;
  fraudReportsResolved: number;
  reviewsHidden: number;
  parcelsFlaggedLate: number;
}

export interface ComputedDayRollup {
  bounds: UtcDayBounds;
  sellers: DailySellerAccumulator[];
  products: DailyProductAccumulator[];
  platform: DailyPlatformRowData;
  sellerMoney: DailySellerMoneyAccumulator[];
  ops: DailyOpsRowData;
}

function emptySeller(day: Date, sellerId: string): DailySellerAccumulator {
  return {
    day,
    sellerId,
    currency: USD,
    paidParcels: 0,
    units: 0,
    placedParcels: 0,
    itemSalesMinor: 0n,
    shippingChargedMinor: 0n,
    grossSalesMinor: 0n,
    sellerDiscountMinor: 0n,
    platformDiscountMinor: 0n,
    taxCollectedMinor: 0n,
    buyerPaidMinor: 0n,
    commissionMinor: 0n,
    refundsCount: 0,
    refundsMinor: 0n,
    refundedWithoutTaxMinor: 0n,
    refundedTaxMinor: 0n,
    refundedUnits: 0,
    netSalesMinor: 0n,
    cancelledBuyer: 0,
    cancelledSeller: 0,
    cancelledAdmin: 0,
    cancelledSystem: 0,
  };
}

function emptySellerMoney(day: Date, sellerId: string): DailySellerMoneyAccumulator {
  return {
    day,
    sellerId,
    currency: USD,
    commissionMinor: 0n,
    refundMinor: 0n,
    reserveHoldMinor: 0n,
    reserveReleaseMinor: 0n,
    owedOffsetMinor: 0n,
    payoutTransferMinor: 0n,
    payoutTransferReversalMinor: 0n,
    payoutOutsideMinor: 0n,
    releaseMinor: 0n,
    commissionReversalMinor: 0n,
    chargebackLostMinor: 0n,
  };
}

function afterStatus(after: unknown): string | null {
  if (typeof after !== 'object' || after === null) return null;
  const val: unknown = Reflect.get(after, 'status');
  return typeof val === 'string' ? val : null;
}

function roundedHours(from: Date, to: Date): bigint {
  const diff = to.getTime() - from.getTime();
  if (diff <= 0) return 0n;
  return BigInt(Math.round(diff / 3_600_000));
}

function allocateByWeight(total: bigint, weights: readonly bigint[]): bigint[] {
  if (weights.length === 0) return [];
  const weightSum = weights.reduce((acc, w) => acc + w, 0n);
  const out: bigint[] = [];
  let allocated = 0n;
  for (let i = 0; i < weights.length; i++) {
    if (i === weights.length - 1) {
      out.push(total - allocated);
    } else if (weightSum === 0n) {
      const even = total / BigInt(weights.length);
      out.push(even);
      allocated += even;
    } else {
      const part = (total * (weights[i] ?? 0n)) / weightSum;
      out.push(part);
      allocated += part;
    }
  }
  return out;
}

type ReadTx = Pick<
  PrismaClient,
  | 'paymentCapture'
  | 'cashCollection'
  | 'ledgerJournal'
  | 'paymentRefund'
  | 'subOrder'
  | 'order'
  | 'chargeback'
  | 'ledgerEntry'
  | 'productReview'
  | 'misinformationReport'
  | 'disputeCase'
  | 'seller'
  | 'kycDocument'
  | 'auditEvent'
  | 'variant'
  | 'returnLine'
  | 'refundLine'
>;

/** Computes all section 2 & 3.1 rollup tables for one UTC day without writing. */
export async function computeDayRollup(tx: ReadTx, day: string | Date): Promise<ComputedDayRollup> {
  const bounds = parseUtcDay(day);
  const { dayDate, start, end } = bounds;

  const sellerMap = new Map<string, DailySellerAccumulator>();
  const getSeller = (sellerId: string) => {
    let row = sellerMap.get(sellerId);
    if (!row) {
      row = emptySeller(dayDate, sellerId);
      sellerMap.set(sellerId, row);
    }
    return row;
  };

  const productMap = new Map<string, DailyProductAccumulator>();
  const getProduct = (
    sellerId: string,
    productId: string,
    variantId: string,
    categoryId: string | null,
  ) => {
    const key = `${sellerId}:${productId}:${variantId}`;
    let row = productMap.get(key);
    if (!row) {
      row = {
        day: dayDate,
        sellerId,
        productId,
        variantId,
        currency: USD,
        categoryId,
        units: 0,
        itemSalesMinor: 0n,
        refundedUnits: 0,
        refundedItemMinor: 0n,
      };
      productMap.set(key, row);
    }
    return row;
  };

  // 1. Paid parcels (card capture succeeded OR COD cash collected), deduplicated per subOrderId.
  // A COD part the wallet paid in full takes no cash: its COD sale journal marks the paid moment.
  const [captures, collections, codSales] = await Promise.all([
    tx.paymentCapture.findMany({
      where: { status: 'succeeded', succeededAt: { gte: start, lt: end }, currency: USD },
      select: { subOrderId: true, feeMinor: true },
    }),
    tx.cashCollection.findMany({
      where: { createdAt: { gte: start, lt: end }, currency: USD },
      select: { subOrderId: true },
    }),
    tx.ledgerJournal.findMany({
      where: {
        type: 'cod_sale',
        refType: 'sub_order',
        createdAt: { gte: start, lt: end },
        currency: USD,
      },
      select: { refId: true },
    }),
  ]);

  const paidSubOrderIds = new Set<string>();
  let cardFeesMinor = 0n;
  for (const c of captures) {
    paidSubOrderIds.add(c.subOrderId);
    cardFeesMinor += c.feeMinor ?? 0n;
  }
  for (const c of collections) {
    paidSubOrderIds.add(c.subOrderId);
  }
  for (const j of codSales) {
    paidSubOrderIds.add(j.refId);
  }

  const paidParcelsList =
    paidSubOrderIds.size > 0
      ? await tx.subOrder.findMany({
          where: { id: { in: [...paidSubOrderIds] }, order: { currency: USD } },
          select: {
            id: true,
            orderId: true,
            sellerId: true,
            itemsSubtotalMinor: true,
            shippingMinor: true,
            sellerDiscountMinor: true,
            sellerShippingDiscountMinor: true,
            platformDiscountMinor: true,
            platformShippingDiscountMinor: true,
            taxMinor: true,
            totalMinor: true,
            commissionMinor: true,
            lines: {
              orderBy: { id: 'asc' },
              select: { productId: true, variantId: true, qty: true, lineTotalMinor: true },
            },
          },
        })
      : [];

  // 2. Succeeded refunds on this UTC day.
  const rawRefunds = await tx.paymentRefund.findMany({
    where: { status: 'succeeded', succeededAt: { gte: start, lt: end }, currency: USD },
    select: {
      id: true,
      subOrderId: true,
      amountMinor: true,
      reason: true,
      returnId: true,
      parcelId: true,
      digital: true,
      itemTaxMinor: true,
      shippingTaxMinor: true,
      commissionBackMinor: true,
    },
  });
  // plan/47 RT-T13: return refunds count their own lines, not the whole parcel.
  const returnRefundIds = rawRefunds.filter((r) => r.returnId !== null).map((r) => r.id);
  const returnedLines =
    returnRefundIds.length > 0
      ? await tx.returnLine.findMany({
          where: {
            refundItemsMinor: { not: null },
            returnRequest: { refunds: { some: { id: { in: returnRefundIds } } } },
          },
          select: {
            returnId: true,
            qty: true,
            refundItemsMinor: true,
            orderLine: { select: { productId: true, variantId: true } },
          },
        })
      : [];

  // plan/50 SH3: so do refunds of one box, and plan/51 DG-T46 of digital units (or the rest).
  const boxRefundIds = rawRefunds.filter((r) => r.parcelId !== null || r.digital).map((r) => r.id);
  const boxLines =
    boxRefundIds.length > 0
      ? await tx.refundLine.findMany({
          where: { refundId: { in: boxRefundIds } },
          select: { refundId: true, orderLineId: true, qty: true, itemsMinor: true },
        })
      : [];

  const refundSubIds = [...new Set(rawRefunds.map((r) => r.subOrderId))];
  const refundSubs =
    refundSubIds.length > 0
      ? await tx.subOrder.findMany({
          where: { id: { in: refundSubIds }, order: { currency: USD } },
          select: {
            id: true,
            sellerId: true,
            itemsSubtotalMinor: true,
            platformDiscountMinor: true,
            pointsDiscountMinor: true,
            sellerDiscountMinor: true,
            shippingMinor: true,
            platformShippingDiscountMinor: true,
            sellerShippingDiscountMinor: true,
            taxMinor: true,
            shippingTaxMinor: true,
            taxCalculationRef: true,
            totalMinor: true,
            commissionMinor: true,
            lines: {
              orderBy: { id: 'asc' },
              select: {
                id: true,
                productId: true,
                variantId: true,
                qty: true,
                lineTotalMinor: true,
              },
            },
          },
        })
      : [];
  const refundSubMap = new Map(refundSubs.map((s) => [s.id, s]));

  // Resolve categoryId for all variants touched by paid parcels or refunds.
  const variantIds = new Set<string>();
  for (const p of paidParcelsList) {
    for (const l of p.lines) variantIds.add(l.variantId);
  }
  for (const s of refundSubs) {
    for (const l of s.lines) variantIds.add(l.variantId);
  }
  for (const l of returnedLines) variantIds.add(l.orderLine.variantId);
  const variantCategories = new Map<string, string | null>();
  if (variantIds.size > 0) {
    const variants = await tx.variant.findMany({
      where: { id: { in: [...variantIds] } },
      select: { id: true, product: { select: { categoryId: true } } },
    });
    for (const v of variants) variantCategories.set(v.id, v.product.categoryId);
  }

  const paidOrderIds = new Set<string>();
  let platformUnits = 0;
  let platformItemSales = 0n;
  let platformShippingCharged = 0n;
  let platformSellerDiscount = 0n;
  let platformPlatformDiscount = 0n;
  let platformTaxCollected = 0n;
  let platformBuyerPaid = 0n;
  let platformCommission = 0n;

  for (const p of paidParcelsList) {
    paidOrderIds.add(p.orderId);
    const s = getSeller(p.sellerId);
    const gross = p.itemsSubtotalMinor + p.shippingMinor;
    const sellerDisc = p.sellerDiscountMinor + p.sellerShippingDiscountMinor;
    const platDisc = p.platformDiscountMinor + p.platformShippingDiscountMinor;
    const comm = p.commissionMinor ?? 0n;

    s.paidParcels += 1;
    s.itemSalesMinor += p.itemsSubtotalMinor;
    s.shippingChargedMinor += p.shippingMinor;
    s.grossSalesMinor += gross;
    s.sellerDiscountMinor += sellerDisc;
    s.platformDiscountMinor += platDisc;
    s.taxCollectedMinor += p.taxMinor;
    s.buyerPaidMinor += p.totalMinor;
    s.commissionMinor += comm;

    platformItemSales += p.itemsSubtotalMinor;
    platformShippingCharged += p.shippingMinor;
    platformSellerDiscount += sellerDisc;
    platformPlatformDiscount += platDisc;
    platformTaxCollected += p.taxMinor;
    platformBuyerPaid += p.totalMinor;
    platformCommission += comm;

    for (const l of p.lines) {
      s.units += l.qty;
      platformUnits += l.qty;
      const prod = getProduct(
        p.sellerId,
        l.productId,
        l.variantId,
        variantCategories.get(l.variantId) ?? null,
      );
      prod.units += l.qty;
      prod.itemSalesMinor += l.lineTotalMinor;
    }
  }

  let platformRefundsMinor = 0n;
  let platformRefundedWithoutTax = 0n;
  let platformRefundedTax = 0n;
  let platformRefundedUnits = 0;
  let platformCommissionReversal = 0n;

  let refundsCount = 0;
  for (const r of rawRefunds) {
    const sub = refundSubMap.get(r.subOrderId);
    if (!sub) continue;
    refundsCount += 1;
    const amounts: ParcelAmounts = {
      itemsMinor: sub.itemsSubtotalMinor,
      platformDiscountMinor: sub.platformDiscountMinor,
      pointsDiscountMinor: sub.pointsDiscountMinor,
      sellerDiscountMinor: sub.sellerDiscountMinor,
      shippingMinor: sub.shippingMinor,
      platformShippingDiscountMinor: sub.platformShippingDiscountMinor,
      sellerShippingDiscountMinor: sub.sellerShippingDiscountMinor,
      taxMinor: sub.taxMinor,
      shippingTaxMinor: providerShippingTax(sub),
      totalMinor: sub.totalMinor,
    };
    const s = getSeller(sub.sellerId);
    if (r.returnId !== null || r.parcelId !== null || r.digital) {
      const taxPart = r.itemTaxMinor + r.shippingTaxMinor;
      s.refundsCount += 1;
      s.refundsMinor += r.amountMinor;
      s.refundedTaxMinor += taxPart;
      s.refundedWithoutTaxMinor += r.amountMinor - taxPart;
      platformRefundsMinor += r.amountMinor;
      platformRefundedTax += taxPart;
      platformRefundedWithoutTax += r.amountMinor - taxPart;
      platformCommissionReversal += r.commissionBackMinor;
      for (const l of returnedLines) {
        if (l.returnId !== r.returnId) continue;
        s.refundedUnits += l.qty;
        platformRefundedUnits += l.qty;
        const prod = getProduct(
          sub.sellerId,
          l.orderLine.productId,
          l.orderLine.variantId,
          variantCategories.get(l.orderLine.variantId) ?? null,
        );
        prod.refundedUnits += l.qty;
        prod.refundedItemMinor += l.refundItemsMinor ?? 0n;
      }
      for (const l of boxLines) {
        if (l.refundId !== r.id) continue;
        s.refundedUnits += l.qty;
        platformRefundedUnits += l.qty;
        const line = sub.lines.find((x) => x.id === l.orderLineId);
        if (!line) continue;
        const prod = getProduct(
          sub.sellerId,
          line.productId,
          line.variantId,
          variantCategories.get(line.variantId) ?? null,
        );
        prod.refundedUnits += l.qty;
        prod.refundedItemMinor += l.itemsMinor;
      }
      continue;
    }
    const split = refundAmounts(amounts, r.reason === 'buyer_refused' ? 'buyer_refused' : 'full');
    const taxPart = split.taxMinor;
    const withoutTax = r.amountMinor - taxPart;

    s.refundsCount += 1;
    s.refundsMinor += r.amountMinor;
    s.refundedTaxMinor += taxPart;
    s.refundedWithoutTaxMinor += withoutTax;

    platformRefundsMinor += r.amountMinor;
    platformRefundedTax += taxPart;
    platformRefundedWithoutTax += withoutTax;
    platformCommissionReversal += sub.commissionMinor ?? 0n;

    const lineWeights = sub.lines.map((l) => l.lineTotalMinor);
    const allocatedItems = allocateByWeight(split.itemsMinor, lineWeights);
    for (let i = 0; i < sub.lines.length; i++) {
      const l = sub.lines[i];
      if (!l) continue;
      s.refundedUnits += l.qty;
      platformRefundedUnits += l.qty;
      const prod = getProduct(
        sub.sellerId,
        l.productId,
        l.variantId,
        variantCategories.get(l.variantId) ?? null,
      );
      prod.refundedUnits += l.qty;
      prod.refundedItemMinor += allocatedItems[i] ?? 0n;
    }
  }

  // 3. Cancellations & Placed counts.
  const [cancelledSubs, placedOrdersRows, placedSubs] = await Promise.all([
    tx.subOrder.findMany({
      where: { cancelledAt: { gte: start, lt: end }, order: { currency: USD } },
      select: { sellerId: true, cancelledBy: true },
    }),
    tx.order.count({
      where: { placedAt: { gte: start, lt: end }, currency: USD },
    }),
    tx.subOrder.findMany({
      where: { order: { placedAt: { gte: start, lt: end }, currency: USD } },
      select: { sellerId: true },
    }),
  ]);

  let cancelledBuyer = 0;
  let cancelledSeller = 0;
  let cancelledAdmin = 0;
  let cancelledSystem = 0;
  for (const c of cancelledSubs) {
    const s = getSeller(c.sellerId);
    if (c.cancelledBy === 'buyer') {
      s.cancelledBuyer += 1;
      cancelledBuyer += 1;
    } else if (c.cancelledBy === 'seller') {
      s.cancelledSeller += 1;
      cancelledSeller += 1;
    } else if (c.cancelledBy === 'staff') {
      s.cancelledAdmin += 1;
      cancelledAdmin += 1;
    } else {
      s.cancelledSystem += 1;
      cancelledSystem += 1;
    }
  }

  for (const p of placedSubs) {
    getSeller(p.sellerId).placedParcels += 1;
  }

  // Finalize netSalesMinor for every seller row.
  for (const s of sellerMap.values()) {
    s.netSalesMinor = s.grossSalesMinor - s.sellerDiscountMinor - s.refundedWithoutTaxMinor;
  }

  // 4. Chargebacks & Payouts for platform.
  const [openedChargebacks, lostChargebacks, payoutEntries] = await Promise.all([
    tx.chargeback.findMany({
      where: { openedAt: { gte: start, lt: end } },
      select: { amountMinor: true, feeMinor: true },
    }),
    tx.chargeback.findMany({
      where: { status: 'lost', closedAt: { gte: start, lt: end } },
      select: { amountMinor: true },
    }),
    tx.ledgerEntry.findMany({
      where: {
        journal: {
          type: { in: ['payout_transfer', 'payout_outside', 'payout_transfer_reversal'] },
          createdAt: { gte: start, lt: end },
        },
      },
      select: {
        debitMinor: true,
        creditMinor: true,
        account: { select: { code: true } },
        journal: { select: { type: true } },
      },
    }),
  ]);

  let chargebackOpenedMinor = 0n;
  let chargebackFeeMinor = 0n;
  for (const cb of openedChargebacks) {
    chargebackOpenedMinor += cb.amountMinor;
    chargebackFeeMinor += cb.feeMinor;
  }
  let chargebackLostMinor = 0n;
  for (const cb of lostChargebacks) {
    chargebackLostMinor += cb.amountMinor;
  }
  let payoutsSentMinor = 0n;
  for (const e of payoutEntries) {
    if (e.journal.type === 'payout_transfer' && e.account.code === 'gateway_clearing') {
      payoutsSentMinor += e.creditMinor;
    } else if (e.journal.type === 'payout_outside' && e.account.code === 'cash_office') {
      payoutsSentMinor += e.creditMinor;
    } else if (
      e.journal.type === 'payout_transfer_reversal' &&
      e.account.code === 'gateway_clearing'
    ) {
      payoutsSentMinor -= e.debitMinor;
    }
  }

  const platformGross = platformItemSales + platformShippingCharged;
  const platformNetSales = platformGross - platformSellerDiscount - platformRefundedWithoutTax;
  const platformNetMinor =
    platformCommission -
    platformCommissionReversal -
    platformPlatformDiscount -
    cardFeesMinor -
    chargebackLostMinor -
    chargebackFeeMinor;

  const platform: DailyPlatformRowData = {
    day: dayDate,
    currency: USD,
    orders: paidOrderIds.size,
    paidParcels: paidParcelsList.length,
    units: platformUnits,
    placedOrders: placedOrdersRows,
    placedParcels: placedSubs.length,
    itemSalesMinor: platformItemSales,
    shippingChargedMinor: platformShippingCharged,
    grossSalesMinor: platformGross,
    sellerDiscountMinor: platformSellerDiscount,
    platformDiscountMinor: platformPlatformDiscount,
    taxCollectedMinor: platformTaxCollected,
    buyerPaidMinor: platformBuyerPaid,
    commissionMinor: platformCommission,
    commissionReversalMinor: platformCommissionReversal,
    refundsCount,
    refundsMinor: platformRefundsMinor,
    refundedWithoutTaxMinor: platformRefundedWithoutTax,
    refundedTaxMinor: platformRefundedTax,
    refundedUnits: platformRefundedUnits,
    netSalesMinor: platformNetSales,
    cardFeesMinor,
    chargebackOpenedCount: openedChargebacks.length,
    chargebackOpenedMinor,
    chargebackFeeMinor,
    chargebackLostCount: lostChargebacks.length,
    chargebackLostMinor,
    payoutsSentMinor,
    platformNetMinor,
    cancelledBuyer,
    cancelledSeller,
    cancelledAdmin,
    cancelledSystem,
  };

  // 5. Seller money: ledger entries on seller accounts grouped by journal type.
  const sellerEntries = await tx.ledgerEntry.findMany({
    where: {
      account: { ownerType: 'seller', ownerId: { not: null } },
      journal: { createdAt: { gte: start, lt: end } },
    },
    select: {
      debitMinor: true,
      creditMinor: true,
      account: { select: { code: true, ownerId: true } },
      journal: { select: { type: true } },
    },
  });

  const sellerMoneyMap = new Map<string, DailySellerMoneyAccumulator>();
  const getSellerMoney = (sellerId: string) => {
    let row = sellerMoneyMap.get(sellerId);
    if (!row) {
      row = emptySellerMoney(dayDate, sellerId);
      sellerMoneyMap.set(sellerId, row);
    }
    return row;
  };

  for (const e of sellerEntries) {
    const sellerId = e.account.ownerId;
    if (!sellerId) continue;
    const m = getSellerMoney(sellerId);
    const t = e.journal.type;
    if (t === 'commission') {
      m.commissionMinor += e.debitMinor - e.creditMinor;
    } else if (t === 'commission_reversal') {
      m.commissionReversalMinor += e.creditMinor - e.debitMinor;
    } else if (t === 'refund') {
      m.refundMinor += e.debitMinor - e.creditMinor;
    } else if (t === 'reserve_hold') {
      if (e.account.code.startsWith('seller_reserve:')) m.reserveHoldMinor += e.creditMinor;
    } else if (t === 'reserve_release') {
      if (e.account.code.startsWith('seller_reserve:')) m.reserveReleaseMinor += e.debitMinor;
    } else if (t === 'owed_offset') {
      if (e.account.code.startsWith('seller_available:')) m.owedOffsetMinor += e.debitMinor;
    } else if (t === 'payout_transfer') {
      m.payoutTransferMinor += e.debitMinor - e.creditMinor;
    } else if (t === 'payout_transfer_reversal') {
      m.payoutTransferReversalMinor += e.creditMinor - e.debitMinor;
    } else if (t === 'payout_outside') {
      m.payoutOutsideMinor += e.debitMinor - e.creditMinor;
    } else if (t === 'release') {
      if (e.account.code.startsWith('seller_available:')) m.releaseMinor += e.creditMinor;
    } else if (t === 'chargeback_lost') {
      m.chargebackLostMinor += e.debitMinor - e.creditMinor;
    }
  }

  // 6. Operations metrics.
  const [
    sellersApplied,
    sellerStatusEvents,
    kycEvents,
    disputesOpened,
    disputeEvents,
    fraudReportsOpened,
    reportResolvedCount,
    reviewsHidden,
    parcelsFlaggedLate,
  ] = await Promise.all([
    tx.seller.count({ where: { createdAt: { gte: start, lt: end }, deletedAt: null } }),
    tx.auditEvent.findMany({
      where: { action: 'seller.status_change', createdAt: { gte: start, lt: end } },
      select: { targetId: true, after: true, createdAt: true },
    }),
    tx.auditEvent.findMany({
      where: {
        action: { in: ['seller.kyc_document_verified', 'seller.kyc_document_rejected'] },
        createdAt: { gte: start, lt: end },
      },
      select: { targetId: true, createdAt: true },
    }),
    tx.disputeCase.count({ where: { createdAt: { gte: start, lt: end } } }),
    tx.auditEvent.findMany({
      where: { action: 'dispute.adjudicated', createdAt: { gte: start, lt: end } },
      select: { targetId: true, createdAt: true },
    }),
    tx.misinformationReport.count({ where: { createdAt: { gte: start, lt: end } } }),
    tx.auditEvent.count({
      where: { action: 'report.resolved', createdAt: { gte: start, lt: end } },
    }),
    tx.productReview.count({
      where: { status: 'hidden', moderatedAt: { gte: start, lt: end } },
    }),
    tx.subOrder.count({ where: { lateAt: { gte: start, lt: end } } }),
  ]);

  const approvedEvents = sellerStatusEvents.filter(
    (e) => afterStatus(e.after) === 'approved' && e.targetId !== null,
  );
  let sellerApprovalHours = 0n;
  if (approvedEvents.length > 0) {
    const sellerIds = approvedEvents.map((e) => e.targetId).filter((v): v is string => v !== null);
    const sellerRows = await tx.seller.findMany({
      where: { id: { in: sellerIds } },
      select: { id: true, createdAt: true },
    });
    const createdMap = new Map(sellerRows.map((s) => [s.id, s.createdAt]));
    for (const ev of approvedEvents) {
      const created = ev.targetId ? createdMap.get(ev.targetId) : undefined;
      if (created) sellerApprovalHours += roundedHours(created, ev.createdAt);
    }
  }

  let kycReviewHours = 0n;
  if (kycEvents.length > 0) {
    const docIds = kycEvents.map((e) => e.targetId).filter((v): v is string => v !== null);
    const docs = await tx.kycDocument.findMany({
      where: { id: { in: docIds } },
      select: { id: true, createdAt: true },
    });
    const createdMap = new Map(docs.map((d) => [d.id, d.createdAt]));
    for (const ev of kycEvents) {
      const created = ev.targetId ? createdMap.get(ev.targetId) : undefined;
      if (created) kycReviewHours += roundedHours(created, ev.createdAt);
    }
  }

  let disputeResolveHours = 0n;
  if (disputeEvents.length > 0) {
    const disputeIds = disputeEvents.map((e) => e.targetId).filter((v): v is string => v !== null);
    const disputes = await tx.disputeCase.findMany({
      where: { id: { in: disputeIds } },
      select: { id: true, createdAt: true },
    });
    const createdMap = new Map(disputes.map((d) => [d.id, d.createdAt]));
    for (const ev of disputeEvents) {
      const created = ev.targetId ? createdMap.get(ev.targetId) : undefined;
      if (created) disputeResolveHours += roundedHours(created, ev.createdAt);
    }
  }

  const ops: DailyOpsRowData = {
    day: dayDate,
    sellersApplied,
    sellersApproved: approvedEvents.length,
    sellerApprovalHours,
    kycReviewed: kycEvents.length,
    kycReviewHours,
    disputesOpened,
    disputesResolved: disputeEvents.length,
    disputeResolveHours,
    fraudReportsOpened,
    fraudReportsResolved: reportResolvedCount,
    reviewsHidden,
    parcelsFlaggedLate,
  };

  return {
    bounds,
    sellers: [...sellerMap.values()],
    products: [...productMap.values()],
    platform,
    sellerMoney: [...sellerMoneyMap.values()],
    ops,
  };
}

/**
 * Computes and atomically rewrites all `report` tables for one UTC day (`plan/30` RP-T3).
 * Clears `final` and `ledgerOk` on `report.rollup_day` so the ledger check re-verifies it.
 */
export async function rollupDay(
  prisma: PrismaClient,
  day: string | Date,
  now: Date = new Date(),
): Promise<ComputedDayRollup> {
  return prisma.$transaction(
    async (tx) => {
      const computed = await computeDayRollup(tx, day);
      const dayDate = computed.bounds.dayDate;

      await tx.dailySellerReport.deleteMany({ where: { day: dayDate } });
      await tx.dailyProductReport.deleteMany({ where: { day: dayDate } });
      await tx.dailyPlatformReport.deleteMany({ where: { day: dayDate } });
      await tx.dailySellerMoneyReport.deleteMany({ where: { day: dayDate } });
      await tx.dailyOpsReport.deleteMany({ where: { day: dayDate } });

      if (computed.sellers.length > 0) {
        await tx.dailySellerReport.createMany({ data: computed.sellers });
      }
      if (computed.products.length > 0) {
        await tx.dailyProductReport.createMany({ data: computed.products });
      }
      await tx.dailyPlatformReport.create({ data: computed.platform });
      if (computed.sellerMoney.length > 0) {
        await tx.dailySellerMoneyReport.createMany({ data: computed.sellerMoney });
      }
      await tx.dailyOpsReport.create({ data: computed.ops });

      await tx.reportRollupDay.upsert({
        where: { day: dayDate },
        create: { day: dayDate, computedAt: now, final: false, finalAt: null, ledgerOk: null },
        update: { computedAt: now, final: false, finalAt: null, ledgerOk: null },
      });

      return computed;
    },
    { timeout: 30_000, maxWait: 5_000 },
  );
}

/** Returns the earliest UTC day with a paid moment (capture or COD cash collection), or null. */
export async function firstReportActivityDay(
  prisma: Pick<PrismaClient, 'paymentCapture' | 'cashCollection'>,
): Promise<Date | null> {
  const [firstCap, firstCash] = await Promise.all([
    prisma.paymentCapture.findFirst({
      where: { status: 'succeeded', succeededAt: { not: null }, currency: USD },
      orderBy: { succeededAt: 'asc' },
      select: { succeededAt: true },
    }),
    prisma.cashCollection.findFirst({
      where: { currency: USD },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    }),
  ]);
  const times: number[] = [];
  if (firstCap?.succeededAt) times.push(firstCap.succeededAt.getTime());
  if (firstCash?.createdAt) times.push(firstCash.createdAt.getTime());
  if (times.length === 0) return null;
  return parseUtcDay(new Date(Math.min(...times))).dayDate;
}
