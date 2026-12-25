import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@shopnetic/db';
import { AppError } from '../common/app-error.js';
import { SellerStatementsService } from './seller-statements.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

async function rejectsWith(p: Promise<unknown>, status: number) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
}

describe.skipIf(!hasDb)('SellerStatementsService (plan/45 P5 integration)', () => {
  let prisma: PrismaClient;
  const createViewUrl = vi.fn(
    async (key: string, seconds: number, name?: string) =>
      `http://files.test/${key}?s=${seconds}&name=${name ?? ''}`,
  );
  const readFileBuffer = vi.fn(async () =>
    Buffer.from('\uFEFF"Date","Amount"\r\n"2025-11-01",12.50\r\n'),
  );
  const saveFile = vi.fn(async (_key: string, _data: Buffer, _type?: string) => undefined);
  let service: SellerStatementsService;

  beforeAll(() => {
    prisma = new PrismaClient();
    service = new SellerStatementsService(
      prisma as never,
      { createViewUrl, readFileBuffer, saveFile } as never,
    );
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function statement(sellerId: string, month: string) {
    return prisma.sellerStatement.create({
      data: {
        sellerId,
        month: new Date(`${month}-01T00:00:00Z`),
        pdfKey: `statements/${sellerId}/${month}.pdf`,
        csvKey: `statements/${sellerId}/${month}.csv`,
      },
    });
  }

  it('lists newest month first; links only to the own statement (D2)', async () => {
    const mine = randomUUID();
    const other = randomUUID();
    await statement(mine, '2025-10');
    const nov = await statement(mine, '2025-11');
    const theirs = await statement(other, '2025-11');

    expect((await service.list(mine)).map((s) => s.month)).toEqual(['2025-11', '2025-10']);

    const now = new Date('2025-12-01T10:00:00Z');
    const dl = await service.download(nov.id, 'csv', { sellerId: mine, owner: 'seller' }, now);
    expect(createViewUrl).toHaveBeenLastCalledWith(
      `statements/${mine}/2025-11.csv`,
      60,
      'shopnetic-statement-2025-11.csv',
    );
    expect(dl.expiresAt).toBe('2025-12-01T10:01:00.000Z');

    await rejectsWith(service.download(theirs.id, 'pdf', { sellerId: mine, owner: 'seller' }), 403);
    await rejectsWith(service.download(theirs.id, 'pdf', { sellerId: mine, owner: 'admin' }), 404);
    await rejectsWith(
      service.download(randomUUID(), 'pdf', { sellerId: mine, owner: 'seller' }),
      404,
    );
    expect(createViewUrl).toHaveBeenCalledTimes(1);

    // plan/53 SD-T34: the workbook is made from the stored CSV on each download.
    await service.download(nov.id, 'xlsx', { sellerId: mine, owner: 'seller' }, now);
    expect(readFileBuffer).toHaveBeenCalledWith(`statements/${mine}/2025-11.csv`);
    expect(saveFile.mock.calls[0]![0]).toBe(`statements/${mine}/2025-11.xlsx`);
    expect(saveFile.mock.calls[0]![1].subarray(0, 2).toString()).toBe('PK');
    expect(createViewUrl).toHaveBeenLastCalledWith(
      `statements/${mine}/2025-11.xlsx`,
      60,
      'shopnetic-statement-2025-11.xlsx',
    );
  });
});
