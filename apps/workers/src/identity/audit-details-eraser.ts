import { Prisma, type PrismaClient } from '@shopnetic/db';
import type { PaymentLogger } from '@shopnetic/payments';

/**
 * How long the audit log keeps the personal details of a buyer whose account was erased, as proof
 * for disputes (owner decision 2026-12-29, RV-31). Counted from the day of the erasure.
 */
export const ERASED_BUYER_AUDIT_MONTHS = 12;

const AUDIT_ANONYMIZED = 'buyer.anonymized';
export const AUDIT_DETAILS_ERASED = 'buyer.audit_details_erased';

/** The buyer's own rows that hold details: the sign-up and every address change. */
const ACTIONS_WITH_DETAILS = [
  'identity.account_registered',
  'identity.address_created',
  'identity.address_updated',
  'identity.address_deleted',
];
/** Values replaced in them. City, state and country stay, as they do on the orders. */
const PERSONAL_KEYS = new Set(['email', 'fullName', 'line1', 'line2', 'postalCode', 'phone']);
const ERASED = 'erased';
const PAGE = 100;

export interface AuditDetailsResult {
  buyers: number;
  rows: number;
  failed: number;
}

/**
 * Nightly: replaces those values once the time is over. Who did what and when, the row ids and all
 * staff actions stay, and the change writes an audit row of its own, which also marks the buyer as
 * done: a second run finds nothing. One transaction per buyer.
 */
export async function eraseOldAuditDetails(deps: {
  prisma: PrismaClient;
  logger: PaymentLogger;
  now?: Date;
}): Promise<AuditDetailsResult> {
  const until = new Date(deps.now ?? new Date());
  until.setUTCMonth(until.getUTCMonth() - ERASED_BUYER_AUDIT_MONTHS);
  const result: AuditDetailsResult = { buyers: 0, rows: 0, failed: 0 };
  let after = '';
  for (;;) {
    const due = await dueBuyers(deps.prisma, until, after);
    for (const accountId of due) {
      try {
        const rows = await deps.prisma.$transaction((tx) => eraseOne(tx, accountId));
        if (rows === null) continue;
        result.buyers++;
        result.rows += rows;
      } catch (err) {
        result.failed++;
        deps.logger.error(
          { accountId, err: err instanceof Error ? err.message : String(err) },
          'audit details not erased',
        );
      }
    }
    after = due.at(-1) ?? '';
    if (due.length < PAGE) return result;
  }
}

async function dueBuyers(prisma: PrismaClient, until: Date, after: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT DISTINCT a."target_id" AS "id"
    FROM "identity"."audit_event" a
    WHERE a."action" = ${AUDIT_ANONYMIZED} AND a."target_type" = 'buyer'
      AND a."created_at" <= ${until} AND a."target_id" > ${after}
      AND NOT EXISTS (
        SELECT 1 FROM "identity"."audit_event" d
        WHERE d."target_type" = 'buyer' AND d."target_id" = a."target_id"
          AND d."action" = ${AUDIT_DETAILS_ERASED})
    ORDER BY 1
    LIMIT ${PAGE}`;
  return rows.map((r) => r.id);
}

/** Returns the number of changed rows, or null when another run was first. */
async function eraseOne(tx: Prisma.TransactionClient, accountId: string): Promise<number | null> {
  await tx.$queryRaw`SELECT "id" FROM "identity"."account" WHERE "id" = ${accountId}::uuid FOR UPDATE`;
  const account = await tx.account.findUnique({
    where: { id: accountId },
    select: { buyerStatus: true },
  });
  const done = await tx.auditEvent.count({
    where: { targetType: 'buyer', targetId: accountId, action: AUDIT_DETAILS_ERASED },
  });
  if (done > 0 || account?.buyerStatus !== 'anonymized') return null;

  const rows = await tx.auditEvent.findMany({
    where: { actorAccountId: accountId, action: { in: ACTIONS_WITH_DETAILS } },
    select: { id: true, before: true, after: true },
  });
  for (const row of rows) {
    await tx.auditEvent.update({
      where: { id: row.id },
      data: {
        ...(isObject(row.before) ? { before: withoutDetails(row.before) } : {}),
        ...(isObject(row.after) ? { after: withoutDetails(row.after) } : {}),
      },
    });
  }
  await tx.auditEvent.create({
    data: {
      actorAccountId: null,
      action: AUDIT_DETAILS_ERASED,
      targetType: 'buyer',
      targetId: accountId,
      after: { rows: rows.length },
      reason: `${ERASED_BUYER_AUDIT_MONTHS} months after the account was erased`,
    },
  });
  return rows.length;
}

function isObject(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function withoutDetails(value: Prisma.JsonObject): Prisma.InputJsonObject {
  const out: Record<string, Prisma.InputJsonValue | null> = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = PERSONAL_KEYS.has(key) && v !== null ? ERASED : (v ?? null);
  }
  return out;
}
