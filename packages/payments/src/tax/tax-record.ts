import { Prisma, type PrismaClient } from '@shopnetic/db';
import Stripe from 'stripe';
import { partialRefundLines } from '../operations/partial-refund.js';
import type { StripeClient } from '../provider/stripe-client.js';
import { upsertReconciliationIssue } from '../reconciliation/issue-writer.js';
import { codSaleAt } from '../operations/paid-moment.js';
import { PAID_PARTS_CTE } from '../reports/paid-parts.js';

/** The Stripe Tax transaction calls the recorder needs (plan/33 TX-T13, TX-T14). */
export type TaxTransactionsClient = NonNullable<StripeClient['tax']>['transactions'];

export interface TaxRecordLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface TaxRecordContext {
  prisma: PrismaClient;
  transactions: TaxTransactionsClient;
  logger: TaxRecordLogger;
  now?: () => Date;
}

/** Note prefix of an issue raised because Stripe refused for good; such parcels are not retried. */
export const TAX_RECORD_REFUSED = 'TAX_RECORD_REFUSED';
/** Note prefix of an issue raised because recording is still missing 1 h after it was due. */
export const TAX_NOT_RECORDED = 'TAX_NOT_RECORDED';
/** Recording due for longer than this raises `tax_not_recorded` (TX-T15). */
export const TAX_RECORD_GRACE_MS = 60 * 60 * 1000;

export type TaxRecordResult =
  /** No calculation (fake provider, older order) or not paid yet. */
  | { status: 'not_due' }
  /** Everything due is in Stripe already. */
  | { status: 'up_to_date' }
  | { status: 'recorded'; sale: boolean; reversals: number }
  /** Stripe refused for good; an issue was raised for admin. */
  | { status: 'refused'; kind: 'tax_not_recorded' | 'tax_calculation_expired' };

interface ReversalSource {
  /** Refund or chargeback id; the reversal's reference. */
  id: string;
  /**
   * `items`: every line, shipping stays (refused at the door). `all`: what is left. `lines`: the
   * returned units of some lines, plus shipping when it was refunded (plan/47 RT-T10); also a box
   * refund (plan/50 SH3).
   */
  scope: 'items' | 'all' | 'lines';
  at: Date;
}

/** Stripe's answer when a calculation was recorded before or has ended. Anything else is retried. */
function refusal(err: unknown): 'tax_not_recorded' | 'tax_calculation_expired' | null {
  if (!(err instanceof Stripe.errors.StripeInvalidRequestError)) return null;
  const message = err.message.toLowerCase();
  if (message.includes('already created')) return 'tax_not_recorded';
  if (message.includes('expired')) return 'tax_calculation_expired';
  return null;
}

function utcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Raises a tax issue for admin. `payment.reconciliation_issue` is unique on (kind, provider_ref,
 * our_ref) and a resolved issue is never reopened, so a repeat returns `false`. A refusal by Stripe
 * carries the calculation id as `providerRef`; the 1 h "still missing" issue carries none. That
 * `providerRef` (not the note, which admin overwrites when resolving) marks a parcel as left to admin.
 */
