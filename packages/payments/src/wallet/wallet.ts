import { Prisma, type WalletEntryKind } from '@shopnetic/db';
import {
  walletCashoutJournal,
  walletSpendJournal,
  walletSpendReversalJournal,
} from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';

/**
 * Buyer wallet (plan/47 RT4, RT-D4, RT-P4, RT-P5, RT-T6). `payment.wallet_entry` is append-only and
 * signed: credits (refunds, spend reversals) are positive, spends and cash-outs negative. Its sum is
 * the balance of the ledger account `buyer_wallet:<accountId>`; every entry is written with its
 * journal in one transaction (refund credits are part of the refund journal).
 */

/** Smallest cash-out the buyer may ask for (RT-P4). */
export const WALLET_MIN_CASHOUT_MINOR = 100n;
/** Payment reference an admin types when marking a cash-out paid. */
export const WALLET_CASHOUT_REFERENCE_MAX = 100;

export type WalletErrorCode =
  | 'CASHOUT_OPEN'
  | 'CASHOUT_TOO_SMALL'
  | 'CASHOUT_OVER_BALANCE'
  | 'CASHOUT_NOT_OPEN'
  | 'CASHOUT_NOT_FOUND'
  | 'STALE'
  | 'WALLET_CHANGED';

export class WalletError extends Error {
  constructor(
    readonly code: WalletErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'WalletError';
  }
}

type ReadTx = Pick<LedgerTx, 'walletEntry' | 'walletCashoutRequest'>;

/** One buyer's wallet changes wait here, so a balance check cannot be overtaken. */
export async function lockWallet(tx: LedgerTx, accountId: string): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`wallet:${accountId}`}))::text AS locked`,
  );
}

export async function walletBalance(tx: ReadTx, accountId: string): Promise<bigint> {
  const sum = await tx.walletEntry.aggregate({
    where: { buyerAccountId: accountId },
    _sum: { amountMinor: true },
  });
  return sum._sum.amountMinor ?? 0n;
}

/** What checkout may use: the balance less an open cash-out request. */
export async function walletSpendable(tx: ReadTx, accountId: string): Promise<bigint> {
  const [balance, open] = await Promise.all([
    walletBalance(tx, accountId),
    tx.walletCashoutRequest.findFirst({
      where: { buyerAccountId: accountId, status: 'requested' },
      select: { amountMinor: true },
    }),
  ]);
  const left = balance - (open?.amountMinor ?? 0n);
  return left > 0n ? left : 0n;
}

interface EntryInput {
  buyerAccountId: string;
  kind: WalletEntryKind;
  /** Signed: credits positive, spends and cash-outs negative. */
  amountMinor: bigint;
  refType: string;
  refId: string;
  createdBy?: string | null;
}

/** One entry per (kind, source); a repeat writes nothing and returns the first one. */
async function addEntry(
  tx: LedgerTx,
  input: EntryInput,
): Promise<{ id: string; created: boolean }> {
  const inserted = await tx.walletEntry.createMany({
    data: [{ ...input, createdBy: input.createdBy ?? null }],
    skipDuplicates: true,
  });
  const entry = await tx.walletEntry.findUniqueOrThrow({
    where: {
      kind_refType_refId: { kind: input.kind, refType: input.refType, refId: input.refId },
    },
    select: { id: true, amountMinor: true, buyerAccountId: true },
  });
  if (entry.amountMinor !== input.amountMinor || entry.buyerAccountId !== input.buyerAccountId) {
    throw new WalletError('WALLET_CHANGED', 'This wallet entry was written with other values');
  }
  return { id: entry.id, created: inserted.count === 1 };
}

/**
 * Splits the wallet amount of an order over its parcels by their totals (like points, CP-D8): the
 * shares add up exactly and none is more than its parcel.
 */
export function allocateWallet<K>(
  walletMinor: bigint,
  parcels: readonly { key: K; totalMinor: bigint }[],
): Map<K, bigint> {
  const grand = parcels.reduce((s, p) => s + p.totalMinor, 0n);
  if (walletMinor < 0n || walletMinor > grand) {
    throw new WalletError('WALLET_CHANGED', 'Wallet amount must be between 0 and the order total');
  }
  const out = new Map<K, bigint>();
  let cumulative = 0n;
  let given = 0n;
  for (const p of parcels) {
    cumulative += p.totalMinor;
    const upTo = grand === 0n ? 0n : (walletMinor * cumulative) / grand;
    out.set(p.key, upTo - given);
    given = upTo;
  }
  return out;
}

/**
 * Wallet part of the refunds of a parcel up to `cumulativeRefundMinor` (RT-P5): pro rata to what was
 * paid with the wallet, floored, so the card part never passes what was captured. COD parcels refund
 * everything to the wallet (RT-D4) and do not use this.
 */
export function walletShareUpTo(
  cumulativeRefundMinor: bigint,
  walletPaidMinor: bigint,
  paidTotalMinor: bigint,
): bigint {
  if (walletPaidMinor === 0n || paidTotalMinor === 0n) return 0n;
  return (cumulativeRefundMinor * walletPaidMinor) / paidTotalMinor;
}

/** At placement: the parcel's wallet part leaves the balance and waits in `wallet_reserved`. */
export async function reserveParcelWallet(
  tx: LedgerTx,
  subOrderId: string,
  buyerAccountId: string,
  minor: bigint,
): Promise<void> {
  if (minor <= 0n) return;
  const entry = await addEntry(tx, {
    buyerAccountId,
    kind: 'spend',
    amountMinor: -minor,
    refType: 'sub_order',
    refId: subOrderId,
    createdBy: buyerAccountId,
  });
  if (entry.created) {
    await postJournal(tx, walletSpendJournal(subOrderId, buyerAccountId, minor));
  }
}

/**
 * A parcel that ends before its paid moment (cancelled, refused at the door for cash) gives its
 * reserved wallet money back. Nothing when nothing was reserved or it was already paid.
 */
export async function releaseParcelWallet(
  tx: LedgerTx,
  parcel: { subOrderId: string; buyerAccountId: string; walletPaidMinor: bigint },
): Promise<boolean> {
  if (parcel.walletPaidMinor <= 0n) return false;
  const paid = await tx.ledgerJournal.count({
    where: { type: { in: ['sale', 'cod_sale'] }, refType: 'sub_order', refId: parcel.subOrderId },
  });
  if (paid > 0) return false;
  const entry = await addEntry(tx, {
    buyerAccountId: parcel.buyerAccountId,
    kind: 'spend_reversal',
    amountMinor: parcel.walletPaidMinor,
    refType: 'sub_order',
    refId: parcel.subOrderId,
  });
  if (entry.created) {
    await postJournal(
      tx,
      walletSpendReversalJournal(parcel.subOrderId, parcel.buyerAccountId, parcel.walletPaidMinor),
    );
  }
  return entry.created;
}

/**
 * The wallet part of a succeeded refund. The money itself is a line of the refund journal
 * (`buyer_wallet` instead of `gateway_clearing`), posted in the same transaction by the caller.
 */
export async function creditWalletForRefund(
  tx: LedgerTx,
  buyerAccountId: string,
  refundId: string,
  minor: bigint,
): Promise<string | null> {
  if (minor <= 0n) return null;
  const entry = await addEntry(tx, {
    buyerAccountId,
    kind: 'credit_refund',
    amountMinor: minor,
    refType: 'refund',
    refId: refundId,
  });
  return entry.id;
}

/** The buyer asks to cash out the whole balance (`null`) or a part of it, at least $1.00. */
export async function requestCashout(
  tx: LedgerTx,
  buyerAccountId: string,
  amountMinor: bigint | null,
): Promise<{ id: string; amountMinor: bigint }> {
  await lockWallet(tx, buyerAccountId);
  const open = await tx.walletCashoutRequest.findFirst({
    where: { buyerAccountId, status: 'requested' },
    select: { id: true },
  });
  if (open) throw new WalletError('CASHOUT_OPEN', 'A cash-out request is already open');
  const balance = await walletBalance(tx, buyerAccountId);
  const amount = amountMinor ?? balance;
  if (amount < WALLET_MIN_CASHOUT_MINOR) {
    throw new WalletError('CASHOUT_TOO_SMALL', 'A cash-out must be at least $1.00');
  }
  if (amount > balance) {
    throw new WalletError('CASHOUT_OVER_BALANCE', 'More than the wallet balance');
  }
  const row = await tx.walletCashoutRequest.create({
    data: { buyerAccountId, amountMinor: amount },
    select: { id: true, amountMinor: true },
  });
  return row;
}

async function lockOpenCashout(tx: LedgerTx, id: string, expectedUpdatedAt: Date) {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "payment"."wallet_cashout_request" WHERE "id" = ${id}::uuid FOR UPDATE`,
  );
  const row = await tx.walletCashoutRequest.findUnique({ where: { id } });
  if (!row) throw new WalletError('CASHOUT_NOT_FOUND', 'Cash-out not found');
  if (row.status !== 'requested') {
    throw new WalletError('CASHOUT_NOT_OPEN', `The cash-out is ${row.status}`);
  }
  if (row.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
    throw new WalletError('STALE', 'The cash-out was changed meanwhile');
  }
  return row;
}

