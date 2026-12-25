import { Injectable } from '@nestjs/common';
import type { SellerStatement, StatementDownload, StatementFormat } from '@shopnetic/contracts';
import { statementMonthOf } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { csvToXlsx, XLSX_MIME } from '../common/table-export.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';

/** Months listed; a seller has at most one statement a month. */
const LIST_LIMIT = 36;
/** Signed links live this long; the browser opens them right away (PO-T31). */
const LINK_SECONDS = 60;

/** Monthly statements for the seller `/balance` tab and the admin seller window (plan/45 P5). */
@Injectable()
export class SellerStatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async list(sellerId: string): Promise<SellerStatement[]> {
    const rows = await this.prisma.sellerStatement.findMany({
      where: { sellerId },
      orderBy: { month: 'desc' },
      take: LIST_LIMIT,
      select: { id: true, month: true, createdAt: true, updatedAt: true },
    });
    return rows.map((r) => ({
      id: r.id,
      month: statementMonthOf(r.month),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  /**
   * Signed link to one file. `owner: 'seller'` refuses another seller's statement with 403
   * (D2); the admin route names the seller, so a statement of someone else is just not found.
   */
  async download(
    statementId: string,
    format: StatementFormat,
    scope: { sellerId: string; owner: 'seller' | 'admin' },
    now = new Date(),
  ): Promise<StatementDownload> {
    const row = await this.prisma.sellerStatement.findUnique({
      where: { id: statementId },
      select: { sellerId: true, month: true, pdfKey: true, csvKey: true },
    });
    if (!row) throw new AppError('NOT_FOUND', 404, { detail: 'statement not found' });
    if (row.sellerId !== scope.sellerId) {
      if (scope.owner === 'seller') {
        throw new AppError('FORBIDDEN', 403, { detail: 'not your statement' });
      }
      throw new AppError('NOT_FOUND', 404, { detail: 'statement not found' });
    }
    const name = `shopnetic-statement-${statementMonthOf(row.month)}.${format}`;
    const url = await this.storage.createViewUrl(
      format === 'pdf' ? row.pdfKey : format === 'csv' ? row.csvKey : await this.xlsx(row.csvKey),
      LINK_SECONDS,
      name,
    );
    return { url, expiresAt: new Date(now.getTime() + LINK_SECONDS * 1000).toISOString() };
  }

  /**
   * plan/53 SD-T34: the workbook is made from the stored CSV at download time, so statements from
   * before SD4 have one too, and a rebuilt statement never gives an old workbook.
   */
  private async xlsx(csvKey: string): Promise<string> {
    const key = csvKey.replace(/\.csv$/, '.xlsx');
    const csv = (await this.storage.readFileBuffer(csvKey)).toString('utf8');
    await this.storage.saveFile(key, await csvToXlsx(csv), XLSX_MIME);
    return key;
  }
}
