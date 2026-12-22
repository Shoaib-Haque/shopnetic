import { describe, expect, it } from 'vitest';
import {
  documentSnapshotSchema,
  formatDocumentNumber,
  packingSlipSchema,
  type DocumentSnapshot,
  type PackingSlip,
} from '@shopnetic/contracts';
import { documentMessages } from '@shopnetic/i18n';
import { documentPdf } from './document-pdf.js';
import { packingSlipPdf } from './packing-slip-pdf.js';

const m = documentMessages.en;
/** Text drawn in an uncompressed pdfkit PDF: its hex strings decoded in order, spaces dropped. */
const textOf = (pdf: Buffer) =>
  [...pdf.toString('latin1').matchAll(/<([0-9a-f]+)>/g)]
    .map((x) => Buffer.from(x[1] ?? '', 'hex').toString('latin1'))
    .join('')
    .replace(/\s+/g, '');
const has = (text: string, s: string) => text.includes(s.replace(/\s+/g, ''));

function invoice(over: Partial<DocumentSnapshot> = {}): DocumentSnapshot {
  return documentSnapshotSchema.parse({
    v: 1,
    kind: 'invoice',
    number: formatDocumentNumber('invoice', 2026, 42),
    issuedAt: '2026-12-08T10:52:00.000Z',
    eventAt: '2026-12-08T10:51:19.000Z',
    currency: 'USD',
    orderNumber: 'SN-261208-3EQZ63',
    seller: {
      legalName: 'Sol Enterprises 113 LLC',
      shopName: 'Sol Enterprises 113',
      address: {
        line1: '100 Industrial Pkwy',
        city: 'Seattle',
        state: 'WA',
        postalCode: '98101',
        country: 'US',
      },
      addressSource: 'business',
    },
    buyer: {
      name: 'Jane Buyer',
      line1: '123 Market St',
      line2: 'Apt 4B',
      city: 'San Francisco',
      state: 'CA',
      postalCode: '94105',
      country: 'US',
    },
    platform: { legalName: 'Shopnetic Inc.', address: '1 Platform Way, Wilmington, DE 19801, US' },
    lines: [
      {
        title: 'Classic Cotton Tee — Black / M',
        qty: 1,
        unitMinor: 1503,
        discountMinor: 100,
        netMinor: 1403,
        taxCode: 'txcd_99999999',
        taxMinor: 121,
      },
    ],
    shipping: { netMinor: 499, taxMinor: 0 },
    totals: { itemsMinor: 1403, shippingMinor: 499, taxMinor: 121, totalMinor: 2023 },
    payment: { method: 'card', brand: 'visa', last4: '0259' },
    taxExempt: false,
    creditNote: null,
    ...over,
  });
}

describe('formatDocumentNumber (INV-D3)', () => {
  it('pads to six digits per kind', () => {
    expect(formatDocumentNumber('invoice', 2026, 1)).toBe('SN-INV-2026-000001');
    expect(formatDocumentNumber('credit_note', 2027, 123456)).toBe('SN-CN-2027-123456');
  });
  it('refuses numbers out of range', () => {
    expect(() => formatDocumentNumber('invoice', 2026, 0)).toThrow(RangeError);
    expect(() => formatDocumentNumber('invoice', 2026, 1_000_000)).toThrow(RangeError);
    expect(() => formatDocumentNumber('invoice', 99, 1)).toThrow(RangeError);
  });
});

