import type { Prisma, PrismaClient } from '@shopnetic/db';
import { DomainEvent, type NotificationDispatchJob, type StripeEventJob } from '@shopnetic/events';
import { emitAdminBell, type AdminBellPublisher } from './admin-bell.js';
import {
  applyCaptureFeeBackfill,
  applyTransferReversals,
  markBankChanged,
  chargebackLostEscrowJournal,
  chargebackLostReleasedJournal,
  chargebackOpenedJournal,
  chargebackWonJournal,
  extractStripeAccountColumns,
  postJournal,
  refreshOwedSince,
  StripePaymentProvider,
  providerShippingTax,
  type ParcelAmounts,
  type PaymentProviderRegistry,
  syncDigitalAccessForChargeback,
} from '@shopnetic/payments';
import { applyEarlyWarning } from '../fraud/early-warning.js';
import { upsertReconciliationIssue } from './stripe-reconcile.js';

export interface StripeEventsLogger {
  info(obj: Record<string, unknown> | string, msg?: string): void;
  warn(obj: Record<string, unknown> | string, msg?: string): void;
  error(obj: Record<string, unknown> | string, msg?: string): void;
}

export type StripeEventsPublisher = AdminBellPublisher;

export interface ProcessStripeEventDeps {
  prisma: PrismaClient;
  paymentProviders?: PaymentProviderRegistry;
  pubRedis?: StripeEventsPublisher;
  logger?: StripeEventsLogger;
  now?: Date;
  /** Seller notifications (plan/45 PO-T22: Stripe could not pay the seller's bank). */
  dispatch?: (job: NotificationDispatchJob) => Promise<unknown>;
  sellerWebUrl?: string;
}

interface TransferLike {
  id: string;
  amount: number;
  amount_reversed: number;
  reversals?: { data?: Array<{ id: string; amount: number }> };
}

