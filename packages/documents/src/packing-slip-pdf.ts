import type { PackingSlip } from '@shopnetic/contracts';
import { fillMessage, type DocumentMessages } from '@shopnetic/i18n';
import { addressLines, drawTable, finishPdf, openPdf, utcDate, ROW } from './pdf.js';

/**
 * A packing slip (plan/46 INV-D12): parcel code, ship-to, items and quantities, no prices. Made on
 * request and never stored; `printedAt` is the creation date.
 */
export async function packingSlipPdf(
  slip: PackingSlip,
  m: DocumentMessages,
  printedAt: Date,
  opts: { compress?: boolean } = {},
): Promise<Buffer> {
  const h = openPdf(`${m.slip.title} ${slip.orderNumber}`, printedAt, opts.compress ?? true);
  const { doc, left, width } = h;

  doc.font('Helvetica-Bold').fontSize(20).text(m.slip.title, left, doc.y);
  doc.moveDown(0.4).fontSize(9);
  const facts: [string, string][] = [[m.order, slip.orderNumber]];
  if (slip.parcelCode) facts.push([m.slip.parcelCode, slip.parcelCode]);
  facts.push([m.slip.placed, utcDate(slip.placedAt)]);
  for (const [k, v] of facts) {
    doc.font('Helvetica-Bold').text(`${k}: `, left, doc.y, { continued: true });
    doc.font('Helvetica').text(v);
  }
  doc.text(fillMessage(m.slip.from, { shop: slip.shopName }), left, doc.y);

  doc.moveDown(1).font('Helvetica-Bold').fontSize(10).text(m.slip.shipTo, left);
  doc.font('Helvetica').fontSize(10).text(slip.shipTo.name, left);
  for (const l of addressLines(slip.shipTo)) doc.text(l, left);
  doc.y += ROW;

  drawTable(
    h,
    [
      { title: m.slip.item, width: width * 0.85 },
      { title: m.slip.qty, width: width * 0.15, align: 'right' },
    ],
    slip.lines.map((l) => [l.title, String(l.qty)]),
  );
  doc
    .moveDown(1)
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#333')
    .text(m.slip.note, left, doc.y, { width });
  doc.fillColor('#000');

  return finishPdf(h, '', (page, pages) => fillMessage(m.page, { page, pages }));
}
