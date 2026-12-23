import type { PrismaClient } from '@shopnetic/db';

export interface ReconIssueDraft {
  kind:
    | 'missing_at_stripe'
    | 'missing_here'
    | 'amount_mismatch'
    | 'fee_mismatch'
    | 'refund_failed'
    | 'partial_dispute'
    | 'other'
    | 'tax_not_recorded'
    | 'tax_calculation_expired'
    | 'document_not_issued'
    | 'report_ledger_mismatch'
    | 'reco_job_empty';
  providerRef: string | null;
  ourRef: string | null;
  expectedMinor: bigint | null;
  actualMinor: bigint | null;
  currency: string;
  note?: string | null;
}

/**
 * Idempotent upsert for `payment.reconciliation_issue` (plan/44 SP-T32, S5; plan/33 TX-T15; plan/46 INV-T9).
 * Uses `ON CONFLICT ("kind", "provider_ref", "our_ref") DO NOTHING` (with
 * `NULLS NOT DISTINCT`) so re-runs never duplicate or reopen resolved issues.
 * Writes `updated_at = date_trunc('milliseconds', now())` to match Prisma's
 * ms-precision `Date` reads (S5-fix H1).
 */
export async function upsertReconciliationIssue(
  tx: Pick<PrismaClient, '$queryRaw'>,
  issue: ReconIssueDraft,
  dayDate: Date,
): Promise<boolean> {
  const note = issue.note ? issue.note.slice(0, 500) : null;
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "payment"."reconciliation_issue" (
      "kind",
      "provider_ref",
      "our_ref",
      "expected_minor",
      "actual_minor",
      "currency",
      "day",
      "note",
      "updated_at"
    )
    VALUES (
      ${issue.kind}::"payment"."ReconciliationIssueKind",
      ${issue.providerRef},
      ${issue.ourRef},
      ${issue.expectedMinor},
      ${issue.actualMinor},
      ${issue.currency},
      ${dayDate}::date,
      ${note},
      date_trunc('milliseconds', now())
    )
    ON CONFLICT ("kind", "provider_ref", "our_ref") DO NOTHING
    RETURNING "id"
  `;
  return rows.length > 0;
}
