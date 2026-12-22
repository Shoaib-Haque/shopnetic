import type { DocumentSnapshot } from '@shopnetic/contracts';
import { fillMessage, type DocumentMessages } from '@shopnetic/i18n';
import { addressLines, drawTable, finishPdf, money, openPdf, utcDate, ROW } from './pdf.js';

/**
 * An invoice or credit note as a PDF (plan/46 INV-D4, INV-D5), drawn only from its snapshot
 * (INV-T3). The creation date is `issuedAt`, so the same snapshot gives the same file.
 */
export async function documentPdf(
  s: DocumentSnapshot,
  m: DocumentMessages,
  opts: { compress?: boolean } = {},
): Promise<Buffer> {
  const isCredit = s.kind === 'credit_note';
  const head = isCredit ? m.creditNote : m.invoice;
  const h = openPdf(`${head.title} ${s.number}`, new Date(s.issuedAt), opts.compress ?? true);
  const { doc, left, width, bottom } = h;

  // Title and facts (right column)
  doc.font('Helvetica-Bold').fontSize(20).text(head.title, left, h.doc.y);
  const facts: [string, string][] = [
    [head.number, s.number],
    [head.date, utcDate(s.issuedAt)],
    [head.eventDate, utcDate(s.eventAt)],
    [m.order, s.orderNumber],
  ];
  if (isCredit && s.creditNote) {
    facts.push([m.creditNote.forInvoice, s.creditNote.invoiceNumber]);
    facts.push([m.creditNote.reason, m.creditNote.reasons[s.creditNote.reason]]);
  }
  doc.moveDown(0.4).fontSize(9);
  for (const [k, v] of facts) {
    doc.font('Helvetica-Bold').text(`${k}: `, left, doc.y, { continued: true });
    doc.font('Helvetica').text(v);
  }

  // Seller (left) and buyer (right)
  doc.moveDown(1);
  const top = doc.y;
  const half = width / 2 - 8;
  doc.font('Helvetica-Bold').fontSize(10).text(m.seller.title, left, top, { width: half });
  doc.font('Helvetica').fontSize(9).text(s.seller.legalName, { width: half });
  doc.text(fillMessage(m.seller.shop, { name: s.seller.shopName }), { width: half });
  const sellerAddr = s.seller.address ? addressLines(s.seller.address) : [m.seller.addressMissing];
  for (const l of sellerAddr) doc.text(l, { width: half });
  const sellerBottom = doc.y;

  const bx = left + width / 2 + 8;
  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .text(s.noShipping ? m.buyer.titleNoShipping : m.buyer.title, bx, top, {
      width: half,
    });
  doc.font('Helvetica').fontSize(9).text(s.buyer.name, bx, doc.y, { width: half });
  for (const l of addressLines(s.buyer)) doc.text(l, bx, doc.y, { width: half });
  doc.x = left;
  doc.y = Math.max(sellerBottom, doc.y) + ROW;

  // Lines
  const w = (f: number) => width * f;
  const rows = s.lines.flatMap((l) => [
    [
      l.title,
      String(l.qty),
      money(l.unitMinor),
      // Amount taken off, shown as a minus on the invoice (and a plus on a credit note).
      l.discountMinor === 0 ? '' : money(-l.discountMinor),
      money(l.netMinor),
      l.taxCode ?? '',
      money(l.taxMinor),
    ],
    // Table rows hold one line of text, so the campaign gets its own row under the item.
    ...(l.campaignName ? [[fillMessage(m.lines.campaign, { name: l.campaignName })]] : []),
  ]);
  if (s.shipping.netMinor !== 0 || s.shipping.taxMinor !== 0) {
    rows.push([
      m.lines.shipping,
      '',
      '',
      '',
      money(s.shipping.netMinor),
      '',
      money(s.shipping.taxMinor),
    ]);
  }
  drawTable(
    h,
    [
      { title: m.lines.item, width: w(0.34) },
      { title: m.lines.qty, width: w(0.06), align: 'right' },
      { title: m.lines.unit, width: w(0.11), align: 'right' },
      { title: m.lines.discount, width: w(0.11), align: 'right' },
      { title: m.lines.net, width: w(0.12), align: 'right' },
      { title: m.lines.taxCode, width: w(0.14) },
      { title: m.lines.tax, width: w(0.12), align: 'right' },
    ],
    rows,
  );

  // Totals (right)
  if (doc.y + ROW * 6 > bottom()) doc.addPage();
  doc.moveDown(0.6);
  const tx = left + width * 0.55;
  const tw = width * 0.45;
  const totals: [string, string, boolean][] = [
    [m.totals.items, money(s.totals.itemsMinor), false],
    [m.totals.shipping, money(s.totals.shippingMinor), false],
    [m.totals.tax, money(s.totals.taxMinor), false],
    [isCredit ? m.totals.totalCredit : m.totals.total, money(s.totals.totalMinor), true],
  ];
  // plan/51 DG3: nothing was shipped, so no shipping total.
  if (s.noShipping) totals.splice(1, 1);
  for (const [k, v, bold] of totals) {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9.5);
    doc.text(k, tx, y, { width: tw * 0.6, lineBreak: false });
    doc.text(v, tx + tw * 0.6, y, { width: tw * 0.4, align: 'right', lineBreak: false });
    doc.y = y + ROW;
  }
  doc.x = left;

  // Payment and tax notes
  doc.moveDown(0.8).font('Helvetica-Bold').fontSize(10).text(m.payment.title, left);
  const p = s.payment;
  const payLine =
    p.method === 'cod'
      ? m.payment.cod
      : p.brand && p.last4
        ? fillMessage(m.payment.card, { brand: p.brand.toUpperCase(), last4: p.last4 })
        : m.payment.cardUnknown;
  // plan/47 RT4: the wallet part, on its own line; a parcel paid or refunded wholly with the
  // wallet shows only that line.
  const walletMinor = s.walletMinor ?? 0;
  const walletLine =
    walletMinor > 0
      ? fillMessage(isCredit ? m.payment.walletRefunded : m.payment.walletPaid, {
          amount: money(walletMinor),
        })
      : null;
  const totalAbs = Math.abs(s.totals.totalMinor);
  const walletOnly = walletLine !== null && walletMinor >= totalAbs;
  // A split payment names the card (or cash) part too, so the two lines add up to the total.
  const methodLine =
    walletLine !== null
      ? fillMessage(m.payment.partAmount, {
          method: payLine,
          amount: money(totalAbs - walletMinor),
        })
      : payLine;
  doc.font('Helvetica').fontSize(9);
  if (!walletOnly) doc.text(methodLine, left);
  if (walletLine) doc.text(walletLine, left);
  doc.moveDown(0.6).fontSize(8.5).fillColor('#333');
  doc.text(
    s.taxExempt ? m.tax.exempt : fillMessage(m.tax.facilitator, { platform: s.platform.legalName }),
    left,
    doc.y,
    { width },
  );
  doc.moveDown(0.3).text(m.currency, left, doc.y, { width }).fillColor('#000');

  return finishPdf(
    h,
    fillMessage(m.footer, { platform: s.platform.legalName, address: s.platform.address }),
    (page, pages) => fillMessage(m.page, { page, pages }),
  );
}
