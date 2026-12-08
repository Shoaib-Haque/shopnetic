import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { runSellerStatements, type StatementFileStore } from './seller-statements.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

const logger = { info: vi.fn(), warn: vi.fn() };

function memoryStore(failOn?: RegExp) {
  const files = new Map<string, { data: Buffer; type: string | undefined }>();
  const store: StatementFileStore = {
    async saveFile(key, data, contentType) {
      if (failOn?.test(key)) return false;
      files.set(key, { data, type: contentType });
      return true;
    },
  };
  return { files, store };
}

describe.skipIf(!runDb)('runSellerStatements (plan/45 P5, integration)', () => {
  const prisma = getPrismaClient();
  const monthStart = new Date('2025-01-01T00:00:00Z');

  async function seller() {
    const stamp = randomUUID().slice(0, 8);
    const account = await prisma.account.create({
      data: { email: `p5w-${stamp}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const s = await prisma.seller.create({
      data: { accountId: account.id, legalName: `P5W ${stamp}`, country: 'US', status: 'approved' },
    });
    return s.id;
  }

  it('writes the PDF and CSV and one row; running the month again replaces them', async () => {
    const id = await seller();
    const { files, store } = memoryStore();
    const first = await runSellerStatements({
      prisma,
      store,
      logger,
      monthStart,
      sellerIds: [id, randomUUID()],
      now: new Date('2025-02-01T04:00:00Z'),
    });
    expect(first).toEqual({ month: '2025-01', sellers: 2, written: 1, failed: 0 });
    const pdf = files.get(`statements/${id}/2025-01.pdf`);
    expect(pdf?.data.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf?.type).toBe('application/pdf');
    expect(files.get(`statements/${id}/2025-01.csv`)?.data.toString('utf8')).toContain('"Opening"');

    const row = await prisma.sellerStatement.findUniqueOrThrow({
      where: { sellerId_month: { sellerId: id, month: monthStart } },
    });
    expect(row.pdfKey).toBe(`statements/${id}/2025-01.pdf`);

    await runSellerStatements({
      prisma,
      store,
      logger,
      monthStart,
      sellerIds: [id],
      now: new Date('2025-02-02T04:00:00Z'),
    });
    const rows = await prisma.sellerStatement.findMany({ where: { sellerId: id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(row.id);
    expect(rows[0]?.updatedAt.toISOString()).toBe('2025-02-02T04:00:00.000Z');
  });

  it('a seller whose files cannot be saved is counted as failed and gets no row; others go on', async () => {
    const bad = await seller();
    const good = await seller();
    const { store } = memoryStore(new RegExp(bad));
    const res = await runSellerStatements({
      prisma,
      store,
      logger,
      monthStart,
      sellerIds: [bad, good],
      now: new Date('2025-02-01T04:00:00Z'),
    });
    expect(res).toMatchObject({ written: 1, failed: 1 });
    expect(await prisma.sellerStatement.count({ where: { sellerId: bad } })).toBe(0);
    expect(await prisma.sellerStatement.count({ where: { sellerId: good } })).toBe(1);
  });

  it('refuses a month that is not over', async () => {
    await expect(
      runSellerStatements({
        prisma,
        store: memoryStore().store,
        logger,
        monthStart: new Date('2025-02-01T00:00:00Z'),
        now: new Date('2025-02-20T00:00:00Z'),
      }),
    ).rejects.toThrow(/not over/);
  });
});