function asTransfer(v: Record<string, unknown> | null): TransferLike | null {
  if (!v) return null;
  const id = asString(v['id']);
  const amount = v['amount'];
  const reversed = v['amount_reversed'];
  if (!id || typeof amount !== 'number' || typeof reversed !== 'number') return null;
  const list = asRecord(v['reversals']);
  const data = Array.isArray(list?.['data']) ? (list['data'] as unknown[]) : [];
  return {
    id,
    amount,
    amount_reversed: reversed,
    reversals: {
      data: data
        .map((r) => asRecord(r))
        .filter((r): r is Record<string, unknown> => r !== null)
        .map((r) => ({ id: asString(r['id']) ?? '', amount: Number(r['amount'] ?? 0) }))
        .filter((r) => r.id.length > 0),
    },
  };
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

export interface DisputeLike {
  id: string;
  charge: string | { id: string } | null;
  amount: number;
  reason: string;
  status: string;
  created: number;
  evidence_details?: { due_by?: number | null } | null;
  balance_transactions?: ReadonlyArray<{ amount: number; fee: number }> | null;
}

function parseFallbackDispute(obj: Record<string, unknown>, fallbackId: string): DisputeLike {
  const chargeRaw = obj['charge'];
  let charge: string | { id: string } | null = null;
  if (typeof chargeRaw === 'string') {
    charge = chargeRaw;
  } else {
    const rec = asRecord(chargeRaw);
    const recId = rec ? asString(rec['id']) : null;
    if (recId) charge = { id: recId };
  }

  const evidenceRaw = asRecord(obj['evidence_details']);
  const dueByRaw = evidenceRaw ? evidenceRaw['due_by'] : null;

  const btsRaw = obj['balance_transactions'];
  const balanceTransactions: Array<{ amount: number; fee: number }> = [];
  if (Array.isArray(btsRaw)) {
    for (const item of btsRaw) {
      const bt = asRecord(item);
      if (bt && typeof bt['amount'] === 'number' && typeof bt['fee'] === 'number') {
        balanceTransactions.push({ amount: bt['amount'], fee: bt['fee'] });
      }
    }
  }

  return {
    id: asString(obj['id']) ?? fallbackId,
    charge,
    amount: typeof obj['amount'] === 'number' ? obj['amount'] : 0,
    reason: asString(obj['reason']) ?? 'general',
    status: asString(obj['status']) ?? 'needs_response',
    created: typeof obj['created'] === 'number' ? obj['created'] : 0,
    evidence_details: { due_by: typeof dueByRaw === 'number' ? dueByRaw : null },
    balance_transactions: balanceTransactions,
  };
}

/** An id, or the object with that id when Stripe sent it expanded. */
function refOf(v: unknown): string | null {
  return asString(v) ?? asString(asRecord(v)?.['id']);
}

function extractChargeIdFromDispute(dispute: DisputeLike): string | null {
  if (typeof dispute.charge === 'string') return dispute.charge;
  if (dispute.charge && typeof dispute.charge === 'object' && 'id' in dispute.charge) {
    return typeof dispute.charge.id === 'string' ? dispute.charge.id : null;
  }
  return null;
}

function extractDisputeAmounts(dispute: DisputeLike): {
  amountMinor: bigint;
  withdrawalFeeMinor: bigint;
  returnedAmountMinor: bigint;
  returnedFeeMinor: bigint;
} {
  const amountMinor = BigInt(dispute.amount);
  const bts = Array.isArray(dispute.balance_transactions) ? dispute.balance_transactions : [];
  let withdrawalFeeMinor = 0n;
  let returnedAmountMinor = 0n;
  let returnedFeeMinor = 0n;

  for (const bt of bts) {
    if (!bt || typeof bt !== 'object') continue;
    if (bt.amount < 0 && bt.fee > 0) {
      withdrawalFeeMinor += BigInt(bt.fee);
    }
    if (bt.amount > 0) {
      returnedAmountMinor += BigInt(bt.amount);
      if (bt.fee < 0) {
        returnedFeeMinor += BigInt(-bt.fee);
      }
    }
  }

  return { amountMinor, withdrawalFeeMinor, returnedAmountMinor, returnedFeeMinor };
}

export function processStripeEventJob(deps: ProcessStripeEventDeps) {
  return async (job: { data: StripeEventJob }): Promise<void> => {
    await processStripeEvent({
      ...deps,
      providerEventId: job.data.providerEventId,
      eventRef: job.data.eventRef,
    });
  };
}

export async function processStripeEvent(
  params: ProcessStripeEventDeps & { providerEventId?: string; eventRef?: string },
): Promise<void> {
  const { prisma, paymentProviders, pubRedis, logger, now = new Date() } = params;
  const row = params.providerEventId
    ? await prisma.providerEvent.findUnique({ where: { id: params.providerEventId } })
    : params.eventRef
      ? await prisma.providerEvent.findUnique({ where: { eventRef: params.eventRef } })
      : null;

  if (!row || row.processedAt !== null) return;

  const stripeProvider =
    paymentProviders?.stripe instanceof StripePaymentProvider ? paymentProviders.stripe : null;

  try {
    const payload = asRecord(row.payload);
    const dataObj = payload ? asRecord(payload['data']) : null;
    const obj = dataObj ? asRecord(dataObj['object']) : null;
    let reconNote: string | null = null;

    if (row.type === 'charge.updated' || row.type === 'charge.captured') {
      const chargeId = obj ? asString(obj['id']) : null;
      if (chargeId && stripeProvider) {
        const { feeMinor } = await stripeProvider.retrieveChargeWithFee(chargeId);
        if (feeMinor !== null && feeMinor > 0n) {
          const capture = await prisma.paymentCapture.findFirst({
            where: { chargeRef: chargeId },
            select: { id: true, feeMinor: true },
          });
          if (capture) {
            await prisma.$transaction(async (tx) => {
              await applyCaptureFeeBackfill(tx, capture.id, feeMinor);
            });
          }
        }
      }
    } else if (row.type === 'refund.failed') {
      const refundId = obj ? asString(obj['id']) : null;
      if (refundId && stripeProvider) {
        await stripeProvider.retrieveRefund(refundId).catch(() => null);
      }
      reconNote = `RECON_REFUND_FAILED:${refundId ?? row.eventRef}`;
      logger?.warn(
        { code: 'RECON_REFUND_FAILED', eventRef: row.eventRef, refundRef: refundId },
        'stripe refund failed; reconciliation issue',
      );
      const refundRow = refundId
        ? await prisma.paymentRefund.findFirst({
            where: { providerRef: refundId },
            select: { id: true, amountMinor: true, currency: true },
          })
        : null;
      await upsertReconciliationIssue(
        prisma,
        {
          kind: 'refund_failed',
          providerRef: refundId ?? row.eventRef,
          ourRef: refundRow?.id ?? null,
          expectedMinor: refundRow?.amountMinor ?? null,
          actualMinor: null,
          currency: (refundRow?.currency ?? 'USD').toUpperCase(),
        },
        new Date(now.toISOString().slice(0, 10) + 'T00:00:00.000Z'),
      );
      const alreadyAlerted = await prisma.providerEvent.findFirst({
        where: { id: { not: row.id }, error: reconNote },
        select: { id: true },
      });
      if (!alreadyAlerted) {
        await emitAdminBell(pubRedis, {
          kind: DomainEvent.PAYMENT_RECONCILIATION_ALERT,
          title: `Refund failed (${refundId ?? row.eventRef})`,
          targetType: 'order',
        });
      }
    } else if (row.type === 'payment_intent.canceled') {
      const piId = obj ? asString(obj['id']) : null;
      if (piId) {
        await prisma.paymentAuthorization.updateMany({
          where: { providerRef: piId, status: 'authorized' },
          data: { status: 'expired' },
        });
      }
    } else if (row.type.startsWith('charge.dispute.')) {
      const disputeId = obj ? asString(obj['id']) : null;
      if (disputeId) {
        const dispute: DisputeLike = stripeProvider
          ? await stripeProvider.retrieveDispute(disputeId)
          : parseFallbackDispute(obj ?? {}, disputeId);
        const chargeId = extractChargeIdFromDispute(dispute);
        const capture = chargeId
          ? await prisma.paymentCapture.findFirst({
              where: { chargeRef: chargeId },
              select: { id: true, subOrderId: true, amountMinor: true },
            })
          : null;

        if (!capture) {
          reconNote = `RECON_DISPUTE_UNMATCHED:${disputeId}`;
          logger?.warn(
            {
              code: 'RECON_DISPUTE_UNMATCHED',
              eventRef: row.eventRef,
              disputeRef: disputeId,
              chargeRef: chargeId,
            },
            'stripe dispute could not be matched to a capture; reconciliation issue',
          );
          await upsertReconciliationIssue(
            prisma,
            {
              kind: 'missing_here',
              providerRef: disputeId,
              ourRef: null,
              expectedMinor: null,
              actualMinor: BigInt(dispute.amount ?? 0),
              currency: 'USD',
            },
            new Date(now.toISOString().slice(0, 10) + 'T00:00:00.000Z'),
          );
          const alreadyAlerted = await prisma.providerEvent.findFirst({
            where: { id: { not: row.id }, error: reconNote },
            select: { id: true },
          });
          if (!alreadyAlerted) {
            await emitAdminBell(pubRedis, {
              kind: DomainEvent.PAYMENT_RECONCILIATION_ALERT,
              title: `Unmatched chargeback (${disputeId})`,
              targetType: 'order',
            });
          }
        } else {
          const subOrder = await prisma.subOrder.findUnique({
            where: { id: capture.subOrderId },
            select: {
              id: true,
              orderId: true,
              sellerId: true,
              itemsSubtotalMinor: true,
              platformDiscountMinor: true,
              sellerDiscountMinor: true,
              shippingMinor: true,
              platformShippingDiscountMinor: true,
              sellerShippingDiscountMinor: true,
              taxMinor: true,
              shippingTaxMinor: true,
              taxCalculationRef: true,
              totalMinor: true,
              commissionMinor: true,
              pointsDiscountMinor: true,
              order: { select: { orderNumber: true } },
            },
          });

          if (!subOrder) {
            reconNote = `RECON_DISPUTE_UNMATCHED:${disputeId}`;
            logger?.warn(
              { code: 'RECON_DISPUTE_UNMATCHED', eventRef: row.eventRef, disputeRef: disputeId },
              'stripe dispute sub-order not found; reconciliation issue',
            );
          } else {
            const { amountMinor, withdrawalFeeMinor, returnedAmountMinor, returnedFeeMinor } =
              extractDisputeAmounts(dispute);
            const outcome: 'won' | 'lost' | null =
              dispute.status === 'won' ? 'won' : dispute.status === 'lost' ? 'lost' : null;
            // An inquiry is a question of the bank: no money moves. It is answered and closed, or it
            // becomes a real dispute under the same id (RV-18).
            const isInquiry = dispute.status.startsWith('warning_');
            const isClosed = outcome !== null || dispute.status === 'warning_closed';
            const accessOutcome = dispute.status === 'warning_closed' ? 'won' : outcome;
            const evidenceDueBy = dispute.evidence_details?.due_by
              ? new Date(dispute.evidence_details.due_by * 1000)
              : null;
            const openedAt = new Date((dispute.created || Math.floor(now.getTime() / 1000)) * 1000);

            const existingCb = await prisma.chargeback.findUnique({
              where: { disputeRef: dispute.id },
              select: { id: true, feeMinor: true, closedAt: true, status: true },
            });
            const escalated = !isInquiry && (existingCb?.status.startsWith('warning_') ?? false);
            const closedAtChange =
              isClosed && !existingCb?.closedAt
                ? { closedAt: now }
                : escalated && !isClosed
                  ? { closedAt: null }
                  : {};
            const effectiveFeeMinor =
              withdrawalFeeMinor > 0n ? withdrawalFeeMinor : (existingCb?.feeMinor ?? 0n);

            if (amountMinor !== capture.amountMinor) {
              // Partial dispute amount: record row for visibility, do not auto-post ledger.
              await prisma.chargeback.upsert({
                where: { disputeRef: dispute.id },
                create: {
                  disputeRef: dispute.id,
                  subOrderId: subOrder.id,
                  captureId: capture.id,
                  amountMinor,
                  feeMinor: effectiveFeeMinor,
                  reason: dispute.reason,
                  status: dispute.status,
                  evidenceDueBy,
                  openedAt,
                  closedAt: isClosed ? now : null,
                  outcome,
                },
                update: {
                  feeMinor: effectiveFeeMinor,
                  reason: dispute.reason,
                  status: dispute.status,
                  evidenceDueBy,
                  ...closedAtChange,
                  outcome,
                },
              });
              // plan/51 DG-T18: the buyer cannot use what is being charged back.
              await syncDigitalAccessForChargeback(prisma, subOrder.id, dispute.id, accessOutcome);
              reconNote = `RECON_DISPUTE_PARTIAL:${dispute.id}`;
              logger?.warn(
                {
                  code: 'RECON_DISPUTE_PARTIAL',
                  eventRef: row.eventRef,
                  disputeRef: dispute.id,
                  disputeAmount: Number(amountMinor),
                  captureAmount: Number(capture.amountMinor),
                },
                'partial stripe dispute amount; reconciliation issue',
              );
              await upsertReconciliationIssue(
                prisma,
                {
                  kind: 'partial_dispute',
                  providerRef: dispute.id,
                  ourRef: capture.id,
                  expectedMinor: capture.amountMinor,
                  actualMinor: amountMinor,
                  currency: 'USD',
                },
                new Date(now.toISOString().slice(0, 10) + 'T00:00:00.000Z'),
              );
              const alreadyAlerted = await prisma.providerEvent.findFirst({
                where: { id: { not: row.id }, error: reconNote },
                select: { id: true },
              });
              if (!alreadyAlerted) {
                await emitAdminBell(pubRedis, {
                  kind: DomainEvent.PAYMENT_RECONCILIATION_ALERT,
                  title: `Partial chargeback (${subOrder.order.orderNumber})`,
                  targetType: 'order',
                  orderId: subOrder.orderId,
                  subOrderId: subOrder.id,
                });
              }
            } else {
              await prisma.$transaction(async (tx) => {
                const cb = await tx.chargeback.upsert({
                  where: { disputeRef: dispute.id },
                  create: {
                    disputeRef: dispute.id,
                    subOrderId: subOrder.id,
                    captureId: capture.id,
                    amountMinor,
                    feeMinor: effectiveFeeMinor,
                    reason: dispute.reason,
                    status: dispute.status,
                    evidenceDueBy,
                    openedAt,
                    closedAt: isClosed ? now : null,
                    outcome,
                  },
                  update: {
                    feeMinor: effectiveFeeMinor,
                    reason: dispute.reason,
                    status: dispute.status,
                    evidenceDueBy,
                    ...closedAtChange,
                    outcome,
                  },
                  select: { id: true },
                });
                // plan/51 DG-T18: blocked while open, open again when won.
                await syncDigitalAccessForChargeback(tx, subOrder.id, dispute.id, accessOutcome);

                // Always ensure opened journal exists (idempotent; handles out-of-order closed before created).
                const existingOpened = await tx.ledgerJournal.findUnique({
                  where: {
                    type_refType_refId: {
                      type: 'chargeback_opened',
                      refType: 'chargeback',
                      refId: cb.id,
                    },
                  },
                  select: { id: true },
                });
                if (!existingOpened && !isInquiry) {
                  await postJournal(
                    tx,
                    chargebackOpenedJournal(cb.id, amountMinor, effectiveFeeMinor),
                  );
                }

                // An inquiry booked as a withdrawal before RV-18 is taken back like a won one.
                if (outcome === 'won' || (existingOpened && dispute.status === 'warning_closed')) {
                  const existingWon = await tx.ledgerJournal.findUnique({
                    where: {
                      type_refType_refId: {
                        type: 'chargeback_won',
                        refType: 'chargeback',
                        refId: cb.id,
                      },
                    },
                    select: { id: true },
                  });
                  if (!existingWon) {
                    const retAmount = returnedAmountMinor > 0n ? returnedAmountMinor : amountMinor;
                    await postJournal(tx, chargebackWonJournal(cb.id, retAmount, returnedFeeMinor));
                  }
                } else if (outcome === 'lost') {
                  const existingLost = await tx.ledgerJournal.findUnique({
                    where: {
                      type_refType_refId: {
                        type: 'chargeback_lost',
                        refType: 'chargeback',
                        refId: cb.id,
                      },
                    },
                    select: { id: true },
                  });
                  if (!existingLost) {
                    const released = await tx.ledgerJournal.findFirst({
                      where: { type: 'release', refType: 'sub_order', refId: subOrder.id },
                      select: { id: true },
                    });
                    const amounts: ParcelAmounts = {
                      itemsMinor: subOrder.itemsSubtotalMinor,
                      platformDiscountMinor: subOrder.platformDiscountMinor,
                      sellerDiscountMinor: subOrder.sellerDiscountMinor,
                      pointsDiscountMinor: subOrder.pointsDiscountMinor,
                      shippingMinor: subOrder.shippingMinor,
                      platformShippingDiscountMinor: subOrder.platformShippingDiscountMinor,
                      sellerShippingDiscountMinor: subOrder.sellerShippingDiscountMinor,
                      taxMinor: subOrder.taxMinor,
                      shippingTaxMinor: providerShippingTax(subOrder),
                      totalMinor: subOrder.totalMinor,
                    };
                    const parcel = { subOrderId: subOrder.id, sellerId: subOrder.sellerId };
                    const lostDraft = released
                      ? chargebackLostReleasedJournal(
                          cb.id,
                          parcel,
                          amounts,
                          subOrder.commissionMinor,
                          amountMinor,
                        )
                      : chargebackLostEscrowJournal(
                          cb.id,
                          parcel,
                          amounts,
                          subOrder.commissionMinor,
                          amountMinor,
                        );
                    await postJournal(tx, lostDraft);
                    // Released money lost: the seller now owes it (plan/45 PO-T11).
                    if (released) await refreshOwedSince(tx, subOrder.sellerId, now);
                  }
                }
              });

              if ((!existingCb || escalated) && !isClosed) {
                await emitAdminBell(pubRedis, {
                  kind: DomainEvent.PAYMENT_CHARGEBACK_OPENED,
                  title: `${isInquiry ? 'Bank inquiry' : 'Chargeback'}: ${dispute.reason} (${subOrder.order.orderNumber})`,
                  targetType: 'order',
                  orderId: subOrder.orderId,
                  subOrderId: subOrder.id,
                  orderNumber: subOrder.order.orderNumber,
                });
              }
            }
          }
        }
      }
    } else if (row.type === 'radar.early_fraud_warning.created') {
      const ref = obj ? asString(obj['id']) : null;
      if (obj && ref) {
        const result = await applyEarlyWarning(
          prisma,
          {
            ref,
            chargeRef: refOf(obj['charge']),
            paymentRef: refOf(obj['payment_intent']),
            fraudType: asString(obj['fraud_type']) ?? 'misc',
          },
          now,
        );
        if (result === 'unmatched') reconNote = `FRAUD_WARNING_UNMATCHED:${ref}`;
        logger?.info(
          { code: 'FRAUD_WARNING', eventRef: row.eventRef, result },
          'bank fraud warning',
        );
      }
    } else if (row.type === 'transfer.reversed') {
      // plan/45 PO-T22: a payout transfer reversed (e.g. in the Stripe dashboard).
      let transfer = asTransfer(obj);
      if (transfer && stripeProvider) {
        const fresh = await stripeProvider.retrieveTransfer(transfer.id);
        transfer = {
          id: fresh.id,
          amount: fresh.amount,
          amount_reversed: fresh.amount_reversed,
          reversals: { data: fresh.reversals.data.map((r) => ({ id: r.id, amount: r.amount })) },
        };
      }
      if (transfer) {
        const t = transfer;
        const res = await prisma.$transaction(
          (tx) =>
            applyTransferReversals(
              tx,
              {
                transferRef: t.id,
                transferAmountMinor: BigInt(t.amount),
                amountReversedMinor: BigInt(t.amount_reversed),
                reversals: (t.reversals?.data ?? []).map((r) => ({
                  id: r.id,
                  amountMinor: BigInt(r.amount),
                })),
              },
              now,
            ),
          { timeout: 30_000, maxWait: 5_000 },
        );
        if (!res.payoutId) reconNote = 'transfer is not a seller payout';
      }
    } else if (
      row.type === 'account.external_account.created' ||
      row.type === 'account.external_account.updated'
    ) {
      // plan/45 PO-T21: bank details changed on a connected account; payouts wait 72 h.
      if (row.accountRef) {
        const accountRef = row.accountRef;
        const sellerId = await prisma.$transaction((tx) => markBankChanged(tx, accountRef, now));
        if (!sellerId) reconNote = 'no seller for this Stripe account';
      }
    } else if (row.type === 'payout.failed') {
      // plan/45 PO-T22: Stripe could not pay the seller's bank (connected account payout).
      if (row.accountRef && params.dispatch) {
        const seller = await prisma.seller.findUnique({
          where: { stripeAccountRef: row.accountRef },
          select: { accountId: true },
        });
        if (seller) {
          const balanceLink = `${params.sellerWebUrl ?? ''}/en/balance`;
          await params.dispatch({
            eventId: `bank_payout_failed:${row.eventRef}`,
            eventKey: 'seller.bank_payout_failed',
            accountIds: [seller.accountId],
            payload: {
              balanceLink,
              _fallbackSubject: 'Stripe could not send money to your bank',
              _fallbackText: `Stripe could not send money to your bank. Update your bank details in Stripe.\n\n${balanceLink}`,
              _inAppPayload: {},
            },
          });
        }
      }
    } else if (row.type === 'account.updated') {
      const accountRef = row.accountRef ?? (obj ? asString(obj['id']) : null);
      if (accountRef) {
        let cols = {
          detailsSubmitted: false,
          payoutsEnabled: false,
          requirementsDue: [] as string[],
          disabledReason: null as string | null,
        };

        if (stripeProvider) {
          const account = await stripeProvider.retrieveAccount(accountRef);
          cols = extractStripeAccountColumns(account);
        } else if (obj) {
          const reqObj = asRecord(obj['requirements']);
          const capObj = asRecord(obj['capabilities']);
          const currentlyDueRaw = reqObj?.['currently_due'];
          const pastDueRaw = reqObj?.['past_due'];
          const cardCap = capObj ? asString(capObj['card_payments']) : null;
          const transfersCap = capObj ? asString(capObj['transfers']) : null;
          cols = extractStripeAccountColumns({
            details_submitted: Boolean(obj['details_submitted']),
            payouts_enabled: Boolean(obj['payouts_enabled']),
            capabilities: {
              ...(cardCap ? { card_payments: cardCap } : {}),
              ...(transfersCap ? { transfers: transfersCap } : {}),
            },
            requirements: {
              currently_due: Array.isArray(currentlyDueRaw)
                ? currentlyDueRaw.filter((v): v is string => typeof v === 'string')
                : [],
              past_due: Array.isArray(pastDueRaw)
                ? pastDueRaw.filter((v): v is string => typeof v === 'string')
                : [],
              disabled_reason: reqObj ? asString(reqObj['disabled_reason']) : null,
            },
          });
        }

        // Raw SQL updates only Stripe columns so seller.updated_at (edit guard) never moves.
        // stripe_payouts_enabled requires payouts_enabled AND card_payments + transfers active (N1).
        await prisma.$executeRaw`
          UPDATE seller.seller
          SET
            stripe_details_submitted = ${cols.detailsSubmitted},
            stripe_payouts_enabled = ${cols.payoutsEnabled},
            stripe_requirements_due = ${cols.requirementsDue}::text[],
            stripe_disabled_reason = ${cols.disabledReason},
            stripe_updated_at = ${now}
          WHERE stripe_account_ref = ${accountRef}
            AND deleted_at IS NULL
        `;
      }
    }
    // `charge.refunded`, `refund.updated`, and unknown types: mark processed.

    await prisma.providerEvent.update({
      where: { id: row.id },
      data: {
        processedAt: now,
        error: reconNote,
      } satisfies Prisma.ProviderEventUpdateInput,
    });
  } catch (err: unknown) {
    const shortMsg = err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500);
    await prisma.providerEvent
      .update({
        where: { id: row.id },
        data: {
          attempts: { increment: 1 },
          error: shortMsg,
        },
      })
      .catch(() => {});
    logger?.warn(
      { eventRef: row.eventRef, type: row.type, err: shortMsg },
      'stripe webhook event processing failed; will retry',
    );
    throw err;
  }
}
