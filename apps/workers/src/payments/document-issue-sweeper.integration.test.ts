import { randomUUID } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { documentPdf } from '@shopnetic/documents';
import { documentMessages } from '@shopnetic/i18n';
import { DOCUMENT_NOT_ISSUED, issueDocument } from '@shopnetic/payments';
import {
  DOCUMENT_ISSUE_ATTEMPTS,
  documentIssueJobId,
  processDocumentIssueJob,
  sweepDocumentIssues,
  type DocumentIssueQueue,
} from './document-issue-sweeper.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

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
  return chunks.join('').replace(/\s+/g, '');
}

describe.skipIf(!runDb)(
  'Document issue sweep and PDF rendering (plan/46 INV2a, integration)',
  () => {
    const prisma = getPrismaClient();
    const logger = { info: vi.fn(), warn: vi.fn() };

    async function capturedParcel(capturedAt: Date, totalMinor = 2023n): Promise<string> {
      const sellerId = randomUUID();
      const accountId = randomUUID();
      await prisma.account.create({
        data: {
          id: accountId,
          email: `s-${accountId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
        },
      });
      await prisma.seller.create({
        data: {
          id: sellerId,
          accountId,
          legalName: 'Sol Enterprises 113 LLC',
          country: 'US',
          status: 'approved',
          shop: { create: { slug: `s-${accountId.slice(0, 8)}`, displayName: 'Sol Shop' } },
        },
      });

      const order = await prisma.order.create({
        data: {
          orderNumber: `SN-SW-${randomUUID().slice(0, 12)}`,
          accountId: randomUUID(),
          checkoutSessionId: randomUUID(),
          idempotencyKey: randomUUID(),
          paymentMethodType: 'card',
          itemsSubtotalMinor: 1403n,
          shippingTotalMinor: 499n,
          taxTotalMinor: 121n,
          grandTotalMinor: totalMinor,
          shippingAddress: {
            fullName: 'Jane Buyer',
            line1: '123 Market St',
            city: 'San Francisco',
            state: 'CA',
            postalCode: '94105',
            country: 'US',
          },
          subOrders: {
            create: {
              sellerId,
              sellerNameSnapshot: 'Sol Shop',
              status: 'picked_up',
              itemsSubtotalMinor: 1403n,
              shippingMinor: 499n,
              taxMinor: 121n,
              totalMinor,
              lines: {
                create: {
                  offerId: randomUUID(),
                  variantId: randomUUID(),
                  productId: randomUUID(),
                  titleSnapshot: { en: 'Classic Cotton Tee' },
                  qty: 1,
                  unitPriceMinor: 1403n,
                  lineTotalMinor: 1403n,
                  taxMinor: 121n,
                  taxCode: 'txcd_99999999',
                },
              },
            },
          },
        },
        include: { subOrders: true },
      });
      const subId = order.subOrders[0]!.id;
      const auth = await prisma.paymentAuthorization.create({
        data: {
          subOrderId: subId,
          provider: 'fake',
          providerRef: `auth_${randomUUID()}`,
          amountMinor: totalMinor,
          status: 'captured',
        },
      });
      await prisma.paymentCapture.create({
        data: {
          subOrderId: subId,
          authorizationId: auth.id,
          amountMinor: totalMinor,
          idempotencyKey: `cap:${subId}:1`,
          status: 'succeeded',
          succeededAt: capturedAt,
        },
      });
      return subId;
    }

    function fakeQueue(
      existing: Map<
        string,
        { attemptsMade: number; failed: boolean; finishedOn: number; removed?: boolean }
      > = new Map(),
    ) {
      const added: {
        data: Parameters<DocumentIssueQueue['add']>[1];
        opts: Parameters<DocumentIssueQueue['add']>[2];
      }[] = [];
      const queue: DocumentIssueQueue = {
        getJob: async (id) => {
          const j = existing.get(id);
          if (!j || j.removed) return undefined;
          return {
            attemptsMade: j.attemptsMade,
            finishedOn: j.finishedOn,
            isFailed: async () => j.failed,
            remove: async () => {
              j.removed = true;
            },
          };
        },
        add: async (_name, data, opts) => {
          added.push({ data, opts });
          return undefined;
        },
      };
      return { queue, added, existing };
    }

    it('queues candidates, raises document_not_issued after 1 h once, resolves on PDF store, and re-adds old failed jobs', async () => {
      const now = new Date('2000-01-02T14:00:00.000Z');
      const oldSub = await capturedParcel(new Date(now.getTime() - 2 * 60 * 60_000));
      const freshSub = await capturedParcel(new Date(now.getTime() - 10 * 60_000));

      const existing = new Map<
        string,
        { attemptsMade: number; failed: boolean; finishedOn: number; removed?: boolean }
      >([
        [
          documentIssueJobId({ kind: 'invoice', subOrderId: oldSub }),
          { attemptsMade: 5, failed: true, finishedOn: now.getTime() - 61 * 60_000 },
        ],
        [
          documentIssueJobId({ kind: 'invoice', subOrderId: freshSub }),
          { attemptsMade: 5, failed: true, finishedOn: now.getTime() - 5 * 60_000 },
        ],
      ]);
      const { queue, added } = fakeQueue(existing);

      await sweepDocumentIssues({ prisma, queue, logger, now });

      expect(
        existing.get(documentIssueJobId({ kind: 'invoice', subOrderId: oldSub }))?.removed,
      ).toBe(true);
      expect(
        existing.get(documentIssueJobId({ kind: 'invoice', subOrderId: freshSub }))?.removed,
      ).toBeUndefined();
      expect(
        added.some(
          (a) =>
            a.opts.jobId === `doc-invoice-${oldSub}` && a.opts.attempts === DOCUMENT_ISSUE_ATTEMPTS,
        ),
      ).toBe(true);
      expect(added.some((a) => a.opts.jobId === `doc-invoice-${freshSub}`)).toBe(true);

      // Fresh parcel has no issue; old parcel has 1 issue
      expect(
        await prisma.reconciliationIssue.count({
          where: { ourRef: freshSub, kind: 'document_not_issued' },
        }),
      ).toBe(0);
      const issues = await prisma.reconciliationIssue.findMany({
        where: { ourRef: oldSub, kind: 'document_not_issued' },
      });
      expect(issues).toHaveLength(1);
      expect(issues[0]?.note).toContain(DOCUMENT_NOT_ISSUED);

      // Repeat sweep -> still 1 issue
      await sweepDocumentIssues({ prisma, queue: fakeQueue().queue, logger, now });
      expect(
        await prisma.reconciliationIssue.count({
          where: { ourRef: oldSub, kind: 'document_not_issued' },
        }),
      ).toBe(1);

      // Issue the PDF and check that the PDF text contains number, seller legal name, and facilitator line,
      // AND the open document_not_issued issue is resolved with "issued <number>".
      const stored = new Map<string, Buffer>();
      const res = await issueDocument(
        {
          prisma,
          store: {
            saveFile: async (key, data) => {
              stored.set(key, data);
              return true;
            },
          },
          renderPdf: (s) => documentPdf(s, documentMessages.en),
          platform: {
            legalName: 'Shopnetic Marketplace Inc.',
            address: '1200 Market St, Suite 400, Wilmington, DE 19801, US',
          },
          logger,
          now: () => now,
        },
        { kind: 'invoice', subOrderId: oldSub },
      );
      expect(res.status).toBe('issued');
      if (res.status !== 'issued') return;

      const pdfBuf = stored.get(res.pdfKey);
      expect(pdfBuf).toBeDefined();
      const text = extractPdfText(pdfBuf!);
      expect(text).toContain(res.number.replace(/\s+/g, ''));
      expect(text).toContain('SolEnterprises113LLC');
      expect(text).toContain('ShopneticMarketplaceInc.asmarketplacefacilitator');

      const resolvedIssue = await prisma.reconciliationIssue.findFirstOrThrow({
        where: { ourRef: oldSub, kind: 'document_not_issued' },
      });
      expect(resolvedIssue.resolvedAt).not.toBeNull();
      expect(resolvedIssue.note).toContain(`issued ${res.number}`);
    });

    it('backlog candidate due 3 days ago with no previous job raises 0 issues; raises once after attemptsMade=1', async () => {
      const now = new Date('1999-01-05T12:00:00.000Z');
      const backlogSub = await capturedParcel(new Date(now.getTime() - 3 * 24 * 60 * 60_000));
      const jobId = documentIssueJobId({ kind: 'invoice', subOrderId: backlogSub });

      // First sweep: no previous job -> queued, 0 issues raised
      const first = fakeQueue();
      await sweepDocumentIssues({ prisma, queue: first.queue, logger, now });
      expect(first.added.some((a) => a.opts.jobId === jobId)).toBe(true);
      expect(
        await prisma.reconciliationIssue.count({
          where: { ourRef: backlogSub, kind: 'document_not_issued' },
        }),
      ).toBe(0);

      // Second sweep: job has run once (attemptsMade: 1, not failed) -> 1 issue raised
      const existing = new Map([[jobId, { attemptsMade: 1, failed: false, finishedOn: 0 }]]);
      await sweepDocumentIssues({ prisma, queue: fakeQueue(existing).queue, logger, now });
      expect(
        await prisma.reconciliationIssue.count({
          where: { ourRef: backlogSub, kind: 'document_not_issued' },
        }),
      ).toBe(1);

      // Third sweep -> still 1 issue (no duplicate)
      await sweepDocumentIssues({ prisma, queue: fakeQueue(existing).queue, logger, now });
      expect(
        await prisma.reconciliationIssue.count({
          where: { ourRef: backlogSub, kind: 'document_not_issued' },
        }),
      ).toBe(1);
    });

    it('reads the last 7 days each minute and everything at night (RV-141)', async () => {
      const day = new Date('1998-01-20T12:00:00.000Z');
      const old = await capturedParcel(new Date(day.getTime() - 8 * 86_400_000));
      const recent = await capturedParcel(new Date(day.getTime() - 6 * 86_400_000));
      const queuedAt = async (now: Date) => {
        const { queue, added } = fakeQueue();
        await sweepDocumentIssues({ prisma, queue, logger, now });
        return [old, recent].map((id) => added.some((a) => a.opts.jobId === `doc-invoice-${id}`));
      };
      expect(await queuedAt(day)).toEqual([false, true]);
      expect(await queuedAt(new Date('1998-01-21T03:20:30.000Z'))).toEqual([true, true]);
    });

    it('candidate due 2 h ago with waiting job (attemptsMade 0) raises 0 issues', async () => {
      const now = new Date('1999-01-05T12:00:00.000Z');
      const waitingSub = await capturedParcel(new Date(now.getTime() - 2 * 60 * 60_000));
      const jobId = documentIssueJobId({ kind: 'invoice', subOrderId: waitingSub });
      const existing = new Map([[jobId, { attemptsMade: 0, failed: false, finishedOn: 0 }]]);

      await sweepDocumentIssues({ prisma, queue: fakeQueue(existing).queue, logger, now });
      expect(
        await prisma.reconciliationIssue.count({
          where: { ourRef: waitingSub, kind: 'document_not_issued' },
        }),
      ).toBe(0);
    });

    it('processDocumentIssueJob wraps DocumentAmountMismatchError in UnrecoverableError', async () => {
      const subId = await capturedParcel(new Date('2026-12-09T10:00:00.000Z'));
      const auth = await prisma.paymentAuthorization.findUniqueOrThrow({
        where: { subOrderId: subId },
      });
      const refund = await prisma.paymentRefund.create({
        data: {
          subOrderId: subId,
          authorizationId: auth.id,
          amountMinor: 123n,
          reason: 'full',
          idempotencyKey: `unrec:${subId}`,
          status: 'succeeded',
          succeededAt: new Date(),
        },
      });

      const processor = processDocumentIssueJob({
        prisma,
        store: { saveFile: async () => true },
        renderPdf: (s) => documentPdf(s, documentMessages.en),
        platform: {
          legalName: 'Shopnetic Marketplace Inc.',
          address: '1200 Market St, Suite 400, Wilmington, DE 19801, US',
        },
        logger,
      });
      await expect(
        processor({ data: { kind: 'credit_note', refundId: refund.id } }),
      ).rejects.toBeInstanceOf(UnrecoverableError);
    });
  },
);
