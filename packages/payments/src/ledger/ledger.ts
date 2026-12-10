import type { Prisma } from '@shopnetic/db';
import type { AccountRef } from './accounts.js';
import { LedgerError } from './errors.js';
import type { JournalDraft, JournalLine } from './journals.js';

/** Always the caller's transaction: money moves together with the change that caused it. */
export type LedgerTx = Prisma.TransactionClient;

export interface PostedJournal {
  journalId: string;
  /** false: this journal was already there with the same lines, nothing was written. */
  created: boolean;
}

const CURRENCY = 'USD';

function lineKey(code: string, debitMinor: bigint, creditMinor: bigint): string {
  return `${code}|${debitMinor}|${creditMinor}`;
}

/** Zero lines are dropped (shipping can be free); everything else must be a valid journal. */
function checkedLines(lines: JournalLine[]): JournalLine[] {
  const used = lines.filter((l) => l.debitMinor !== 0n || l.creditMinor !== 0n);
  let debits = 0n;
  let credits = 0n;
  for (const line of used) {
    if (line.debitMinor < 0n || line.creditMinor < 0n) {
      throw new LedgerError('INVALID_AMOUNT', 'A ledger line must not be negative');
    }
    if (line.debitMinor > 0n && line.creditMinor > 0n) {
      throw new LedgerError('INVALID_AMOUNT', 'A ledger line is either a debit or a credit');
    }
    debits += line.debitMinor;
    credits += line.creditMinor;
  }
  if (used.length < 2 || debits !== credits) {
    throw new LedgerError('UNBALANCED', `Journal is not balanced: ${debits} / ${credits}`);
  }
  return used;
}

/**
 * Finds the accounts, creating the missing ones. Creation is in code order so that two
 * transactions with the same new accounts cannot wait for each other.
 */
async function accountIds(tx: LedgerTx, refs: AccountRef[]): Promise<Map<string, string>> {
  const byCode = new Map(refs.map((r) => [r.code, r]));
  const codes = [...byCode.keys()].sort();
  const find = () => tx.ledgerAccount.findMany({ where: { code: { in: codes } } });

  let found = await find();
  if (found.length < codes.length) {
    const known = new Set(found.map((a) => a.code));
    const missing = codes
      .filter((code) => !known.has(code))
      .flatMap((code) => {
        const ref = byCode.get(code);
        return ref ? [ref] : [];
      });
    await tx.ledgerAccount.createMany({ data: missing, skipDuplicates: true });
    found = await find();
  }

  for (const account of found) {
    const ref = byCode.get(account.code);
    if (
      !ref ||
      ref.type !== account.type ||
      ref.ownerType !== account.ownerType ||
      ref.ownerId !== account.ownerId
    ) {
      throw new LedgerError('ACCOUNT_MISMATCH', `Ledger account ${account.code} differs`);
    }
  }
  const ids = new Map(found.map((a) => [a.code, a.id]));
  for (const code of codes) {
    if (!ids.has(code)) throw new LedgerError('NOT_FOUND', `Ledger account ${code} not found`);
  }
  return ids;
}

/**
 * Writes one journal. (type, refType, refId) identifies it: posting it again writes nothing and
 * returns the first one, posting it with other lines throws. Two at the same time give one
 * journal without failing the other transaction (ON CONFLICT DO NOTHING waits for the first).
 *
 * Rules for the caller:
 * - READ COMMITTED (the Prisma and Postgres default). Under stricter levels a concurrent repeat
 *   fails with a write conflict instead.
 * - One parcel per transaction. Several parcels of new sellers in one transaction can deadlock
 *   with another one that has them in a different order. Postgres then rolls one back whole;
 *   nothing is half written and a retry works.
 */
export async function postJournal(tx: LedgerTx, draft: JournalDraft): Promise<PostedJournal> {
  const lines = checkedLines(draft.lines);
  const ref = { type: draft.type, refType: draft.refType, refId: draft.refId };

  const inserted = await tx.ledgerJournal.createMany({
    data: [{ ...ref, currency: CURRENCY, description: draft.description ?? null }],
    skipDuplicates: true,
  });
  const journal = await tx.ledgerJournal.findUnique({
    where: { type_refType_refId: ref },
    include: { entries: { include: { account: { select: { code: true } } } } },
  });
  if (!journal) {
    throw new LedgerError('NOT_FOUND', 'Journal not visible; use READ COMMITTED isolation');
  }

  if (inserted.count === 0) {
    const want = lines.map((l) => lineKey(l.account.code, l.debitMinor, l.creditMinor)).sort();
    const have = journal.entries
      .map((e) => lineKey(e.account.code, e.debitMinor, e.creditMinor))
      .sort();
    if (want.length !== have.length || want.some((key, i) => key !== have[i])) {
      throw new LedgerError(
        'JOURNAL_MISMATCH',
        `Journal ${draft.type} of ${draft.refType} ${draft.refId} exists with other lines`,
      );
    }
    return { journalId: journal.id, created: false };
  }

  const ids = await accountIds(
    tx,
    lines.map((l) => l.account),
  );
  await tx.ledgerEntry.createMany({
    data: lines.map((l) => {
      const accountId = ids.get(l.account.code);
      if (!accountId) throw new LedgerError('NOT_FOUND', `Account ${l.account.code} not found`);
      return {
        journalId: journal.id,
        accountId,
        debitMinor: l.debitMinor,
        creditMinor: l.creditMinor,
      };
    }),
  });
  return { journalId: journal.id, created: true };
}

/** Correction of a wrong journal: the same lines with the sides swapped, at most once. */
export async function postReversal(
  tx: LedgerTx,
  journalId: string,
  description: string,
): Promise<PostedJournal> {
  const journal = await tx.ledgerJournal.findUnique({
    where: { id: journalId },
    include: { entries: { include: { account: true } } },
  });
  if (!journal) throw new LedgerError('NOT_FOUND', `Journal ${journalId} not found`);
  if (journal.type === 'reversal') {
    throw new LedgerError('NOT_REVERSIBLE', 'A reversal cannot be reversed');
  }
  return postJournal(tx, {
    type: 'reversal',
    refType: 'journal',
    refId: journalId,
    description,
    lines: journal.entries.map((e) => ({
      account: e.account,
      debitMinor: e.creditMinor,
      creditMinor: e.debitMinor,
    })),
  });
}

export interface AccountBalance {
  debitMinor: bigint;
  creditMinor: bigint;
}

/** Sums of one account; both 0 when the account was never used. */
export async function accountBalance(
  tx: LedgerTx,
  code: string,
  options?: { before?: Date },
): Promise<AccountBalance> {
  const sums = await tx.ledgerEntry.aggregate({
    where: {
      account: { code },
      ...(options?.before ? { createdAt: { lt: options.before } } : {}),
    },
    _sum: { debitMinor: true, creditMinor: true },
  });
  return { debitMinor: sums._sum.debitMinor ?? 0n, creditMinor: sums._sum.creditMinor ?? 0n };
}
