import PDFDocument from 'pdfkit';
import { formatMoney } from '@shopnetic/contracts';

export const MARGIN = 48;
export const ROW = 16;
export const FOOTER = 28;

export interface Column {
  title: string;
  width: number;
  align?: 'left' | 'right';
}

export const money = (minor: number) => formatMoney(minor, 'USD', 'en-US');

/** `2026-12-08` (UTC). */
export const utcDate = (iso: string) => iso.slice(0, 10);

export interface PdfHandle {
  doc: PDFKit.PDFDocument;
  left: number;
  width: number;
  bottom: () => number;
  done: Promise<Buffer>;
}

/** A Letter page PDF; `createdAt` is stored as the creation date so output is repeatable. */
export function openPdf(title: string, createdAt: Date, compress: boolean): PdfHandle {
  const doc = new PDFDocument({
    size: 'LETTER',
    margin: MARGIN,
    bufferPages: true,
    compress,
    info: { Title: title, Author: 'Shopnetic', CreationDate: createdAt, ModDate: createdAt },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  return {
    doc,
    left: MARGIN,
    width: doc.page.width - MARGIN * 2,
    bottom: () => doc.page.height - MARGIN - FOOTER,
    done,
  };
}

/** A table whose header row repeats on each new page. */
export function drawTable(h: PdfHandle, cols: Column[], rows: string[][]): void {
  const { doc, left, width, bottom } = h;
  const drawRow = (cells: string[], header: boolean) => {
    if (doc.y + ROW > bottom()) {
      doc.addPage();
      if (!header)
        drawRow(
          cols.map((c) => c.title),
          true,
        );
    }
    const y = doc.y;
    if (header)
      doc
        .rect(left, y - 2, width, ROW)
        .fill('#f1f3f5')
        .fillColor('#000');
    doc.font(header ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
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
  );
  for (const r of rows) drawRow(r, false);
}

/** Footer line and "Page n of m" on every page, then closes the document. */
export function finishPdf(
  h: PdfHandle,
  footer: string,
  pageLabel: (page: number, pages: number) => string,
): Promise<Buffer> {
  const { doc, left, width } = h;
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    const y = doc.page.height - MARGIN - 10;
    doc.font('Helvetica').fontSize(8).fillColor('#555');
    if (footer)
      doc.text(footer, left, y, { width: width * 0.75, lineBreak: false, ellipsis: true });
    doc.text(pageLabel(i + 1, range.count), left, y, { width, align: 'right', lineBreak: false });
    doc.fillColor('#000');
  }
  doc.end();
  return h.done;
}

/** Address lines for a postal address (seller, platform). */
export function addressLines(a: {
  line1: string;
  line2?: string | null | undefined;
  city: string;
  state?: string | null | undefined;
  postalCode: string;
  country: string;
}): string[] {
  const cityLine = [a.city, [a.state, a.postalCode].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ');
  return [a.line1, a.line2 ?? '', cityLine, a.country].filter((l) => l.trim().length > 0);
}
