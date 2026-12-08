import { Prisma, type PrismaClient } from '@shopnetic/db';
import { statementMessages } from '@shopnetic/i18n';
import {
  buildSellerStatement,
  nextMonthStart,
  sellersWithStatementActivity,
  statementKeys,
  statementMonthOf,
} from '@shopnetic/payments';
import { statementCsv } from './statement-csv.js';
import { statementPdf } from './statement-pdf.js';

export const SELLER_STATEMENTS_QUEUE_NAME = 'seller-statements';
export const SELLER_STATEMENTS_SCHEDULER_ID = 'seller-statements-monthly';
/** 1st of each month, 04:00 UTC (plan/45 PO-T30): after the night jobs and the Monday run. */
export const SELLER_STATEMENTS_PATTERN = '0 4 1 * *';

export interface StatementLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface StatementFileStore {
  saveFile(key: string, data: Buffer, contentType?: string): Promise<boolean>;
}

export interface StatementRunResult {
  month: string;
  sellers: number;
  written: number;
  failed: number;
}

/**
 * Builds one statement per seller with ledger activity in the month (PO-T30), writes the PDF and
 * CSV (PO-T31) and keeps one `seller_statement` row per seller and month. Re-running replaces the
 * files. One seller failing does not stop the others.
 */
export async function runSellerStatements(opts: {
  prisma: PrismaClient;
  store: StatementFileStore;
  logger: StatementLogger;
  /** First day of the month, UTC; must be over. */
  monthStart: Date;
  now?: Date;
  /** Only these sellers (tests); default: everyone with activity. */
  sellerIds?: string[];
}): Promise<StatementRunResult> {
  const now = opts.now ?? new Date();
  const month = statementMonthOf(opts.monthStart);
  if (nextMonthStart(opts.monthStart).getTime() > now.getTime()) {
    throw new Error(`Month ${month} is not over yet.`);
  }
  const messages = statementMessages.en;
  const sellerIds =
    opts.sellerIds ?? (await sellersWithStatementActivity(opts.prisma, opts.monthStart));
  let written = 0;
  let failed = 0;

  for (const sellerId of sellerIds) {
    try {
      // One snapshot, so opening + entries = closing even while new entries are posted.
      const data = await opts.prisma.$transaction(
        (tx) => buildSellerStatement(tx, sellerId, opts.monthStart),
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
      if (!data) continue;
      const { pdfKey, csvKey } = statementKeys(sellerId, month);
      const [pdf, csv] = [
        await statementPdf(data, messages, now),
        Buffer.from(statementCsv(data, messages), 'utf8'),
      ];
      const savedPdf = await opts.store.saveFile(pdfKey, pdf, 'application/pdf');
      const savedCsv = await opts.store.saveFile(csvKey, csv, 'text/csv; charset=utf-8');
      if (!savedPdf || !savedCsv) throw new Error('could not save the statement files');
      await opts.prisma.sellerStatement.upsert({
        where: { sellerId_month: { sellerId, month: opts.monthStart } },
        create: { sellerId, month: opts.monthStart, pdfKey, csvKey },
        update: { pdfKey, csvKey, updatedAt: now },
      });
      written += 1;
    } catch (err: unknown) {
      failed += 1;
      opts.logger.warn(
        { sellerId, month, err: err instanceof Error ? err.message : String(err) },
        'seller statement failed',
      );
    }
  }
  const result = { month, sellers: sellerIds.length, written, failed };
  opts.logger.info(result, 'seller statements done');
  return result;
}
