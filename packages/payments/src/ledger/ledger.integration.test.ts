import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import { ledgerAccounts } from './accounts.js';
import type { ParcelAmounts } from './amounts.js';
import {
  commissionJournal,
  commissionReversalJournal,
  refundJournal,
  releaseJournal,
  saleJournal,
  type JournalDraft,
} from './journals.js';
import { accountBalance, postJournal, postReversal, type LedgerTx } from './ledger.js';

const hasDb = mayUseDatabase();

const example: ParcelAmounts = {
  itemsMinor: 1999n,
  shippingMinor: 499n,
  taxMinor: 206n,
  totalMinor: 2704n,
};

/** Rows cannot be deleted: every test uses its own seller and sub-order. */
function newParcel() {
  return { subOrderId: randomUUID(), sellerId: randomUUID() };
}

function draft(lines: JournalDraft['lines'], refId: string = randomUUID()): JournalDraft {
  return { type: 'sale', refType: 'itest', refId, lines };
}

function moved(sellerId: string, minor: bigint): JournalDraft['lines'] {
  return [
    { account: ledgerAccounts.escrow(sellerId), debitMinor: minor, creditMinor: 0n },
    { account: ledgerAccounts.sellerAvailable(sellerId), debitMinor: 0n, creditMinor: minor },
  ];
}