/** Admin paid the buyer outside Shopnetic: only a reference and the date are kept (RT-P4). */
export async function markCashoutPaid(
  tx: LedgerTx,
  input: {
    id: string;
    adminAccountId: string;
    reference: string;
    paidAt: Date;
    expectedUpdatedAt: Date;
  },
): Promise<{ buyerAccountId: string; amountMinor: bigint }> {
  const row = await lockOpenCashout(tx, input.id, input.expectedUpdatedAt);
  await lockWallet(tx, row.buyerAccountId);
  const balance = await walletBalance(tx, row.buyerAccountId);
  if (row.amountMinor > balance) {
    throw new WalletError('CASHOUT_OVER_BALANCE', 'The wallet balance is now lower');
  }
  const entry = await addEntry(tx, {
    buyerAccountId: row.buyerAccountId,
    kind: 'cashout',
    amountMinor: -row.amountMinor,
    refType: 'wallet_cashout',
    refId: row.id,
    createdBy: input.adminAccountId,
  });
  await postJournal(tx, walletCashoutJournal(row.id, row.buyerAccountId, row.amountMinor));
  await tx.walletCashoutRequest.update({
    where: { id: row.id },
    data: {
      status: 'paid',
      reference: input.reference,
      paidAt: input.paidAt,
      adminAccountId: input.adminAccountId,
      walletEntryId: entry.id,
    },
  });
  return { buyerAccountId: row.buyerAccountId, amountMinor: row.amountMinor };
}

/** Admin cancels a request; the balance is untouched. */
export async function cancelCashout(
  tx: LedgerTx,
  input: { id: string; adminAccountId: string; reason: string; expectedUpdatedAt: Date },
): Promise<{ buyerAccountId: string; amountMinor: bigint }> {
  const row = await lockOpenCashout(tx, input.id, input.expectedUpdatedAt);
  await tx.walletCashoutRequest.update({
    where: { id: row.id },
    data: {
      status: 'cancelled',
      cancelReason: input.reason,
      cancelledAt: new Date(),
      adminAccountId: input.adminAccountId,
    },
  });
  return { buyerAccountId: row.buyerAccountId, amountMinor: row.amountMinor };
}
