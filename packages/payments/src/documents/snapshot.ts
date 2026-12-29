import {
  documentPostalAddressSchema,
  documentSnapshotSchema,
  localizedTextSchema,
  type CreditNoteReason,
  type DocumentBuyer,
  type DocumentLine,
  type DocumentPayment,
  type DocumentPlatform,
  type DocumentSeller,
  type DocumentSnapshot,
} from '@shopnetic/contracts';
import { splitTax, providerShippingTax, type ParcelAmounts } from '../ledger/amounts.js';
import type { LedgerTx } from '../ledger/ledger.js';
import { partialRefundLines } from '../operations/partial-refund.js';
import { codSaleAt } from '../operations/paid-moment.js';

export type PlatformLegalInfo = DocumentPlatform;

export const DEFAULT_PLATFORM_LEGAL: PlatformLegalInfo = {
  legalName: 'Shopnetic Marketplace Inc.',
  address: '1200 Market St, Suite 400, Wilmington, DE 19801, US',
};

export class DocumentNotDueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentNotDueError';
  }
}

export class DocumentAmountMismatchError extends Error {
  constructor(
    readonly refundId: string,
    readonly subOrderId: string,
    readonly expectedMinor: bigint,
    readonly actualMinor: bigint,
  ) {
    super(
      `Credit note total ${actualMinor.toString()} does not match -refund ${expectedMinor.toString()} for refund ${refundId}`,
    );
    this.name = 'DocumentAmountMismatchError';
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function nonEmpty(v: unknown, fallback = '—'): string {
  if (typeof v !== 'string') return fallback;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function formatLineTitle(snapshot: unknown): string {
  if (typeof snapshot === 'string') return nonEmpty(snapshot, 'Product');
  if (isRecord(snapshot)) {
    const base = nonEmpty(snapshot['en'], 'Product');
    const variant =
      typeof snapshot['variant'] === 'string' && snapshot['variant'].trim().length > 0
        ? snapshot['variant'].trim()
        : null;
    return variant ? `${base} — ${variant}` : base;
  }
  return 'Product';
}

function buildBuyer(rawAddress: unknown): DocumentBuyer {
  const addr = isRecord(rawAddress) ? rawAddress : {};
  const rawCountry =
    typeof addr['country'] === 'string' ? addr['country'].trim().toUpperCase() : '';
  const line2Raw = typeof addr['line2'] === 'string' ? addr['line2'].trim() : '';
  return {
    name: nonEmpty(addr['fullName'] ?? addr['name']),
    line1: nonEmpty(addr['line1']),
    line2: line2Raw.length > 0 ? line2Raw : null,
    city: nonEmpty(addr['city']),
    state: nonEmpty(addr['state']),
    postalCode: nonEmpty(addr['postalCode']),
    country: rawCountry.length === 2 ? rawCountry : 'US',
  };
}

/**
 * Splits `itemsTaxMinor` across the parcel's lines proportionally by each line's stored tax
 * (falling back to net amount, then equal weight). `order_line.tax_minor` includes shipping tax
 * (`amounts.ts` line 117), so we allocate only `itemsTaxMinor` to item lines and put
 * `shippingTaxMinor` on the shipping row so `sum(lines.taxMinor) + shipping.taxMinor === totals.taxMinor`.
 */
function allocateItemTaxes(
  lines: readonly { taxMinor: bigint; netMinor: bigint }[],
  itemsTaxMinor: bigint,
): bigint[] {
  if (lines.length === 0) return [];
  const taxSum = lines.reduce((s, l) => s + (l.taxMinor > 0n ? l.taxMinor : 0n), 0n);
  const netSum = lines.reduce((s, l) => s + (l.netMinor > 0n ? l.netMinor : 0n), 0n);
  const weights =
    taxSum > 0n
      ? lines.map((l) => (l.taxMinor > 0n ? l.taxMinor : 0n))
      : netSum > 0n
        ? lines.map((l) => (l.netMinor > 0n ? l.netMinor : 0n))
        : lines.map(() => 1n);
  const totalWeight = weights.reduce((s, w) => s + w, 0n);

  const out: bigint[] = [];
  let used = 0n;
  for (let i = 0; i < lines.length; i++) {
    if (i === lines.length - 1) {
      out.push(itemsTaxMinor - used);
    } else {
      const share = totalWeight > 0n ? (itemsTaxMinor * (weights[i] ?? 0n)) / totalWeight : 0n;
      out.push(share);
      used += share;
    }
  }
  return out;
}

/**
 * Builds and validates an invoice snapshot (plan/46 INV-T3, INV-T4) for a parcel that has
 * reached its paid moment (succeeded card capture or cash collection).
 */
export async function buildInvoiceSnapshot(
  tx: LedgerTx,
  subOrderId: string,
  number: string,
  now: Date,
  platform: PlatformLegalInfo = DEFAULT_PLATFORM_LEGAL,
): Promise<DocumentSnapshot> {
  const sub = await tx.subOrder.findUniqueOrThrow({
    where: { id: subOrderId },
    include: {
      order: {
        select: {
          orderNumber: true,
          shippingAddress: true,
          paymentMethodType: true,
        },
      },
      lines: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { campaignEntry: { select: { campaign: { select: { name: true } } } } },
      },
    },
  });

  const [capture, cash, auth, seller] = await Promise.all([
    tx.paymentCapture.findUnique({
      where: { subOrderId },
      select: { status: true, succeededAt: true, createdAt: true },
    }),
    tx.cashCollection.findUnique({
      where: { subOrderId },
      select: { createdAt: true },
    }),
    tx.paymentAuthorization.findUnique({
      where: { subOrderId },
      select: { paymentMethodRef: true },
    }),
    tx.seller.findUnique({
      where: { id: sub.sellerId },
      select: {
        legalName: true,
        businessAddress: true,
        shop: { select: { displayName: true } },
      },
    }),
  ]);

  const paidAt =
    capture?.status === 'succeeded'
      ? (capture.succeededAt ?? capture.createdAt)
      : (cash?.createdAt ?? (await codSaleAt(tx, subOrderId)));
  if (!paidAt) {
    throw new DocumentNotDueError(`Parcel ${subOrderId} has not reached its paid moment`);
  }

  let sellerAddress: DocumentSeller['address'] = null;
  let addressSource: DocumentSeller['addressSource'] = 'none';
  const bizParsed = documentPostalAddressSchema.safeParse(seller?.businessAddress);
  if (bizParsed.success) {
    sellerAddress = bizParsed.data;
    addressSource = 'business';
  } else {
    const defaultWh = await tx.warehouse.findFirst({
      where: { sellerId: sub.sellerId, isDefault: true, deletedAt: null },
      select: { address: true },
    });
    const whParsed = documentPostalAddressSchema.safeParse(defaultWh?.address);
    if (whParsed.success) {
      sellerAddress = whParsed.data;
      addressSource = 'warehouse';
    }
  }

  const parcelAmounts: ParcelAmounts = {
    itemsMinor: sub.itemsSubtotalMinor,
    platformDiscountMinor: sub.platformDiscountMinor,
    sellerDiscountMinor: sub.sellerDiscountMinor,
    shippingMinor: sub.shippingMinor,
    platformShippingDiscountMinor: sub.platformShippingDiscountMinor,
    sellerShippingDiscountMinor: sub.sellerShippingDiscountMinor,
    taxMinor: sub.taxMinor,
    shippingTaxMinor: providerShippingTax(sub),
    totalMinor: sub.totalMinor,
  };
  const { itemsTaxMinor, shippingTaxMinor } = splitTax(parcelAmounts);

  const lineBases = sub.lines.map((l) => {
    const discountMinor = l.platformDiscountMinor + l.sellerDiscountMinor;
    const netMinor = l.lineTotalMinor - discountMinor;
    const campaign = localizedTextSchema.safeParse(l.campaignEntry?.campaign.name);
    return {
      title: formatLineTitle(l.titleSnapshot),
      campaignName: campaign.success ? (campaign.data.en ?? null) : null,
      qty: l.qty,
      unitMinor: l.unitPriceMinor,
      discountMinor,
      netMinor,
      taxCode: l.taxCode ?? null,
      taxMinor: l.taxMinor,
    };
  });
  const lineTaxes = allocateItemTaxes(lineBases, itemsTaxMinor);
  const lines: DocumentLine[] = lineBases.map((l, i) => ({
    title: l.title,
    campaignName: l.campaignName,
    qty: l.qty,
    unitMinor: Number(l.unitMinor),
    discountMinor: Number(l.discountMinor),
    netMinor: Number(l.netMinor),
    taxCode: l.taxCode,
    taxMinor: Number(lineTaxes[i] ?? 0n),
  }));

  const itemsMinor = sub.itemsSubtotalMinor - sub.platformDiscountMinor - sub.sellerDiscountMinor;
  const shippingNetMinor =
    sub.shippingMinor - sub.platformShippingDiscountMinor - sub.sellerShippingDiscountMinor;

  let payment: DocumentPayment;
  if (sub.order.paymentMethodType === 'cod' || (cash && capture?.status !== 'succeeded')) {
    payment = { method: 'cod' };
  } else {
    const card = auth?.paymentMethodRef
      ? await tx.savedCard.findUnique({
          where: { providerPmRef: auth.paymentMethodRef },
          select: { brand: true, last4: true },
        })
      : null;
    payment = card
      ? { method: 'card', brand: card.brand, last4: card.last4 }
      : { method: 'card', brand: null, last4: null };
  }

  return documentSnapshotSchema.parse({
    v: 1,
    kind: 'invoice',
    number,
    issuedAt: now.toISOString(),
    eventAt: paidAt.toISOString(),
    currency: 'USD',
    orderNumber: sub.order.orderNumber,
    seller: {
      legalName: nonEmpty(seller?.legalName, nonEmpty(sub.sellerNameSnapshot, 'Seller')),
      shopName: nonEmpty(seller?.shop?.displayName, nonEmpty(sub.sellerNameSnapshot, 'Shop')),
      address: sellerAddress,
      addressSource,
    },
    buyer: buildBuyer(sub.order.shippingAddress),
    ...(sub.kind === 'digital' ? { noShipping: true } : {}),
    platform,
    lines,
    shipping: {
      netMinor: Number(shippingNetMinor),
      taxMinor: Number(shippingTaxMinor),
    },
    totals: {
      itemsMinor: Number(itemsMinor),
      shippingMinor: Number(shippingNetMinor),
      taxMinor: Number(sub.taxMinor),
      totalMinor: Number(sub.totalMinor),
    },
    payment,
    ...(sub.walletPaidMinor > 0n ? { walletMinor: Number(sub.walletPaidMinor) } : {}),
    taxExempt: sub.taxExempt,
    creditNote: null,
  });
}

/**
 * Builds and validates a credit note snapshot (plan/46 INV-T10) from the parcel's invoice and a
 * succeeded refund. Throws `DocumentAmountMismatchError` if the computed total differs from
 * `-refund.amountMinor`.
 */
export async function buildCreditNoteSnapshot(
  tx: LedgerTx,
  refundId: string,
  invoice: { number: string; snapshot: DocumentSnapshot },
  number: string,
  now: Date,
): Promise<DocumentSnapshot> {
  const refund = await tx.paymentRefund.findUniqueOrThrow({
    where: { id: refundId },
    select: {
      id: true,
      subOrderId: true,
      status: true,
      amountMinor: true,
      reason: true,
      succeededAt: true,
      walletPartMinor: true,
      createdAt: true,
      returnId: true,
      parcelId: true,
      digital: true,
      shippingMinor: true,
      shippingTaxMinor: true,
      pickupFeeMinor: true,
    },
  });
  if (refund.status !== 'succeeded') {
    throw new DocumentNotDueError(`Refund ${refundId} has not succeeded`);
  }
  if (refund.returnId !== null || refund.parcelId !== null || refund.digital) {
    return buildPartialCreditNote(tx, refund, invoice, number, now);
  }

  const isRefused = refund.reason === 'buyer_refused';
  const reason: CreditNoteReason = isRefused ? 'refused_at_door' : 'full_refund';

  const lines: DocumentLine[] = invoice.snapshot.lines.map((l) => ({
    title: l.title,
    qty: l.qty,
    unitMinor: -l.unitMinor,
    discountMinor: -l.discountMinor,
    netMinor: -l.netMinor,
    taxCode: l.taxCode,
    taxMinor: -l.taxMinor,
  }));

  const shipping = isRefused
    ? { netMinor: 0, taxMinor: 0 }
    : {
        netMinor: -invoice.snapshot.shipping.netMinor,
        taxMinor: -invoice.snapshot.shipping.taxMinor,
      };

  const itemsMinor = -invoice.snapshot.totals.itemsMinor;
  const shippingMinor = isRefused ? 0 : -invoice.snapshot.totals.shippingMinor;
  const taxMinor = isRefused
    ? lines.reduce((s, l) => s + l.taxMinor, 0)
    : -invoice.snapshot.totals.taxMinor;
  const totalMinor = itemsMinor + shippingMinor + taxMinor;

  const expectedMinor = -refund.amountMinor;
  if (BigInt(totalMinor) !== expectedMinor) {
    throw new DocumentAmountMismatchError(
      refund.id,
      refund.subOrderId,
      expectedMinor,
      BigInt(totalMinor),
    );
  }

  const eventAt = refund.succeededAt ?? refund.createdAt;
  return documentSnapshotSchema.parse({
    v: 1,
    kind: 'credit_note',
    number,
    issuedAt: now.toISOString(),
    eventAt: eventAt.toISOString(),
    currency: invoice.snapshot.currency,
    orderNumber: invoice.snapshot.orderNumber,
    seller: invoice.snapshot.seller,
    buyer: invoice.snapshot.buyer,
    ...(invoice.snapshot.noShipping ? { noShipping: true } : {}),
    platform: invoice.snapshot.platform,
    lines,
    shipping,
    totals: {
      itemsMinor,
      shippingMinor,
      taxMinor,
      totalMinor,
    },
    payment: invoice.snapshot.payment,
    ...(refund.walletPartMinor > 0n ? { walletMinor: Number(refund.walletPartMinor) } : {}),
    taxExempt: invoice.snapshot.taxExempt,
    creditNote: {
      invoiceNumber: invoice.number,
      reason,
    },
  });
}

/** Title of the pickup line on a return credit note (plan/47 RT-T12). */
export const RETURN_PICKUP_LINE_TITLE = 'Return pickup';

/**
 * Credit note of a return refund (plan/47 RT-T12) or a box refund (plan/50 SH3): only the units
 * that went back, the refunded shipping, and the return pickup kept from the refund as a positive line (it lowers the credit).
 */
async function buildPartialCreditNote(
  tx: LedgerTx,
  refund: {
    id: string;
    subOrderId: string;
    amountMinor: bigint;
    returnId: string | null;
    digital: boolean;
    shippingMinor: bigint;
    shippingTaxMinor: bigint;
    pickupFeeMinor: bigint;
    walletPartMinor: bigint;
    succeededAt: Date | null;
    createdAt: Date;
  },
  invoice: { number: string; snapshot: DocumentSnapshot },
  number: string,
  now: Date,
): Promise<DocumentSnapshot> {
  const ret =
    refund.returnId === null
      ? null
      : await tx.returnRequest.findUniqueOrThrow({
          where: { id: refund.returnId },
          select: { reasonKind: true },
        });
  const refunded = await partialRefundLines(tx, refund);
  const orderLines = await tx.orderLine.findMany({
    where: { id: { in: refunded.map((l) => l.orderLineId) } },
    select: { id: true, titleSnapshot: true, unitPriceMinor: true, taxCode: true },
  });
  const orderLineOf = new Map(orderLines.map((l) => [l.id, l]));
  const lines: DocumentLine[] = refunded.map((l) => {
    const orderLine = orderLineOf.get(l.orderLineId);
    return {
      title: formatLineTitle(orderLine?.titleSnapshot),
      qty: l.qty,
      unitMinor: Number(-(orderLine?.unitPriceMinor ?? 0n)),
      discountMinor: Number(l.itemsMinor - l.grossMinor),
      netMinor: Number(-l.itemsMinor),
      taxCode: orderLine?.taxCode ?? null,
      taxMinor: Number(-l.taxMinor),
    };
  });
  // Changed-mind: the pickup was kept from the refund. Seller-fault: the seller pays it.
  const buyerPickup = ret?.reasonKind === 'changed_mind' ? refund.pickupFeeMinor : 0n;
  if (buyerPickup > 0n) {
    lines.push({
      title: RETURN_PICKUP_LINE_TITLE,
      qty: 1,
      unitMinor: Number(buyerPickup),
      discountMinor: 0,
      netMinor: Number(buyerPickup),
      taxCode: null,
      taxMinor: 0,
    });
  }
  const shipping = {
    netMinor: Number(-refund.shippingMinor),
    taxMinor: Number(-refund.shippingTaxMinor),
  };
  const itemsMinor = lines.reduce((s, l) => s + l.netMinor, 0);
  const taxMinor = lines.reduce((s, l) => s + l.taxMinor, 0) + shipping.taxMinor;
  const totalMinor = itemsMinor + shipping.netMinor + taxMinor;
  const expectedMinor = -refund.amountMinor;
  if (BigInt(totalMinor) !== expectedMinor) {
    throw new DocumentAmountMismatchError(
      refund.id,
      refund.subOrderId,
      expectedMinor,
      BigInt(totalMinor),
    );
  }
  const eventAt = refund.succeededAt ?? refund.createdAt;
  return documentSnapshotSchema.parse({
    v: 1,
    kind: 'credit_note',
    number,
    issuedAt: now.toISOString(),
    eventAt: eventAt.toISOString(),
    currency: invoice.snapshot.currency,
    orderNumber: invoice.snapshot.orderNumber,
    seller: invoice.snapshot.seller,
    buyer: invoice.snapshot.buyer,
    ...(invoice.snapshot.noShipping ? { noShipping: true } : {}),
    platform: invoice.snapshot.platform,
    lines,
    shipping,
    totals: { itemsMinor, shippingMinor: shipping.netMinor, taxMinor, totalMinor },
    payment: invoice.snapshot.payment,
    ...(refund.walletPartMinor > 0n ? { walletMinor: Number(refund.walletPartMinor) } : {}),
    taxExempt: invoice.snapshot.taxExempt,
    creditNote: {
      invoiceNumber: invoice.number,
      reason: ret ? 'return' : refund.digital ? 'digital_refund' : 'box_not_delivered',
    },
  });
}
