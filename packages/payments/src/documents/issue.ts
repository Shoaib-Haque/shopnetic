import { randomUUID } from 'node:crypto';
import {
  documentSnapshotSchema,
  formatDocumentNumber,
  type DocumentKind,
  type DocumentSnapshot,
} from '@shopnetic/contracts';
import { Prisma, type PrismaClient } from '@shopnetic/db';
import { upsertReconciliationIssue } from '../reconciliation/issue-writer.js';
import {
  DocumentAmountMismatchError,
  buildCreditNoteSnapshot,
  buildInvoiceSnapshot,
  type PlatformLegalInfo,
} from './snapshot.js';
import { codSaleAt } from '../operations/paid-moment.js';
import { PAID_PARTS_CTE } from '../reports/paid-parts.js';

export const DOCUMENT_NOT_ISSUED = 'DOCUMENT_NOT_ISSUED';
/**
 * Document due for longer than this raises `document_not_issued` once its `document-issue` job
 * has already run at least once (INV-D8 / INV-T9).
 */
export const DOCUMENT_ISSUE_GRACE_MS = 60 * 60 * 1000;

export type DocumentTarget =
  | { kind: 'invoice'; subOrderId: string }
  | { kind: 'credit_note'; refundId: string };

export interface DocumentFileStore {
  saveFile(key: string, data: Buffer, contentType?: string): Promise<boolean>;
}

export interface DocumentIssueLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface DocumentIssueContext {
  prisma: PrismaClient;
  store: DocumentFileStore;
  renderPdf: (snapshot: DocumentSnapshot) => Promise<Buffer>;
  platform: PlatformLegalInfo;
  logger: DocumentIssueLogger;
  now?: () => Date;
  /** Test hook: runs inside the step 1 transaction right before snapshot parse/insert. */
  beforeSnapshot?: (kind: DocumentKind) => void;
}

export type IssueDocumentResult =
  | { status: 'not_due' }
  | { status: 'issued'; documentId: string; number: string; pdfKey: string; created: boolean };