export async function raiseTaxIssue(
  prisma: PrismaClient,
  input: {
    kind: 'tax_not_recorded' | 'tax_calculation_expired';
    subOrderId: string;
    providerRef: string | null;
    expectedMinor: bigint;
    note: string;
    now: Date;
  },
): Promise<boolean> {
  return upsertReconciliationIssue(
    prisma,
    {
      kind: input.kind,
      ourRef: input.subOrderId,
      providerRef: input.providerRef,
      expectedMinor: input.expectedMinor,
      actualMinor: null,
      currency: 'USD',
      note: input.note,
    },
    utcDay(input.now),
  );
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/**
 * The `reference` a paid order line can have in Stripe: the checkout line it was made from (the
 * calculation runs before the order exists). A cart holds an offer once, so session and offer name
 * one line. A line of a replacement parcel stands for the paid one.
 */
async function stripeLineRefs(
  prisma: PrismaClient,
  orderLineIds: readonly string[],
): Promise<Map<string, string[]>> {
  const rows = await prisma.$queryRaw<
    { id: string; paid_id: string; checkout_id: string | null }[]
  >(
    Prisma.sql`
      SELECT l."id", p."id" AS paid_id, cl."id" AS checkout_id
      FROM "orders"."order_line" l
      JOIN "orders"."order_line" p ON p."id" = COALESCE(l."replacement_of_line_id", l."id")
      JOIN "orders"."sub_order" s ON s."id" = p."sub_order_id"
      JOIN "orders"."order" o ON o."id" = s."order_id"
      LEFT JOIN "orders"."checkout_line" cl
        ON cl."session_id" = o."checkout_session_id" AND cl."offer_id" = p."offer_id"
      WHERE l."id" = ANY(${[...orderLineIds]}::uuid[])`,
  );
  return new Map(rows.map((r) => [r.id, [r.checkout_id, r.paid_id].filter((v) => v !== null)]));
}

/**
 * Brings one parcel's tax in Stripe up to date (plan/33 TX-T13 – TX-T15): the sale once the money
 * is in (card captured or cash collected), then a reversal per refund or lost chargeback. Every
 * Stripe call has a stable idempotency key, so a retry returns the same transaction. Runs outside
 * any money transaction. Throws on errors worth retrying.
 */
export async function recordParcelTax(
  ctx: TaxRecordContext,
  subOrderId: string,
): Promise<TaxRecordResult> {
  const { prisma, transactions, logger } = ctx;
  const now = ctx.now?.() ?? new Date();
  const parcel = await prisma.subOrder.findUnique({
    where: { id: subOrderId },
    select: { id: true, taxCalculationRef: true, taxMinor: true, totalMinor: true },
  });
  if (!parcel?.taxCalculationRef) return { status: 'not_due' };
  const calculationRef = parcel.taxCalculationRef;

  const [capture, cash, refunds, chargebacks, recorded] = await Promise.all([
    prisma.paymentCapture.findUnique({
      where: { subOrderId },
      select: { status: true },
    }),
    prisma.cashCollection.findUnique({ where: { subOrderId }, select: { id: true } }),
    prisma.paymentRefund.findMany({
      where: { subOrderId, status: 'succeeded' },
      select: {
        id: true,
        reason: true,
        returnId: true,
        parcelId: true,
        shippingMinor: true,
        shippingTaxMinor: true,
        succeededAt: true,
        createdAt: true,
      },
    }),
    prisma.chargeback.findMany({
      where: { subOrderId, outcome: 'lost' },
      select: { id: true, amountMinor: true, closedAt: true, createdAt: true },
    }),
    prisma.taxTransaction.findMany({
      where: { subOrderId },
      select: { kind: true, stripeRef: true, reference: true, amountTaxMinor: true },
    }),
  ]);
  if (capture?.status !== 'succeeded' && !cash && !(await codSaleAt(prisma, subOrderId))) {
    return { status: 'not_due' };
  }

  let sale = recorded.find((r) => r.kind === 'sale') ?? null;
  let saleRecorded = false;
  if (!sale) {
    let created: Stripe.Tax.Transaction;
    try {
      created = await transactions.createFromCalculation(
        { calculation: calculationRef, reference: subOrderId },
        { idempotencyKey: `tax-sale:${subOrderId}` },
      );
    } catch (err) {
      const kind = refusal(err);
      if (!kind) throw err;
      const message = err instanceof Error ? err.message : String(err);
      await raiseTaxIssue(prisma, {
        kind,
        subOrderId,
        providerRef: calculationRef,
        expectedMinor: parcel.taxMinor,
        note: `${TAX_RECORD_REFUSED}: ${message}`,
        now,
      });
      logger.warn({ subOrderId, kind }, 'stripe refused the tax transaction; issue raised');
      return { status: 'refused', kind };
    }
    const lines = await transactions.listLineItems(created.id);
    const amountTaxMinor = BigInt(
      lines.reduce((sum, l) => sum + l.amount_tax, 0) + (created.shipping_cost?.amount_tax ?? 0),
    );
    try {
      sale = await prisma.taxTransaction.create({
        data: {
          subOrderId,
          kind: 'sale',
          stripeRef: created.id,
          reference: subOrderId,
          amountTaxMinor,
        },
        select: { kind: true, stripeRef: true, reference: true, amountTaxMinor: true },
      });
    } catch (err) {
      // A parallel run wrote the same transaction (same idempotency key).
      if (!isUniqueViolation(err)) throw err;
      sale = await prisma.taxTransaction.findUniqueOrThrow({
        where: { reference: subOrderId },
        select: { kind: true, stripeRef: true, reference: true, amountTaxMinor: true },
      });
    }
    saleRecorded = true;
    logger.info({ subOrderId, stripeRef: sale.stripeRef }, 'tax transaction recorded');
  }

  const sources: ReversalSource[] = [
    ...refunds.map(
      (r): ReversalSource => ({
        id: r.id,
        scope: r.returnId || r.parcelId ? 'lines' : r.reason === 'buyer_refused' ? 'items' : 'all',
        at: r.succeededAt ?? r.createdAt,
      }),
    ),
    ...chargebacks.map(
      (c): ReversalSource => ({ id: c.id, scope: 'all', at: c.closedAt ?? c.createdAt }),
    ),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const reversals = recorded.filter((r) => r.kind === 'reversal');
  let reversed = reversals.length;
  let itemsReversed = reversals.length > 0;
  // An `all` reversal (full refund, lost chargeback) took everything left; after an `items` one
  // (refused at the door) only the shipping is left.
  const allScope = new Set(sources.filter((s) => s.scope === 'all').map((s) => s.id));
  let allReversed = reversals.some((r) => allScope.has(r.reference));
  let written = 0;

  for (const source of sources) {
    if (recorded.some((r) => r.reference === source.id)) continue;
    if (allReversed || (source.scope === 'items' && itemsReversed)) continue;

    let params: Stripe.Tax.TransactionCreateReversalParams;
    let amountTaxMinor: bigint;
    const lostPart = chargebacks.find((c) => c.id === source.id)?.amountMinor;
    if (source.scope === 'lines') {
      const refund = refunds.find((r) => r.id === source.id);
      const refunded = refund ? await partialRefundLines(prisma, refund) : [];
      const lines = await transactions.listLineItems(sale.stripeRef);
      const lineItems: Stripe.Tax.TransactionCreateReversalParams.LineItem[] = [];
      const refsOf = await stripeLineRefs(
        prisma,
        refunded.map((r) => r.orderLineId),
      );
      for (const r of refunded) {
        const refs = refsOf.get(r.orderLineId) ?? [];
        const original = lines.find((l) => l.reference !== null && refs.includes(l.reference));
        if (!original) {
          await raiseTaxIssue(prisma, {
            kind: 'tax_not_recorded',
            subOrderId,
            providerRef: sale.stripeRef,
            expectedMinor: r.taxMinor,
            note: `refund ${source.id}: order line ${r.orderLineId} is not in the Stripe transaction`,
            now,
          });
          logger.warn({ subOrderId, refundId: source.id }, 'refunded line unknown to stripe tax');
          return { status: 'refused', kind: 'tax_not_recorded' };
        }
        lineItems.push({
          original_line_item: original.id,
          reference: original.reference,
          // Stripe got the line after discounts.
          amount: -Number(r.itemsMinor),
          amount_tax: -Number(r.taxMinor),
        });
      }
      let shippingCost: Stripe.Tax.TransactionCreateReversalParams.ShippingCost | undefined;
      if (refund && (refund.shippingMinor > 0n || refund.shippingTaxMinor > 0n)) {
        const original = await transactions.retrieve(sale.stripeRef);
        if (original.shipping_cost && original.shipping_cost.amount > 0) {
          shippingCost = {
            amount: -original.shipping_cost.amount,
            amount_tax: -original.shipping_cost.amount_tax,
          };
        }
      }
      if (lineItems.length === 0 && !shippingCost) continue;
      params = {
        mode: 'partial',
        original_transaction: sale.stripeRef,
        reference: source.id,
        ...(lineItems.length > 0 ? { line_items: lineItems } : {}),
        ...(shippingCost ? { shipping_cost: shippingCost } : {}),
      };
      amountTaxMinor = -BigInt(
        lineItems.reduce((s, l) => s - l.amount_tax, 0) - (shippingCost?.amount_tax ?? 0),
      );
    } else if (reversed === 0 && lostPart !== undefined && lostPart < parcel.totalMinor) {
      // The bank took back the card part only (or less): Stripe spreads it over the lines.
      params = {
        mode: 'partial',
        original_transaction: sale.stripeRef,
        reference: source.id,
        flat_amount: -Number(lostPart),
      };
      amountTaxMinor = -((parcel.taxMinor * lostPart) / parcel.totalMinor);
    } else if (reversed === 0 && source.scope === 'all') {
      params = { mode: 'full', original_transaction: sale.stripeRef, reference: source.id };
      amountTaxMinor = -sale.amountTaxMinor;
    } else if (source.scope === 'items') {
      const lines = await transactions.listLineItems(sale.stripeRef);
      params = {
        mode: 'partial',
        original_transaction: sale.stripeRef,
        reference: source.id,
        line_items: lines.map((l) => ({
          original_line_item: l.id,
          reference: l.reference,
          amount: -l.amount,
          amount_tax: -l.amount_tax,
        })),
      };
      amountTaxMinor = -BigInt(lines.reduce((s, l) => s + l.amount_tax, 0));
    } else {
      // Items went back before; now the shipping too.
      const original = await transactions.retrieve(sale.stripeRef);
      const shipping = original.shipping_cost;
      if (!shipping || shipping.amount === 0) {
        allReversed = true;
        continue;
      }
      params = {
        mode: 'partial',
        original_transaction: sale.stripeRef,
        reference: source.id,
        shipping_cost: { amount: -shipping.amount, amount_tax: -shipping.amount_tax },
      };
      amountTaxMinor = -BigInt(shipping.amount_tax);
    }

    const created = await transactions.createReversal(params, {
      idempotencyKey: `tax-reversal:${source.id}`,
    });
    try {
      await prisma.taxTransaction.create({
        data: {
          subOrderId,
          kind: 'reversal',
          stripeRef: created.id,
          reference: source.id,
          amountTaxMinor,
        },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
    written += 1;
    reversed += 1;
    if (source.scope === 'items') itemsReversed = true;
    else if (source.scope === 'all') allReversed = true;
    logger.info({ subOrderId, reference: source.id, stripeRef: created.id }, 'tax reversed');
  }

  if (!saleRecorded && written === 0) return { status: 'up_to_date' };
  return { status: 'recorded', sale: saleRecorded, reversals: written };
}

export interface TaxRecordCandidate {
  subOrderId: string;
  /** When the oldest missing record became due. */
  dueSince: Date;
}

/**
 * Parcels whose sale or a reversal is due and not in `payment.tax_transaction` yet (TX-T15).
 * Parcels Stripe refused for good (a `tax_not_recorded` issue with the calculation id, or an
 * expired calculation), open or resolved, are left to admin. A refund or chargeback already covered by an earlier full reversal is not
 * listed (nothing is left to give back).
 */
export async function findTaxRecordCandidates(
  prisma: PrismaClient,
  limit = 100,
): Promise<TaxRecordCandidate[]> {
  const rows = await prisma.$queryRaw<{ sub_order_id: string; due_since: Date }[]>(Prisma.sql`
    WITH ${PAID_PARTS_CTE},
    paid AS (
      SELECT so."id", pp."paid_at"
      FROM "orders"."sub_order" so
      JOIN paid_parts pp ON pp."sub_order_id" = so."id"
      WHERE so."tax_calculation_ref" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "payment"."reconciliation_issue" i
          WHERE i."our_ref" = so."id"::text
            AND (i."kind" = 'tax_calculation_expired'
              OR (i."kind" = 'tax_not_recorded' AND i."provider_ref" IS NOT NULL))
        )
    ),
    -- A reversal that took everything left: a full refund or a lost chargeback.
    full_reversal AS (
      SELECT DISTINCT t."sub_order_id" AS "id" FROM "payment"."tax_transaction" t
      WHERE t."kind" = 'reversal' AND (
        EXISTS (SELECT 1 FROM "payment"."refund" r2
          WHERE r2."id"::text = t."reference" AND r2."reason" IS DISTINCT FROM 'buyer_refused'
            AND r2."return_id" IS NULL AND r2."parcel_id" IS NULL AND NOT r2."digital")
        OR EXISTS (SELECT 1 FROM "payment"."chargeback" c2 WHERE c2."id"::text = t."reference"))
    ),
    due AS (
      SELECT p."id", p.paid_at AS due_at FROM paid p
      WHERE NOT EXISTS (
        SELECT 1 FROM "payment"."tax_transaction" t WHERE t."sub_order_id" = p."id" AND t."kind" = 'sale'
      )
      UNION ALL
      SELECT p."id", COALESCE(r."succeeded_at", r."created_at") FROM paid p
      JOIN "payment"."refund" r ON r."sub_order_id" = p."id" AND r."status" = 'succeeded'
      WHERE NOT EXISTS (SELECT 1 FROM "payment"."tax_transaction" t WHERE t."reference" = r."id"::text)
        AND NOT EXISTS (SELECT 1 FROM full_reversal f WHERE f."id" = p."id")
        AND (r."reason" <> 'buyer_refused' OR r."return_id" IS NOT NULL OR NOT EXISTS (
          SELECT 1 FROM "payment"."tax_transaction" t
          WHERE t."sub_order_id" = p."id" AND t."kind" = 'reversal'))
      UNION ALL
      SELECT p."id", COALESCE(cb."closed_at", cb."created_at") FROM paid p
      JOIN "payment"."chargeback" cb ON cb."sub_order_id" = p."id" AND cb."outcome" = 'lost'
      WHERE NOT EXISTS (SELECT 1 FROM "payment"."tax_transaction" t WHERE t."reference" = cb."id"::text)
        AND NOT EXISTS (SELECT 1 FROM full_reversal f WHERE f."id" = p."id")
    )
    SELECT "id" AS sub_order_id, MIN(due_at) AS due_since FROM due
    GROUP BY "id" ORDER BY MIN(due_at) LIMIT ${limit}
  `);
  return rows.map((r) => ({ subOrderId: r.sub_order_id, dueSince: r.due_since }));
}
