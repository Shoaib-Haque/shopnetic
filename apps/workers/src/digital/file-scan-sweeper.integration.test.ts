import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import type { FileScanner } from './clamd.js';
import { sweepDigitalFileScans } from './file-scan-sweeper.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** plan/51 DG-P6, F4: the virus check of digital files. */
describe.skipIf(!hasDb)('digital file scan (integration)', () => {
  const prisma = getPrismaClient();

  async function offerWithFiles(names: string[], approved = true) {
    const tag = randomUUID();
    const account = await prisma.account.create({
      data: { email: `scan-${tag}@dg1.test`, plane: 'marketplace' },
    });
    const seller = await prisma.seller.create({
      data: { accountId: account.id, legalName: 'DG1 Scan', country: 'US', status: 'approved' },
    });
    const category = await prisma.category.create({
      data: { slug: `dg1-scan-${tag}`, nameI18n: { en: `DG1 ${tag}` } },
    });
    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        titleI18n: { en: 'Book' },
        slug: `dg1-${tag}`,
        kind: 'digital_file',
      },
    });
    const variant = await prisma.variant.create({
      data: { productId: product.id, comboSignature: 'default' },
    });
    const offer = await prisma.offer.create({
      data: {
        sellerId: seller.id,
        variantId: variant.id,
        priceMinor: 1000n,
        currency: 'USD',
        status: approved ? 'out_of_stock' : 'under_review',
        ...(approved ? { digitalApprovedAt: new Date(), digitalApprovedBy: account.id } : {}),
      },
    });
    const files = [];
    for (const name of names) {
      const id = randomUUID();
      files.push(
        await prisma.digitalFile.create({
          data: {
            id,
            offerId: offer.id,
            rootId: id,
            name,
            storageKey: `digital/${offer.id}/${id}-${name}`,
            mime: 'application/pdf',
            sizeBytes: 10n,
            sha256: 'a'.repeat(64),
            // Older than other tests' files, so this batch is picked first.
            createdAt: new Date('2000-01-01T00:00:00Z'),
          },
        }),
      );
    }
    return { account, seller, offer, files };
  }

  const byName: FileScanner = {
    scan: async (stream) => {
      let text = '';
      for await (const chunk of stream) text += String(chunk);
      return text.includes('virus')
        ? { verdict: 'infected', signature: 'Eicar-Test-Signature' }
        : { verdict: 'clean' };
    },
  };
  const contentOf = (key: string) => Promise.resolve(Readable.from([key]));

  it('marks clean and refused files, tells the seller and sells only when all are clean', async () => {
    const w = await offerWithFiles(['book.pdf', 'virus.pdf']);
    await sweepDigitalFileScans({ prisma, scanner: byName, openFile: contentOf, logger: quiet });
    const files = await prisma.digitalFile.findMany({ where: { offerId: w.offer.id } });
    expect(Object.fromEntries(files.map((f) => [f.name, f.scanStatus]))).toEqual({
      'book.pdf': 'clean',
      'virus.pdf': 'refused',
    });
    expect(files.every((f) => f.scannedAt !== null)).toBe(true);
    const notice = await prisma.sellerOutbox.findFirstOrThrow({
      where: { aggregateId: files.find((f) => f.name === 'virus.pdf')?.id ?? '' },
    });
    expect(notice.eventType).toBe('digital.file_refused');
    expect(notice.payload).toMatchObject({ accountId: w.account.id, fileName: 'virus.pdf' });
    // A refused file keeps the offer off sale until it is removed.
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: w.offer.id } })).status).toBe(
      'out_of_stock',
    );
  });

  it('makes an approved offer sellable once its only file is clean', async () => {
    const w = await offerWithFiles(['clean.pdf']);
    await sweepDigitalFileScans({ prisma, scanner: byName, openFile: contentOf, logger: quiet });
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: w.offer.id } })).status).toBe(
      'active',
    );
  });

  it('keeps files waiting without a scanner or while it is down (F4)', async () => {
    const w = await offerWithFiles(['later.pdf'], false);
    expect(
      await sweepDigitalFileScans({ prisma, scanner: null, openFile: contentOf, logger: quiet }),
    ).toMatchObject({ skipped: 'no_scanner' });
    const down: FileScanner = { scan: () => Promise.reject(new Error('connect ECONNREFUSED')) };
    expect(
      await sweepDigitalFileScans({ prisma, scanner: down, openFile: contentOf, logger: quiet }),
    ).toMatchObject({ skipped: 'scanner_down' });
    const file = await prisma.digitalFile.findFirstOrThrow({ where: { offerId: w.offer.id } });
    expect(file.scanStatus).toBe('waiting');
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: w.offer.id } })).status).toBe(
      'under_review',
    );
    // Clean it up for the other runs: these files are the oldest.
    await prisma.digitalFile.update({ where: { id: file.id }, data: { scanStatus: 'clean' } });
  });

  it('refuses a file missing in storage', async () => {
    const w = await offerWithFiles(['gone.pdf']);
    await sweepDigitalFileScans({
      prisma,
      scanner: byName,
      openFile: () => Promise.resolve(null),
      logger: quiet,
    });
    const file = await prisma.digitalFile.findFirstOrThrow({ where: { offerId: w.offer.id } });
    expect(file.scanStatus).toBe('refused');
  });

  it('one file whose shop is gone does not hold up the others', async () => {
    const lost = await offerWithFiles(['virus-lost.pdf']);
    await prisma.offer.update({
      where: { id: lost.offer.id },
      data: { sellerId: '0193a000-0000-7000-8000-00000000dead' },
    });
    const w = await offerWithFiles(['fine.pdf']);
    const error = vi.fn();
    await sweepDigitalFileScans({
      prisma,
      scanner: byName,
      openFile: contentOf,
      logger: { ...quiet, error },
    });
    const file = await prisma.digitalFile.findFirstOrThrow({ where: { offerId: w.offer.id } });
    expect(file.scanStatus).toBe('clean');
    expect(error).toHaveBeenCalled();
    await prisma.digitalFile.updateMany({
      where: { offerId: lost.offer.id },
      data: { scanStatus: 'clean' },
    });
  });
});
