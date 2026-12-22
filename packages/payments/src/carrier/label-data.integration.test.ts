import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { Prisma, getPrismaClient } from '@shopnetic/db';
import { ledgerAccounts } from '../ledger/accounts.js';
import { accountBalance, postJournal } from '../ledger/ledger.js';
import { mayUseDatabase } from '../scratch-database.js';

/** plan/50 SH4a step 2: the label table, its rules in the database, the limit and the accounts. */
const hasDb = mayUseDatabase();
const prisma = getPrismaClient();
/** Every label this file makes; ids start as randomUUID() so a cleanup never deletes all rows. */
const made: string[] = [randomUUID()];

function label(over: Partial<Prisma.ShippingLabelUncheckedCreateInput> = {}) {
  const id = randomUUID();
  made.push(id);
  return {
    id,
    parcelId: randomUUID(),
    subOrderId: randomUUID(),
    sellerId: randomUUID(),
    provider: 'fake',
    rateRef: `rate_${id}`,
    carrier: 'USPS',
    service: 'Ground Advantage',
    costMinor: 677n,
    weightG: 800,
    lengthMm: 250,
    widthMm: 150,
    heightMm: 100,
    ...over,
  } satisfies Prisma.ShippingLabelUncheckedCreateInput;
}

afterAll(async () => {
  if (hasDb) await prisma.shippingLabel.deleteMany({ where: { id: { in: made } } });
});

describe.skipIf(!hasDb)('shipping.label data (SH-T35, SH-T36, SH-T41)', () => {
  it('allows one open label per box: pending, buying and bought count, the others do not', async () => {
    const first = await prisma.shippingLabel.create({ data: label() });
    const parcelId = first.parcelId ?? '';
    await expect(prisma.shippingLabel.create({ data: label({ parcelId }) })).rejects.toThrow(
      /label_one_open_per_parcel_key|Unique constraint/,
    );
    await prisma.shippingLabel.update({ where: { id: first.id }, data: { status: 'buying' } });
    await expect(
      prisma.shippingLabel.create({
        data: label({
          parcelId,
          status: 'bought',
          transactionRef: randomUUID(),
          boughtAt: new Date(),
        }),
      }),
    ).rejects.toThrow(/label_one_open_per_parcel_key|Unique constraint/);
    await prisma.shippingLabel.update({ where: { id: first.id }, data: { status: 'failed' } });
    const second = await prisma.shippingLabel.create({ data: label({ parcelId }) });
    await prisma.shippingLabel.update({
      where: { id: second.id },
      data: { status: 'void_pending', transactionRef: randomUUID(), boughtAt: new Date() },
    });
    const third = await prisma.shippingLabel.create({ data: label({ parcelId }) });
    expect(third.status).toBe('pending');
    expect(
      await prisma.shippingLabel.count({
        where: { parcelId, status: { in: ['pending', 'buying', 'bought'] } },
      }),
    ).toBe(1);
  });

  it('refuses weights and sizes outside the limits', async () => {
    for (const [over, check] of [
      [{ weightG: 0 }, 'label_weight_check'],
      [{ weightG: 68_001 }, 'label_weight_check'],
      [{ lengthMm: 9 }, 'label_size_check'],
      [{ heightMm: 2_741 }, 'label_size_check'],
      [{ costMinor: -1n }, 'label_amounts_check'],
    ] as const) {
      await expect(prisma.shippingLabel.create({ data: label(over) })).rejects.toThrow(check);
    }
    const edge = await prisma.shippingLabel.create({
      data: label({
        weightG: 68_000,
        lengthMm: 10,
        widthMm: 2_740,
        heightMm: 2_740,
        costMinor: 0n,
      }),
    });
    expect(edge.weightG).toBe(68_000);
  });

  it('needs a box for an outbound label, and a label id once bought', async () => {
    await expect(prisma.shippingLabel.create({ data: label({ parcelId: null }) })).rejects.toThrow(
      'label_outbound_parcel_check',
    );
    const ret = await prisma.shippingLabel.create({
      // plan/50 SH6: a return label belongs to a return (`label_return_check`).
      data: label({ kind: 'return', parcelId: null, returnId: randomUUID() }),
    });
    expect(ret.kind).toBe('return');
    await expect(
      prisma.shippingLabel.create({ data: label({ status: 'bought' }) }),
    ).rejects.toThrow('label_bought_check');
  });

  it('keeps a provider label id once', async () => {
    const transactionRef = `tx_${randomUUID()}`;
    await prisma.shippingLabel.create({
      data: label({ status: 'bought', transactionRef, boughtAt: new Date() }),
    });
    await expect(
      prisma.shippingLabel.create({
        data: label({ status: 'bought', transactionRef, boughtAt: new Date() }),
      }),
    ).rejects.toThrow(/label_provider_transaction_key|Unique constraint/);
    const other = await prisma.shippingLabel.create({
      data: label({ provider: 'shippo', status: 'bought', transactionRef, boughtAt: new Date() }),
    });
    expect(other.provider).toBe('shippo');
  });
});

describe.skipIf(!hasDb)('carrier limit and ledger (SH-T43, SH-T50)', () => {
  it('starts with a label limit of $50.00', async () => {
    const row = await prisma.platformShipping.findUnique({ where: { id: 1 } });
    expect(row?.labelMaxMinor).toBe(5000n);
  });

  it('has the three carrier accounts with their types', async () => {
    const accounts = await prisma.ledgerAccount.findMany({
      where: {
        code: { in: ['carrier_cost_expense', 'carrier_payable', 'carrier_paid_clearing'] },
      },
      orderBy: { code: 'asc' },
      select: { code: true, type: true, ownerType: true },
    });
    expect(accounts).toEqual([
      { code: 'carrier_cost_expense', type: 'expense', ownerType: 'platform' },
      { code: 'carrier_paid_clearing', type: 'asset', ownerType: 'platform' },
      { code: 'carrier_payable', type: 'liability', ownerType: 'platform' },
    ]);
  });

  it('books a carrier journal type that balances', async () => {
    const read = () =>
      prisma.$transaction(async (tx) => ({
        expense: await accountBalance(tx, ledgerAccounts.carrierCostExpense.code),
        payable: await accountBalance(tx, ledgerAccounts.carrierPayable.code),
      }));
    const before = await read();
    await prisma.$transaction((tx) =>
      postJournal(tx, {
        type: 'carrier_label',
        refType: 'itest',
        refId: randomUUID(),
        lines: [
          { account: ledgerAccounts.carrierCostExpense, debitMinor: 677n, creditMinor: 0n },
          { account: ledgerAccounts.carrierPayable, debitMinor: 0n, creditMinor: 677n },
        ],
      }),
    );
    const after = await read();
    expect(after.expense.debitMinor - before.expense.debitMinor).toBe(677n);
    expect(after.payable.creditMinor - before.payable.creditMinor).toBe(677n);
  });
});
