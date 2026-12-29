import { randomUUID } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { OrderDocumentsService } from './order-documents.service.js';

/** The shop's owner, found by owning the shop. */
const asActor = (accountId: string): Actor => ({ accountId, plane: 'marketplace', grants: [] });

function extractPdfText(pdf: Buffer): string {
  const latin = pdf.toString('latin1');
  const chunks: string[] = [];
  for (const match of latin.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    const raw = Buffer.from(match[1] ?? '', 'latin1');
    try {
      const inflated = inflateSync(raw).toString('latin1');
      for (const hex of inflated.matchAll(/<([0-9a-f]+)>/g)) {
        chunks.push(Buffer.from(hex[1] ?? '', 'hex').toString('latin1'));
      }
    } catch {
      for (const hex of (match[1] ?? '').matchAll(/<([0-9a-f]+)>/g)) {
        chunks.push(Buffer.from(hex[1] ?? '', 'hex').toString('latin1'));
      }
    }
  }
  return chunks.join('');
}

describe('OrderDocumentsService (plan/46 INV3)', () => {
  const SUB_UNPAID = randomUUID();
  const SUB_PAID_NO_DOC = randomUUID();
  const SUB_DOC_NO_PDF = randomUUID();
  const SUB_ISSUED = randomUUID();
  const INV_ID = randomUUID();
  const CN_ID = randomUUID();

  function makeService(overrides: Record<string, unknown> = {}) {
    const createViewUrl = vi.fn(
      async (key: string, ttl: number, name?: string) =>
        `https://cdn.test/${key}?ttl=${ttl}&name=${encodeURIComponent(name ?? '')}`,
    );
    const prisma = {
      document: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      paymentCapture: { findMany: vi.fn().mockResolvedValue([]) },
      cashCollection: { findMany: vi.fn().mockResolvedValue([]) },
      ledgerJournal: { findMany: vi.fn().mockResolvedValue([]) },
      order: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      seller: { findUnique: vi.fn().mockResolvedValue(null) },
      subOrder: { findFirst: vi.fn().mockResolvedValue(null) },
      ...overrides,
    } as never;
    const storage = { createViewUrl } as never;
    return { service: new OrderDocumentsService(prisma, storage), prisma, createViewUrl };
  }

  it('loadForParcels returns none / preparing / issued and sorts invoice before credit notes', async () => {
    const { service } = makeService({
      document: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: CN_ID,
            kind: 'credit_note',
            number: 'SN-CN-2026-000001',
            subOrderId: SUB_ISSUED,
            pdfKey: 'documents/credit-notes/2026/SN-CN-2026-000001.pdf',
            issuedAt: new Date('2026-12-09T09:00:00.000Z'),
          },
          {
            id: INV_ID,
            kind: 'invoice',
            number: 'SN-INV-2026-000002',
            subOrderId: SUB_ISSUED,
            pdfKey: 'documents/invoices/2026/SN-INV-2026-000002.pdf',
            issuedAt: new Date('2026-12-09T10:00:00.000Z'),
          },
          {
            id: randomUUID(),
            kind: 'invoice',
            number: 'SN-INV-2026-000003',
            subOrderId: SUB_DOC_NO_PDF,
            pdfKey: null,
            issuedAt: new Date('2026-12-09T10:00:00.000Z'),
          },
        ]),
      },
      paymentCapture: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ subOrderId: SUB_PAID_NO_DOC }, { subOrderId: SUB_ISSUED }]),
      },
      cashCollection: {
        findMany: vi.fn().mockResolvedValue([{ subOrderId: SUB_DOC_NO_PDF }]),
      },
    });

    const map = await service.loadForParcels([
      SUB_UNPAID,
      SUB_PAID_NO_DOC,
      SUB_DOC_NO_PDF,
      SUB_ISSUED,
    ]);
    expect(map.get(SUB_UNPAID)).toEqual({ documents: [], documentStatus: 'none' });
    expect(map.get(SUB_PAID_NO_DOC)).toEqual({ documents: [], documentStatus: 'preparing' });
    expect(map.get(SUB_DOC_NO_PDF)?.documentStatus).toBe('preparing');
    expect(map.get(SUB_DOC_NO_PDF)?.documents[0]?.ready).toBe(false);
    expect(map.get(SUB_ISSUED)?.documentStatus).toBe('issued');
    expect(map.get(SUB_ISSUED)?.documents.map((d) => d.kind)).toEqual(['invoice', 'credit_note']);
  });

  it('download enforces ownership, returns 409 when pdfKey is null, and calls createViewUrl with <number>.pdf', async () => {
    const buyerAccountId = randomUUID();
    const otherBuyerId = randomUUID();
    const sellerAccountId = randomUUID();
    const sellerId = randomUUID();
    const orderId = randomUUID();

    const { service, createViewUrl } = makeService({
      order: {
        findFirst: vi
          .fn()
          .mockImplementation(async ({ where }: { where: { accountId: string } }) =>
            where.accountId === buyerAccountId ? { subOrders: [{ id: SUB_ISSUED }] } : null,
          ),
        findUnique: vi.fn().mockResolvedValue({ subOrders: [{ id: SUB_ISSUED }] }),
      },
      seller: {
        findUnique: vi
          .fn()
          .mockImplementation(async ({ where }: { where: { accountId: string } }) =>
            where.accountId === sellerAccountId ? { id: sellerId } : null,
          ),
      },
      subOrder: {
        findFirst: vi
          .fn()
          .mockImplementation(async ({ where }: { where: { sellerId: string } }) =>
            where.sellerId === sellerId ? { id: SUB_ISSUED } : null,
          ),
      },
      document: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === INV_ID) {
            return {
              id: INV_ID,
              subOrderId: SUB_ISSUED,
              number: 'SN-INV-2026-000042',
              pdfKey: 'documents/invoices/2026/SN-INV-2026-000042.pdf',
            };
          }
          if (where.id === CN_ID) {
            return {
              id: CN_ID,
              subOrderId: SUB_ISSUED,
              number: 'SN-CN-2026-000007',
              pdfKey: null,
            };
          }
          return null;
        }),
      },
    });

    // Buyer success
    const res = await service.downloadForBuyer(buyerAccountId, 'SN-ORD-1', INV_ID);
    expect(createViewUrl).toHaveBeenCalledWith(
      'documents/invoices/2026/SN-INV-2026-000042.pdf',
      300,
      'SN-INV-2026-000042.pdf',
    );
    expect(res.url).toContain('SN-INV-2026-000042.pdf');

    // Other buyer -> 404
    await expect(service.downloadForBuyer(otherBuyerId, 'SN-ORD-1', INV_ID)).rejects.toMatchObject({
      status: 404,
      code: 'DOCUMENT_NOT_FOUND',
    });

    // Other seller -> 404
    await expect(
      service.downloadForSeller(asActor(randomUUID()), SUB_ISSUED, INV_ID),
    ).rejects.toMatchObject({
      status: 404,
      code: 'DOCUMENT_NOT_FOUND',
    });

    // Seller success
    await expect(
      service.downloadForSeller(asActor(sellerAccountId), SUB_ISSUED, INV_ID),
    ).resolves.toEqual(res);

    // Admin any
    await expect(service.downloadForAdmin(orderId, INV_ID)).resolves.toEqual(res);

    // Not ready -> 409
    await expect(service.downloadForAdmin(orderId, CN_ID)).rejects.toMatchObject({
      status: 409,
      code: 'DOCUMENT_NOT_READY',
    });
  });

  it('packingSlip allows confirmed+, refuses pending/cancelled with 409, and omits prices ($)', async () => {
    const sellerAccountId = randomUUID();
    const sellerId = randomUUID();
    const baseSub = {
      id: SUB_ISSUED,
      sellerNameSnapshot: 'Acme Shop',
      order: {
        orderNumber: 'SN-261209-SLIP',
        placedAt: new Date('2026-12-09T09:00:00.000Z'),
        shippingAddress: {
          fullName: 'Jane Buyer',
          line1: '123 Market St',
          city: 'San Francisco',
          state: 'CA',
          postalCode: '94105',
          country: 'US',
        },
      },
      lines: [{ titleSnapshot: { en: 'Classic Cotton Tee' }, qty: 2 }],
    };

    let status = 'confirmed';
    const box = {
      id: randomUUID(),
      boxNo: 1,
      status: 'waiting',
      parcelCode: null,
      lines: [{ qty: 2, orderLine: { titleSnapshot: { en: 'Classic Cotton Tee' } } }],
    };
    let parcels: Record<string, unknown>[] = [box];
    const { service } = makeService({
      seller: { findUnique: vi.fn().mockResolvedValue({ id: sellerId }) },
      subOrder: {
        findFirst: vi.fn().mockImplementation(async () => ({ ...baseSub, status, parcels })),
      },
    });

    const unpacked = await service.packingSlipForSeller(asActor(sellerAccountId), SUB_ISSUED);
    expect(unpacked.filename).toBe('packing-slip-SN-261209-SLIP.pdf');
    expect(unpacked.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const unpackedText = extractPdfText(unpacked.pdf);
    expect(unpackedText).toContain('SN-261209-SLIP');
    expect(unpackedText).not.toContain('Parcel code');
    expect(unpackedText).not.toContain(SUB_ISSUED.slice(0, 8).toUpperCase());

    status = 'packed';
    parcels = [{ ...box, status: 'packed', parcelCode: 'PK-987654' }];
    const { pdf, filename } = await service.packingSlipForSeller(
      asActor(sellerAccountId),
      SUB_ISSUED,
    );
    expect(filename).toBe('packing-slip-PK-987654.pdf');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = extractPdfText(pdf);
    expect(text).toContain('PK-987654');
    expect(text).toContain('Classic Cotton Tee');
    expect(text).not.toContain('$');

    // plan/50 SH2: with a box, only what is in it; a box of another order is not found.
    const mug = {
      ...box,
      id: randomUUID(),
      boxNo: 2,
      lines: [{ qty: 1, orderLine: { titleSnapshot: { en: 'Blue Mug' } } }],
    };
    parcels = [{ ...box, status: 'packed', parcelCode: 'PK-987654' }, mug];
    const slipOfTwo = await service.packingSlipForSeller(
      asActor(sellerAccountId),
      SUB_ISSUED,
      mug.id,
    );
    expect(extractPdfText(slipOfTwo.pdf)).toContain('Blue Mug');
    expect(extractPdfText(slipOfTwo.pdf)).not.toContain('Classic Cotton Tee');
    await expect(
      service.packingSlipForSeller(asActor(sellerAccountId), SUB_ISSUED, randomUUID()),
    ).rejects.toMatchObject({ status: 404, code: 'PARCEL_NOT_FOUND' });

    status = 'cancelled';
    await expect(service.packingSlipForAdmin(randomUUID(), SUB_ISSUED)).rejects.toMatchObject({
      status: 409,
      code: 'PACKING_SLIP_NOT_AVAILABLE',
    });

    status = 'pending';
    await expect(
      service.packingSlipForSeller(asActor(sellerAccountId), SUB_ISSUED),
    ).rejects.toMatchObject({
      status: 409,
      code: 'PACKING_SLIP_NOT_AVAILABLE',
    });
  });
});
