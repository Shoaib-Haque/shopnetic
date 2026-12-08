import PDFDocument from 'pdfkit';
import { formatMoney } from '@shopnetic/contracts';
import { fillMessage, type StatementMessages } from '@shopnetic/i18n';
import { STATEMENT_BUCKETS, type SellerStatementData } from '@shopnetic/payments';
import { utcStamp } from './statement-csv.js';

const MARGIN = 48;
const ROW = 16;
const FOOTER = 28;

interface Column {
  title: string;
  width: number;
  align?: 'left' | 'right';
}

export function monthLabel(start: Date, locale = 'en-US'): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(start);
}

const money = (minor: bigint) => formatMoney(Number(minor), 'USD', 'en-US');

/**
 * The statement as a PDF (plan/45 PO-T30, PO-T31). Standard Helvetica (no font files):
 * characters outside Latin-1 do not print correctly, enough while the marketplace is US / en.
 * `createdAt` is printed and stored as the PDF creation date, so the same data gives the same file.
 */
export async function statementPdf(
  data: SellerStatementData,
  m: StatementMessages,
  createdAt: Date,
  opts: { compress?: boolean } = {},
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'LETTER',
    margin: MARGIN,
    bufferPages: true,
    compress: opts.compress ?? true,
    info: {
      Title: `${m.title} ${monthLabel(data.periodStart)}`,
      Author: 'Shopnetic',
      CreationDate: createdAt,
      ModDate: createdAt,
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = MARGIN;
  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN - FOOTER;

  // Header
  doc.font('Helvetica-Bold').fontSize(18).text(m.title, left, MARGIN);
  doc
    .font('Helvetica')
    .fontSize(11)
    .text(fillMessage(m.period, { month: monthLabel(data.periodStart) }));
  doc.moveDown(0.6).fontSize(9);
  const meta: [string, string][] = [
    [m.shop, data.shopName],
    [m.legalName, data.legalName],
    [m.sellerId, data.sellerId],
  ];
  for (const [k, v] of meta) {
    doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
  }
  doc.text(fillMessage(m.created, { date: utcStamp(createdAt) }));
  doc.moveDown(0.4).fillColor('#555').text(m.notes).fillColor('#000');

  const section = (title: string) => {
    if (doc.y + ROW * 3 > bottom()) doc.addPage();
    doc.moveDown(1.2).font('Helvetica-Bold').fontSize(12).text(title, left);
    doc.moveDown(0.3);
  };

  const table = (cols: Column[], rows: string[][], boldLast = false) => {
    const drawRow = (cells: string[], bold: boolean, shade: boolean) => {
      if (doc.y + ROW > bottom()) {
        doc.addPage();
        drawRow(
          cols.map((c) => c.title),
          true,
          true,
        );
      }
      const y = doc.y;
      if (shade)
        doc
          .rect(left, y - 2, width, ROW)
          .fill('#f1f3f5')
          .fillColor('#000');
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
      let x = left;
      cols.forEach((c, i) => {
        doc.text(cells[i] ?? '', x + 3, y + 2, {
          width: c.width - 6,
          height: ROW - 4,
          align: c.align ?? 'left',
          lineBreak: false,
          ellipsis: true,
        });
        x += c.width;
      });
      doc.x = left;
      doc.y = y + ROW;
    };
    drawRow(
      cols.map((c) => c.title),
      true,
      true,
    );
    rows.forEach((r, i) => drawRow(r, boldLast && i === rows.length - 1, false));
  };

  // Balances: opening + change = closing
  section(m.balances.title);
  const bw = width / 4;
  table(
    [
      { title: m.balances.balance, width: bw },
      { title: m.balances.opening, width: bw, align: 'right' },
      { title: m.balances.change, width: bw, align: 'right' },
      { title: m.balances.closing, width: bw, align: 'right' },
    ],
    STATEMENT_BUCKETS.map((b) => [
      m.buckets[b],
      money(data.opening[b]),
      money(data.change[b]),
      money(data.closing[b]),
    ]),
  );
  doc.moveDown(0.3).font('Helvetica').fontSize(8).fillColor('#555').text(m.check, left);
  doc.fillColor('#000');

  // Entries
  section(m.entries.title);
  if (data.entries.length === 0) {
    doc.font('Helvetica').fontSize(9).text(m.entries.empty, left);
  } else {
    const w = (f: number) => width * f;
    table(
      [
        { title: m.entries.date, width: w(0.15) },
        { title: m.entries.balance, width: w(0.14) },
        { title: m.entries.type, width: w(0.19) },
        { title: m.entries.order, width: w(0.18) },
        { title: m.entries.parcel, width: w(0.09) },
        { title: m.entries.reference, width: w(0.13) },
        { title: m.entries.amount, width: w(0.12), align: 'right' },
      ],
      data.entries.map((e) => [
        utcStamp(e.at),
        m.buckets[e.bucket],
        m.types[e.journalType] ?? e.journalType,
        e.orderNumber ?? '',
        e.parcelCode ?? '',
        e.reference ?? '',
        money(e.amountMinor),
      ]),
    );
  }

  // Payouts
  section(m.payouts.title);
  if (data.payouts.length === 0) {
    doc.font('Helvetica').fontSize(9).text(m.payouts.empty, left);
  } else {
    const w = (f: number) => width * f;
    table(
      [
        { title: m.payouts.date, width: w(0.18) },
        { title: m.payouts.method, width: w(0.2) },
        { title: m.payouts.status, width: w(0.15) },
        { title: m.payouts.reference, width: w(0.32) },
        { title: m.payouts.amount, width: w(0.15), align: 'right' },
      ],
      data.payouts.map((p) => [
        utcStamp(p.at),
        m.payoutMethods[p.method],
        m.payoutStatuses[p.status],
        p.stripeTransferRef ?? p.reference ?? '',
        money(p.amountMinor),
      ]),
    );
  }

  // Page numbers
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#555')
      .text(
        fillMessage(m.page, { page: i + 1, pages: range.count }),
        left,
        doc.page.height - MARGIN - 10,
        { width, align: 'right', lineBreak: false },
      );
  }
  doc.end();
  return done;
}