interface DocumentRow {
  id: string;
  kind: DocumentKind;
  number: string;
  year: number;
  subOrderId: string;
  refundId: string | null;
  invoiceId: string | null;
  snapshot: unknown;
  pdfKey: string | null;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

function utcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function documentPdfKey(kind: DocumentKind, year: number, number: string): string {
  const folder = kind === 'invoice' ? 'invoices' : 'credit-notes';
  return `documents/${folder}/${year}/${number}.pdf`;
}

async function findExistingDocument(
  db: Pick<PrismaClient, 'document'>,
  target: DocumentTarget,
): Promise<DocumentRow | null> {
  return target.kind === 'invoice'
    ? db.document.findFirst({
        where: { kind: 'invoice', subOrderId: target.subOrderId },
      })
    : db.document.findFirst({
        where: { kind: 'credit_note', refundId: target.refundId },
      });
}

/**
 * Raises `document_not_issued` once per `(our_ref)` via the shared reconciliation writer
 * (no copy-pasted insert). Resolved issues are never reopened.
 */
export async function raiseDocumentIssue(
  prisma: PrismaClient,
  input: {
    ourRef: string;
    expectedMinor: bigint | null;
    actualMinor: bigint | null;
    note: string;
    now: Date;
  },
): Promise<boolean> {
  return upsertReconciliationIssue(
    prisma,
    {
      kind: 'document_not_issued',
      ourRef: input.ourRef,
      providerRef: null,
      expectedMinor: input.expectedMinor,
      actualMinor: input.actualMinor,
      currency: 'USD',
      note: input.note,
    },
    utcDay(input.now),
  );
}

/**
 * Resolves any open `document_not_issued` issue for `ourRef` once its PDF is stored (INV-T9).
 */
export async function resolveDocumentIssue(
  prisma: PrismaClient,
  ourRef: string,
  documentNumber: string,
  now: Date,
): Promise<number> {
  const open = await prisma.reconciliationIssue.findMany({
    where: { kind: 'document_not_issued', ourRef, resolvedAt: null },
    select: { id: true, note: true },
  });
  if (open.length === 0) return 0;
  for (const row of open) {
    const suffix = `issued ${documentNumber}`;
    const note = row.note ? `${row.note}; ${suffix}`.slice(0, 500) : suffix;
    await prisma.$executeRaw`
      UPDATE "payment"."reconciliation_issue"
      SET "resolved_at" = ${now},
          "note" = ${note},
          "updated_at" = date_trunc('milliseconds', now())
      WHERE "id" = ${row.id}::uuid AND "resolved_at" IS NULL
    `;
  }
  return open.length;
}

/**
 * Issues an invoice or credit note in two idempotent steps (plan/46 INV-T7, INV-T8):
 * 1. Transaction: reuse existing row or take the next gap-free sequence number (`document_sequence`),
 *    build and Zod-parse the snapshot, and insert `orders.document`. Parallel unique violations
 *    roll back (leaving no sequence gap) and reuse the winner's row.
 * 2. Outside the transaction: if `pdf_key` is null, render PDF bytes, upload to storage, set
 *    `pdf_key` (the only allowed update), and resolve any open `document_not_issued` issue.
 */
export async function issueDocument(
  ctx: DocumentIssueContext,
  target: DocumentTarget,
): Promise<IssueDocumentResult> {
  const now = ctx.now?.() ?? new Date();

  if (target.kind === 'credit_note') {
    const refund = await ctx.prisma.paymentRefund.findUnique({
      where: { id: target.refundId },
      select: { id: true, subOrderId: true, status: true },
    });
    if (!refund || refund.status !== 'succeeded') {
      return { status: 'not_due' };
    }
    const invoiceResult = await issueDocument(ctx, {
      kind: 'invoice',
      subOrderId: refund.subOrderId,
    });
    if (invoiceResult.status === 'not_due') {
      return { status: 'not_due' };
    }
  } else {
    const [capture, cash] = await Promise.all([
      ctx.prisma.paymentCapture.findUnique({
        where: { subOrderId: target.subOrderId },
        select: { status: true },
      }),
      ctx.prisma.cashCollection.findUnique({
        where: { subOrderId: target.subOrderId },
        select: { id: true },
      }),
    ]);
    if (
      capture?.status !== 'succeeded' &&
      !cash &&
      !(await codSaleAt(ctx.prisma, target.subOrderId))
    ) {
      return { status: 'not_due' };
    }
  }

  let created = false;
  let row = await findExistingDocument(ctx.prisma, target);

  if (!row) {
    try {
      row = await ctx.prisma.$transaction(async (tx) => {
        const existingInTx = await findExistingDocument(tx, target);
        if (existingInTx) return existingInTx;

        const year = now.getUTCFullYear();
        await tx.$executeRaw`
          INSERT INTO "orders"."document_sequence" ("kind", "year", "last_no")
          VALUES (${target.kind}::"orders"."DocumentKind", ${year}::smallint, 0)
          ON CONFLICT ("kind", "year") DO NOTHING
        `;
        const seqRows = await tx.$queryRaw<Array<{ last_no: number }>>`
          UPDATE "orders"."document_sequence"
          SET "last_no" = "last_no" + 1
          WHERE "kind" = ${target.kind}::"orders"."DocumentKind"
            AND "year" = ${year}::smallint
          RETURNING "last_no"
        `;
        const seq = seqRows[0]?.last_no;
        if (!seq) {
          throw new Error(`Could not allocate sequence number for ${target.kind} ${year}`);
        }
        const number = formatDocumentNumber(target.kind, year, seq);

        ctx.beforeSnapshot?.(target.kind);

        let subOrderId: string;
        let refundId: string | null = null;
        let invoiceId: string | null = null;
        let snapshot: DocumentSnapshot;

        if (target.kind === 'invoice') {
          subOrderId = target.subOrderId;
          snapshot = await buildInvoiceSnapshot(tx, target.subOrderId, number, now, ctx.platform);
        } else {
          const refund = await tx.paymentRefund.findUniqueOrThrow({
            where: { id: target.refundId },
            select: { id: true, subOrderId: true },
          });
          const invoiceRow = await tx.document.findFirstOrThrow({
            where: { kind: 'invoice', subOrderId: refund.subOrderId },
          });
          const invoiceSnapshot = documentSnapshotSchema.parse(invoiceRow.snapshot);
          subOrderId = refund.subOrderId;
          refundId = refund.id;
          invoiceId = invoiceRow.id;
          snapshot = await buildCreditNoteSnapshot(
            tx,
            refund.id,
            { number: invoiceRow.number, snapshot: invoiceSnapshot },
            number,
            now,
          );
        }

        const inserted = await tx.document.create({
          data: {
            id: randomUUID(),
            kind: target.kind,
            number,
            year,
            subOrderId,
            refundId,
            invoiceId,
            snapshot: snapshot as Prisma.InputJsonValue,
            issuedAt: now,
          },
        });
        created = true;
        return inserted;
      });
    } catch (err) {
      if (err instanceof DocumentAmountMismatchError) {
        await raiseDocumentIssue(ctx.prisma, {
          ourRef: err.refundId,
          expectedMinor: err.expectedMinor,
          actualMinor: err.actualMinor,
          note: `${DOCUMENT_NOT_ISSUED}: credit note amount mismatch (expected ${err.expectedMinor.toString()}, computed ${err.actualMinor.toString()})`,
          now,
        });
        throw err;
      }
      if (!isUniqueViolation(err)) throw err;
      const winner = await findExistingDocument(ctx.prisma, target);
      if (!winner) throw err;
      row = winner;
      created = false;
    }
  }

  let pdfKey = row.pdfKey;
  if (!pdfKey) {
    const snapshot = documentSnapshotSchema.parse(row.snapshot);
    const pdf = await ctx.renderPdf(snapshot);
    const key = documentPdfKey(row.kind, row.year, row.number);
    const saved = await ctx.store.saveFile(key, pdf, 'application/pdf');
    if (!saved) {
      throw new Error(`Could not store PDF for ${row.number}`);
    }
    await ctx.prisma.document.updateMany({
      where: { id: row.id, pdfKey: null },
      data: { pdfKey: key, updatedAt: now },
    });
    pdfKey = key;
    ctx.logger.info(
      { documentId: row.id, kind: row.kind, number: row.number, subOrderId: row.subOrderId },
      'document pdf stored',
    );
  }

  const ourRef = row.kind === 'invoice' ? row.subOrderId : (row.refundId ?? row.subOrderId);
  await resolveDocumentIssue(ctx.prisma, ourRef, row.number, now);

  return {
    status: 'issued',
    documentId: row.id,
    number: row.number,
    pdfKey,
    created,
  };
}

/**
 * `PAID_PARTS_CTE` for the parts paid from `since` on, each read by an index on its time. The
 * ledger has none, so the sale of a delivered COD part is found by the delivery that books it.
 */
function recentlyPaidCte(since: Date): Prisma.Sql {
  return Prisma.sql`
  paid_parts AS (
    SELECT x."sub_order_id", MIN(x."paid_at") AS "paid_at"
    FROM (
      SELECT "sub_order_id", "succeeded_at" AS "paid_at"
      FROM "payment"."capture"
      WHERE "status" = 'succeeded' AND "succeeded_at" >= ${since}
      UNION ALL
      SELECT "sub_order_id", "created_at" FROM "payment"."cash_collection"
      WHERE "created_at" >= ${since}
      UNION ALL
      SELECT j."ref_id", j."created_at"
      FROM "orders"."sub_order" so
      JOIN "ledger"."journal" j
        ON j."type" = 'cod_sale' AND j."ref_type" = 'sub_order' AND j."ref_id" = so."id"
      WHERE so."status" = 'delivered' AND so."delivered_at" >= ${since}
    ) x
    GROUP BY x."sub_order_id"
  )`;
}

export type DocumentCandidate =
  | { kind: 'invoice'; subOrderId: string; dueSince: Date }
  | { kind: 'credit_note'; refundId: string; subOrderId: string; dueSince: Date };

/**
 * Paid parcels without an invoice (or with `pdf_key` null) and succeeded refunds without a
 * credit note (or with `pdf_key` null), oldest due first (plan/46 INV-T7).
 * `since`: only what was paid or refunded from then on. Without it the query reads every paid parcel
 * there ever was, which is too much for every minute (RV-141).
 */
export async function findDocumentCandidates(
  prisma: PrismaClient,
  limit = 200,
  since: Date | null = null,
): Promise<DocumentCandidate[]> {
  const rows = await prisma.$queryRaw<
    Array<{
      kind: DocumentKind;
      sub_order_id: string;
      refund_id: string | null;
      due_since: Date;
    }>
  >(Prisma.sql`
    WITH ${since ? recentlyPaidCte(since) : PAID_PARTS_CTE}
    SELECT 'invoice'::"orders"."DocumentKind" AS kind,
           p.sub_order_id,
           NULL::uuid AS refund_id,
           p.paid_at AS due_since
    FROM paid_parts p
    LEFT JOIN "orders"."document" d
      ON d."sub_order_id" = p.sub_order_id AND d."kind" = 'invoice'
    WHERE d."id" IS NULL OR d."pdf_key" IS NULL
    UNION ALL
    SELECT 'credit_note'::"orders"."DocumentKind" AS kind,
           r."sub_order_id",
           r."id" AS refund_id,
           COALESCE(r."succeeded_at", r."created_at") AS due_since
    FROM "payment"."refund" r
    LEFT JOIN "orders"."document" d
      ON d."refund_id" = r."id" AND d."kind" = 'credit_note'
    WHERE r."status" = 'succeeded'
      ${since ? Prisma.sql`AND r."succeeded_at" >= ${since}` : Prisma.empty}
      AND (d."id" IS NULL OR d."pdf_key" IS NULL)
    ORDER BY due_since ASC
    LIMIT ${limit}
  `);

  return rows.map((r) =>
    r.kind === 'invoice'
      ? { kind: 'invoice', subOrderId: r.sub_order_id, dueSince: r.due_since }
      : {
          kind: 'credit_note',
          refundId: r.refund_id ?? '',
          subOrderId: r.sub_order_id,
          dueSince: r.due_since,
        },
  );
}