describe('documentPdf (INV-D4, INV-D5)', () => {
  it('prints the invoice facts, seller of record, lines, totals, card and facilitator note', async () => {
    const pdf = await documentPdf(invoice(), m, { compress: false });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const t = textOf(pdf);
    for (const s of [
      'Invoice',
      'SN-INV-2026-000042',
      'SN-261208-3EQZ63',
      'Sol Enterprises 113 LLC',
      '100 Industrial Pkwy',
      'Jane Buyer',
      'Apt 4B',
      'txcd_99999999',
      '$15.03',
      '-$1.00',
      '$14.03',
      '$1.21',
      '$4.99',
      '$20.23',
      'Card VISA ending 0259',
      'Sales tax was collected and remitted by Shopnetic Inc. as marketplace facilitator.',
      'Shopnetic Inc. · 1 Platform Way',
      'Page 1 of 1',
    ]) {
      expect(has(t, s), s).toBe(true);
    }
  });

  it('names the campaign under its item (plan/49 CM-T21)', async () => {
    const [line] = invoice().lines;
    if (!line) throw new Error('no line');
    const pdf = await documentPdf(
      invoice({ lines: [{ ...line, campaignName: 'Spring Sale' }] }),
      m,
      {
        compress: false,
      },
    );
    expect(has(textOf(pdf), 'Campaign: Spring Sale')).toBe(true);
    expect(has(textOf(await documentPdf(invoice(), m, { compress: false })), 'Campaign:')).toBe(
      false,
    );
  });

  it('a digital part is billed, not shipped: "Bill to" and no shipping total (plan/51 DG3)', async () => {
    const shipped = textOf(await documentPdf(invoice(), m, { compress: false }));
    expect(has(shipped, 'Bill and ship to')).toBe(true);
    const digital = textOf(
      await documentPdf(invoice({ noShipping: true, shipping: { netMinor: 0, taxMinor: 0 } }), m, {
        compress: false,
      }),
    );
    expect(has(digital, 'Bill to')).toBe(true);
    expect(has(digital, 'Bill and ship to')).toBe(false);
    expect(has(digital, m.totals.shipping)).toBe(false);
  });

  it('gives the same bytes for the same snapshot (INV-D6)', async () => {
    const a = await documentPdf(invoice(), m, { compress: false });
    const b = await documentPdf(invoice(), m, { compress: false });
    expect(a.equals(b)).toBe(true);
  });

  it('shows cash on delivery, the exempt note and a missing seller address', async () => {
    const t = textOf(
      await documentPdf(
        invoice({
          payment: { method: 'cod' },
          taxExempt: true,
          seller: {
            legalName: 'No Addr LLC',
            shopName: 'No Addr',
            address: null,
            addressSource: 'none',
          },
        }),
        m,
        { compress: false },
      ),
    );
    expect(has(t, 'Cash on delivery')).toBe(true);
    expect(has(t, m.tax.exempt)).toBe(true);
    expect(has(t, 'marketplace facilitator')).toBe(false);
    expect(has(t, m.seller.addressMissing)).toBe(true);
  });

  it('a split wallet payment names the card part too; wallet only shows just the wallet (RT4)', async () => {
    const split = textOf(await documentPdf(invoice({ walletMinor: 1000 }), m, { compress: false }));
    expect(has(split, 'Card VISA ending 0259 $10.23'), 'card part').toBe(true);
    expect(has(split, 'Paid with Shopnetic wallet $10.00'), 'wallet part').toBe(true);
    const all = textOf(await documentPdf(invoice({ walletMinor: 2023 }), m, { compress: false }));
    expect(has(all, 'Card VISA'), 'no card').toBe(false);
    expect(has(all, 'Paid with Shopnetic wallet $20.23')).toBe(true);
  });

  it('prints a credit note with the invoice it corrects and the reason', async () => {
    const t = textOf(
      await documentPdf(
        invoice({
          kind: 'credit_note',
          number: formatDocumentNumber('credit_note', 2026, 7),
          lines: [
            {
              title: 'Classic Cotton Tee',
              qty: 1,
              unitMinor: -1403,
              discountMinor: 0,
              netMinor: -1403,
              taxCode: 'txcd_99999999',
              taxMinor: -121,
            },
          ],
          shipping: { netMinor: 0, taxMinor: 0 },
          totals: { itemsMinor: -1403, shippingMinor: 0, taxMinor: -121, totalMinor: -1524 },
          creditNote: { invoiceNumber: 'SN-INV-2026-000042', reason: 'refused_at_door' },
        }),
        m,
        { compress: false },
      ),
    );
    for (const s of [
      'Credit note',
      'SN-CN-2026-000007',
      'SN-INV-2026-000042',
      m.creditNote.reasons.refused_at_door,
      'Total credited',
      '-$15.24',
    ]) {
      expect(has(t, s), s).toBe(true);
    }
  });

  it('repeats the table header on a new page for many lines', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      title: `Item ${i + 1}`,
      qty: 1,
      unitMinor: 100,
      discountMinor: 0,
      netMinor: 100,
      taxCode: null,
      taxMinor: 0,
    }));
    const pdf = await documentPdf(invoice({ lines: many }), m, { compress: false });
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0;
    expect(pages).toBeGreaterThan(1);
    expect(has(textOf(pdf), `Page ${pages} of ${pages}`)).toBe(true);
  });
});

describe('packingSlipPdf (INV-D12)', () => {
  it('lists parcel code, ship-to, items and quantities, and no prices', async () => {
    const slip: PackingSlip = packingSlipSchema.parse({
      orderNumber: 'SN-261208-3EQZ63',
      parcelCode: 'PJBCR8',
      shopName: 'Sol Enterprises 113',
      placedAt: '2026-12-08T10:50:00.000Z',
      shipTo: {
        name: 'Jane Buyer',
        line1: '123 Market St',
        line2: null,
        city: 'San Francisco',
        state: 'CA',
        postalCode: '94105',
        country: 'US',
      },
      lines: [{ title: 'Classic Cotton Tee', qty: 2 }],
    });
    const t = textOf(
      await packingSlipPdf(slip, m, new Date('2026-12-08T11:00:00Z'), { compress: false }),
    );
    for (const s of [
      'Packing slip',
      'PJBCR8',
      'Jane Buyer',
      '123 Market St',
      'Classic Cotton Tee',
      'From: Sol Enterprises 113',
    ]) {
      expect(has(t, s), s).toBe(true);
    }
    expect(t.includes('$')).toBe(false);
  });

  it('omits the parcel code line when parcelCode is null (INV3-fix)', async () => {
    const slip: PackingSlip = packingSlipSchema.parse({
      orderNumber: 'SN-261208-UNPACKED',
      parcelCode: null,
      shopName: 'Sol Enterprises 113',
      placedAt: '2026-12-08T10:50:00.000Z',
      shipTo: {
        name: 'Jane Buyer',
        line1: '123 Market St',
        line2: null,
        city: 'San Francisco',
        state: 'CA',
        postalCode: '94105',
        country: 'US',
      },
      lines: [{ title: 'Classic Cotton Tee', qty: 1 }],
    });
    const t = textOf(
      await packingSlipPdf(slip, m, new Date('2026-12-08T11:00:00Z'), { compress: false }),
    );
    expect(has(t, 'SN-261208-UNPACKED')).toBe(true);
    expect(has(t, m.slip.parcelCode)).toBe(false);
  });
});