describe.skipIf(!hasDb)('Ledger (integration)', () => {
  const prisma = getPrismaClient();
  const post = (d: JournalDraft) => prisma.$transaction((tx) => postJournal(tx, d));

  async function owed(tx: LedgerTx, sellerId: string) {
    const escrow = await accountBalance(tx, `escrow:${sellerId}`);
    const available = await accountBalance(tx, `seller_available:${sellerId}`);
    return {
      escrow: escrow.creditMinor - escrow.debitMinor,
      available: available.creditMinor - available.debitMinor,
    };
  }

  /** A raw journal, without the checks of postJournal. */
  function rawJournal(tx: LedgerTx) {
    return tx.ledgerJournal.create({
      data: { type: 'sale', refType: 'itest', refId: randomUUID() },
    });
  }

  async function accountId(code: string): Promise<string> {
    const account = await prisma.ledgerAccount.findUniqueOrThrow({ where: { code } });
    return account.id;
  }

  describe('posting', () => {
    it('follows a parcel from sale to release', async () => {
      const parcel = newParcel();
      await prisma.$transaction(async (tx) => {
        await postJournal(tx, saleJournal(parcel, example));
        const commission = commissionJournal(parcel, example, 200n);
        if (commission) await postJournal(tx, commission);
      });
      expect(await owed(prisma, parcel.sellerId)).toEqual({ escrow: 1799n, available: 0n });

      const release = releaseJournal(parcel, example, 200n);
      if (release) await post(release);
      expect(await owed(prisma, parcel.sellerId)).toEqual({ escrow: 0n, available: 1799n });
    });

    it.each(['full', 'buyer_refused'] as const)(
      'leaves the seller at 0 after a %s refund',
      async (kind) => {
        const parcel = newParcel();
        await prisma.$transaction(async (tx) => {
          for (const d of [
            saleJournal(parcel, example),
            commissionJournal(parcel, example, 200n),
            refundJournal(parcel, example, kind),
            commissionReversalJournal(parcel, example, 200n),
          ]) {
            if (d) await postJournal(tx, d);
          }
        });
        expect(await owed(prisma, parcel.sellerId)).toEqual({ escrow: 0n, available: 0n });
      },
    );

    it('drops zero lines', async () => {
      const parcel = newParcel();
      const free = { ...example, shippingMinor: 0n, totalMinor: 2205n };
      const { journalId } = await post(saleJournal(parcel, free));
      expect(await prisma.ledgerEntry.count({ where: { journalId } })).toBe(3);
    });

    it.each([
      ['unbalanced', [0, 100, 0, 0, 0, 99], 'UNBALANCED'],
      ['only zero lines', [0, 0, 0, 0, 0, 0], 'UNBALANCED'],
      ['negative', [0, -5, 0, 0, 0, -5], 'INVALID_AMOUNT'],
      ['both sides on one line', [0, 5, 5, 0, 5, 5], 'INVALID_AMOUNT'],
    ])('refuses a journal that is %s', async (_name, n, code) => {
      const seller = randomUUID();
      const d = draft([
        {
          account: ledgerAccounts.escrow(seller),
          debitMinor: BigInt(n[1] ?? 0),
          creditMinor: BigInt(n[2] ?? 0),
        },
        {
          account: ledgerAccounts.sellerAvailable(seller),
          debitMinor: BigInt(n[4] ?? 0),
          creditMinor: BigInt(n[5] ?? 0),
        },
      ]);
      await expect(post(d)).rejects.toMatchObject({ code });
      expect(await prisma.ledgerJournal.count({ where: { refId: d.refId } })).toBe(0);
    });

    it('refuses a single line and no lines', async () => {
      const line = moved(randomUUID(), 5n)[0];
      await expect(post(draft(line ? [line] : []))).rejects.toMatchObject({ code: 'UNBALANCED' });
      await expect(post(draft([]))).rejects.toMatchObject({ code: 'UNBALANCED' });
    });

    it('refuses an account whose owner differs from the stored one', async () => {
      const seller = randomUUID();
      await post(draft(moved(seller, 5n)));
      const lines = moved(seller, 5n).map((l) => ({
        ...l,
        account: { ...l.account, ownerId: randomUUID() },
      }));
      await expect(post(draft(lines))).rejects.toMatchObject({ code: 'ACCOUNT_MISMATCH' });
    });

    it('a rolled back transaction leaves nothing, not even the new account', async () => {
      const parcel = newParcel();
      await expect(
        prisma.$transaction(async (tx) => {
          await postJournal(tx, saleJournal(parcel, example));
          throw new Error('later step failed');
        }),
      ).rejects.toThrow('later step failed');
      expect(await prisma.ledgerJournal.count({ where: { refId: parcel.subOrderId } })).toBe(0);
      expect(
        await prisma.ledgerAccount.count({ where: { code: `escrow:${parcel.sellerId}` } }),
      ).toBe(0);
    });
  });

  describe('posting again', () => {
    it('returns the first journal and writes nothing', async () => {
      const parcel = newParcel();
      const first = await post(saleJournal(parcel, example));
      const again = await post(saleJournal(parcel, example));
      expect(first.created).toBe(true);
      expect(again).toEqual({ journalId: first.journalId, created: false });
      expect(await prisma.ledgerEntry.count({ where: { journalId: first.journalId } })).toBe(4);
    });

    it('throws when the lines differ, and keeps the first ones', async () => {
      const parcel = newParcel();
      await post(saleJournal(parcel, example));
      const other = { ...example, itemsMinor: 1998n, totalMinor: 2703n };
      await expect(post(saleJournal(parcel, other))).rejects.toMatchObject({
        code: 'JOURNAL_MISMATCH',
      });
      expect((await owed(prisma, parcel.sellerId)).escrow).toBe(1999n);
    });

    it('throws when a line was added', async () => {
      const seller = randomUUID();
      const refId = randomUUID();
      await post(draft(moved(seller, 5n), refId));
      await expect(
        post(draft([...moved(seller, 5n), ...moved(seller, 3n)], refId)),
      ).rejects.toMatchObject({ code: 'JOURNAL_MISMATCH' });
    });

    it('throws when lines were left out', async () => {
      const refId = randomUUID();
      const kept = [
        { account: ledgerAccounts.commissionRevenue, debitMinor: 5n, creditMinor: 0n },
        { account: ledgerAccounts.escrow(randomUUID()), debitMinor: 0n, creditMinor: 5n },
      ];
      const dropped = [
        { account: ledgerAccounts.shippingRevenue, debitMinor: 3n, creditMinor: 0n },
        { account: ledgerAccounts.taxPayable, debitMinor: 0n, creditMinor: 3n },
      ];
      await post(draft([...kept, ...dropped], refId));
      await expect(post(draft(kept, refId))).rejects.toMatchObject({ code: 'JOURNAL_MISMATCH' });
    });

    it('10 at the same time give one journal and no failed caller', async () => {
      const parcel = newParcel();
      const results = await Promise.all(
        Array.from({ length: 10 }, () => post(saleJournal(parcel, example))),
      );
      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(results.map((r) => r.journalId)).size).toBe(1);
      expect((await owed(prisma, parcel.sellerId)).escrow).toBe(1999n);
    });

    it('waits for a running post and does not fail the surrounding work', async () => {
      const parcel = newParcel();
      let release = () => {};
      const gate = new Promise<void>((r) => (release = r));
      let posted = () => {};
      const firstPosted = new Promise<void>((r) => (posted = r));
      const first = prisma.$transaction(
        async (tx) => {
          const r = await postJournal(tx, saleJournal(parcel, example));
          posted();
          await gate;
          return r;
        },
        { timeout: 15_000 },
      );
      await firstPosted;
      const second = prisma.$transaction(
        async (tx) => {
          const r = await postJournal(tx, saleJournal(parcel, example));
          // The transaction must still be usable after the conflict.
          await postJournal(tx, draft(moved(parcel.sellerId, 1n)));
          return r;
        },
        { timeout: 15_000 },
      );
      await new Promise((r) => setTimeout(r, 200));
      release();
      const [a, b] = await Promise.all([first, second]);
      expect(b).toEqual({ journalId: a.journalId, created: false });
    });

    it('posts itself when the running post rolls back', async () => {
      const parcel = newParcel();
      let posted = () => {};
      const firstPosted = new Promise<void>((r) => (posted = r));
      const first = prisma
        .$transaction(
          async (tx) => {
            await postJournal(tx, saleJournal(parcel, example));
            posted();
            await new Promise((r) => setTimeout(r, 300));
            throw new Error('crash');
          },
          { timeout: 15_000 },
        )
        .catch((e: unknown) => e);
      await firstPosted;
      const second = await prisma.$transaction(
        (tx) => postJournal(tx, saleJournal(parcel, example)),
        { timeout: 15_000 },
      );
      await first;
      expect(second.created).toBe(true);
    });

    it('many parcels of one new seller at the same time share one account', async () => {
      const sellerId = randomUUID();
      await Promise.all(
        Array.from({ length: 8 }, () =>
          post(saleJournal({ subOrderId: randomUUID(), sellerId }, example)),
        ),
      );
      expect(await prisma.ledgerAccount.count({ where: { code: `escrow:${sellerId}` } })).toBe(1);
      expect((await owed(prisma, sellerId)).escrow).toBe(8n * 1999n);
    });
  });

  describe('reversal', () => {
    it('swaps the lines, once', async () => {
      const parcel = newParcel();
      const { journalId } = await post(saleJournal(parcel, example));
      const reverse = () =>
        prisma.$transaction((tx) => postReversal(tx, journalId, 'posted by mistake'));
      const first = await reverse();
      expect((await owed(prisma, parcel.sellerId)).escrow).toBe(0n);
      expect(await reverse()).toEqual({ journalId: first.journalId, created: false });
      expect((await owed(prisma, parcel.sellerId)).escrow).toBe(0n);
    });

    it('refuses a reversal of a reversal and an unknown journal', async () => {
      const { journalId } = await post(saleJournal(newParcel(), example));
      const { journalId: reversalId } = await prisma.$transaction((tx) =>
        postReversal(tx, journalId, 'x'),
      );
      await expect(
        prisma.$transaction((tx) => postReversal(tx, reversalId, 'x')),
      ).rejects.toMatchObject({ code: 'NOT_REVERSIBLE' });
      await expect(
        prisma.$transaction((tx) => postReversal(tx, randomUUID(), 'x')),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('the database itself', () => {
    it('refuses an empty journal at commit', async () => {
      await expect(prisma.$transaction((tx) => rawJournal(tx))).rejects.toThrow(/not balanced/);
    });

    it('refuses an unbalanced journal at commit', async () => {
      const a = await accountId('gateway_clearing');
      const b = await accountId('tax_payable');
      await expect(
        prisma.$transaction(async (tx) => {
          const j = await rawJournal(tx);
          await tx.ledgerEntry.createMany({
            data: [
              { journalId: j.id, accountId: a, debitMinor: 100n },
              { journalId: j.id, accountId: b, creditMinor: 99n },
            ],
          });
        }),
      ).rejects.toThrow(/not balanced/);
    });

    it('refuses an unbalanced entry added after the journal was already checked', async () => {
      const a = await accountId('gateway_clearing');
      const b = await accountId('tax_payable');
      await expect(
        prisma.$transaction(async (tx) => {
          const j = await rawJournal(tx);
          await tx.ledgerEntry.createMany({
            data: [
              { journalId: j.id, accountId: a, debitMinor: 5n },
              { journalId: j.id, accountId: b, creditMinor: 5n },
            ],
          });
          await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
          await tx.ledgerEntry.create({ data: { journalId: j.id, accountId: a, debitMinor: 1n } });
        }),
      ).rejects.toThrow(/not balanced/);
    });

    it.each([
      ['both sides', 5n, 5n],
      ['no side', 0n, 0n],
      ['a negative side', -5n, 0n],
    ])('refuses an entry with %s', async (_name, debitMinor, creditMinor) => {
      const a = await accountId('gateway_clearing');
      await expect(
        prisma.$transaction(async (tx) => {
          const j = await rawJournal(tx);
          await tx.ledgerEntry.create({
            data: { journalId: j.id, accountId: a, debitMinor, creditMinor },
          });
        }),
      ).rejects.toThrow(/one_side/);
    });

    it('refuses update and delete on all three tables', async () => {
      const { journalId } = await post(saleJournal(newParcel(), example));
      const entry = await prisma.ledgerEntry.findFirstOrThrow({ where: { journalId } });
      const attempts = [
        () => prisma.ledgerEntry.update({ where: { id: entry.id }, data: { debitMinor: 1n } }),
        () => prisma.ledgerEntry.delete({ where: { id: entry.id } }),
        () => prisma.ledgerJournal.update({ where: { id: journalId }, data: { description: 'x' } }),
        () => prisma.ledgerJournal.delete({ where: { id: journalId } }),
        () =>
          prisma.ledgerAccount.update({ where: { code: 'tax_payable' }, data: { type: 'asset' } }),
        () => prisma.ledgerAccount.delete({ where: { code: 'cash_difference' } }),
      ];
      for (const attempt of attempts) await expect(attempt()).rejects.toThrow(/append-only/);
    });

    it.each(['entry', 'journal', 'account'])('refuses truncate of %s', async (table) => {
      await expect(
        prisma.$executeRawUnsafe(`TRUNCATE "ledger"."${table}" CASCADE`),
      ).rejects.toThrow(/append-only/);
    });

    it('refuses balanced entries added to a journal of an earlier transaction', async () => {
      const { journalId } = await post(saleJournal(newParcel(), example));
      const a = await accountId('gateway_clearing');
      const b = await accountId('tax_payable');
      await expect(
        prisma.ledgerEntry.createMany({
          data: [
            { journalId, accountId: a, debitMinor: 7n },
            { journalId, accountId: b, creditMinor: 7n },
          ],
        }),
      ).rejects.toThrow(/is closed/);
    });

    it('does not let the caller choose the transaction id of a journal', async () => {
      const journalId = randomUUID();
      const a = await accountId('gateway_clearing');
      const b = await accountId('tax_payable');
      await prisma.$transaction(async (tx) => {
        await tx.ledgerJournal.create({
          data: { id: journalId, type: 'sale', refType: 'itest', refId: randomUUID(), txid: 1n },
        });
        await tx.ledgerEntry.createMany({
          data: [
            { journalId, accountId: a, debitMinor: 7n },
            { journalId, accountId: b, creditMinor: 7n },
          ],
        });
      });
      const j = await prisma.ledgerJournal.findUniqueOrThrow({ where: { id: journalId } });
      expect(j.txid).toBeGreaterThan(1n);
    });

    it('allows entries after a savepoint of the same transaction', async () => {
      const a = await accountId('gateway_clearing');
      const b = await accountId('tax_payable');
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SAVEPOINT s1');
        const j = await rawJournal(tx);
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT s1');
        await tx.ledgerEntry.createMany({
          data: [
            { journalId: j.id, accountId: a, debitMinor: 7n },
            { journalId: j.id, accountId: b, creditMinor: 7n },
          ],
        });
      });
    });

    it('refuses another currency and an owner that does not fit', async () => {
      await expect(
        prisma.ledgerAccount.create({
          data: {
            code: `itest:${randomUUID()}`,
            type: 'asset',
            ownerType: 'platform',
            currency: 'EUR',
          },
        }),
      ).rejects.toThrow(/currency_check/);
      await expect(
        prisma.ledgerAccount.create({
          data: { code: `itest:${randomUUID()}`, type: 'asset', ownerType: 'seller' },
        }),
      ).rejects.toThrow(/owner_check/);
      await expect(
        prisma.ledgerJournal.create({
          data: { type: 'sale', refType: 'itest', refId: randomUUID(), currency: 'EUR' },
        }),
      ).rejects.toThrow(/currency_check/);
    });

    it('the whole ledger balances', async () => {
      const sums = await prisma.ledgerEntry.aggregate({
        _sum: { debitMinor: true, creditMinor: true },
      });
      expect(sums._sum.debitMinor).toBe(sums._sum.creditMinor);
    });
  });
});
