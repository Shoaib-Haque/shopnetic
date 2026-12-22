import type { PrismaClient } from '@shopnetic/db';
import { upsertReconciliationIssue } from '../reconciliation/issue-writer.js';
import { parseUtcDay, utcDayAgeDays } from './utc-day.js';

export const REPORT_FINALIZE_MIN_AGE_DAYS = 2;

export interface LedgerCompareMeasure {
  measure: 'sales' | 'commission' | 'refunds' | 'cardFees' | 'payouts';
  rollupMinor: bigint;
  ledgerMinor: bigint;
}

export interface LedgerCheckResult {
  dayIso: string;
  finalized: boolean;
  ledgerOk: boolean | null;
  mismatches: LedgerCompareMeasure[];
}

/**
 * Compares `report.daily_platform` for one UTC day against that day's ledger journals (`RP-T4`):
 * - `sales`: `buyer_paid_minor` == `sale` + `cod_sale` debits on `gateway_clearing` / `cash_with_staff:*`
 * - `commission`: `commission_minor - commission_reversal_minor` == `commission` credits - `commission_reversal` debits on `commission_revenue`
 * - `refunds`: `refunds_minor` == `refund` credits on `gateway_clearing`
 * - `cardFees`: `card_fees_minor` == `card_fee` debits on `card_fee_expense`
 * - `payouts`: `payouts_sent_minor` == `payout_transfer` (credit `gateway_clearing`) + `payout_outside` (credit `cash_office`) - `payout_transfer_reversal` (debit `gateway_clearing`)
 *
 * Equal (and day age >= 2 UTC days) -> `final = true, ledger_ok = true`, resolves open `report_ledger_mismatch`.
 * Not equal -> `final = false, ledger_ok = false`, raises/keeps one `report_ledger_mismatch` issue (`our_ref = dayIso`).
 */
export async function checkAndFinalizeDay(
  prisma: PrismaClient,
  day: string | Date,
  now: Date = new Date(),
): Promise<LedgerCheckResult> {
  const { dayIso, dayDate, start, end } = parseUtcDay(day);
  if (utcDayAgeDays(dayDate, now) < REPORT_FINALIZE_MIN_AGE_DAYS) {
    return { dayIso, finalized: false, ledgerOk: null, mismatches: [] };
  }

  return prisma.$transaction(async (tx) => {
    const platform = await tx.dailyPlatformReport.findUnique({
      where: { day_currency: { day: dayDate, currency: 'USD' } },
    });
    if (!platform) {
      return { dayIso, finalized: false, ledgerOk: null, mismatches: [] };
    }

    const entries = await tx.ledgerEntry.findMany({
      where: { journal: { createdAt: { gte: start, lt: end } } },
      select: {
        debitMinor: true,
        creditMinor: true,
        account: { select: { code: true } },
        journal: { select: { type: true } },
      },
    });

    let ledgerSales = 0n;
    let ledgerCommission = 0n;
    let ledgerRefunds = 0n;
    let ledgerCardFees = 0n;
    let ledgerPayouts = 0n;

    for (const e of entries) {
      const jt = e.journal.type;
      const code = e.account.code;
      // The buyer pays a part by card or cash plus any wallet part (plan/47 RT4).
      if (
        (jt === 'sale' || jt === 'cod_sale') &&
        (code === 'gateway_clearing' ||
          code === 'wallet_reserved' ||
          code.startsWith('cash_with_staff:'))
      ) {
        ledgerSales += e.debitMinor;
      } else if (jt === 'commission' && code === 'commission_revenue') {
        ledgerCommission += e.creditMinor;
      } else if (jt === 'commission_reversal' && code === 'commission_revenue') {
        ledgerCommission -= e.debitMinor;
      } else if (
        jt === 'refund' &&
        (code === 'gateway_clearing' || code.startsWith('buyer_wallet:'))
      ) {
        // A refund goes back to the card or, for cash and wallet money, to the wallet.
        ledgerRefunds += e.creditMinor;
      } else if (jt === 'card_fee' && code === 'card_fee_expense') {
        ledgerCardFees += e.debitMinor;
      } else if (jt === 'payout_transfer' && code === 'gateway_clearing') {
        ledgerPayouts += e.creditMinor;
      } else if (jt === 'payout_outside' && code === 'cash_office') {
        ledgerPayouts += e.creditMinor;
      } else if (jt === 'payout_transfer_reversal' && code === 'gateway_clearing') {
        ledgerPayouts -= e.debitMinor;
      }
    }

    const checks: LedgerCompareMeasure[] = [
      { measure: 'sales', rollupMinor: platform.buyerPaidMinor, ledgerMinor: ledgerSales },
      {
        measure: 'commission',
        rollupMinor: platform.commissionMinor - platform.commissionReversalMinor,
        ledgerMinor: ledgerCommission,
      },
      { measure: 'refunds', rollupMinor: platform.refundsMinor, ledgerMinor: ledgerRefunds },
      { measure: 'cardFees', rollupMinor: platform.cardFeesMinor, ledgerMinor: ledgerCardFees },
      { measure: 'payouts', rollupMinor: platform.payoutsSentMinor, ledgerMinor: ledgerPayouts },
    ];

    const mismatches = checks.filter((c) => c.rollupMinor !== c.ledgerMinor);
    if (mismatches.length === 0) {
      await tx.reportRollupDay.update({
        where: { day: dayDate },
        data: { final: true, finalAt: now, ledgerOk: true },
      });
      await tx.reconciliationIssue.updateMany({
        where: { kind: 'report_ledger_mismatch', ourRef: dayIso, resolvedAt: null },
        data: { resolvedAt: now },
      });
      return { dayIso, finalized: true, ledgerOk: true, mismatches: [] };
    }

    await tx.reportRollupDay.update({
      where: { day: dayDate },
      data: { final: false, finalAt: null, ledgerOk: false },
    });

    const first = mismatches[0];
    const details = mismatches
      .map(
        (m) =>
          `${m.measure}: expected=${m.ledgerMinor.toString()} actual=${m.rollupMinor.toString()}`,
      )
      .join('; ');
    await upsertReconciliationIssue(
      tx,
      {
        kind: 'report_ledger_mismatch',
        providerRef: null,
        ourRef: dayIso,
        expectedMinor: first?.ledgerMinor ?? null,
        actualMinor: first?.rollupMinor ?? null,
        currency: 'USD',
        note: details,
      },
      dayDate,
    );

    return { dayIso, finalized: false, ledgerOk: false, mismatches };
  });
}
