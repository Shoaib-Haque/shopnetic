import { describe, expect, it } from 'vitest';
import { statementMessages } from '@shopnetic/i18n';
import type { SellerStatementData } from '@shopnetic/payments';
import { parseStatementCliArgs } from '../scripts/seller-statements.js';
import { minorToDecimal, statementCsv } from './statement-csv.js';
import { monthLabel, statementPdf } from './statement-pdf.js';

const m = statementMessages.en;
/** Text drawn in an uncompressed pdfkit PDF: its hex strings decoded in order, spaces dropped. */
const textOf = (pdf: Buffer) =>
  [...pdf.toString('latin1').matchAll(/<([0-9a-f]+)>/g)]
    .map((x) => Buffer.from(x[1] ?? '', 'hex').toString('latin1'))
    .join('')
    .replace(/\s+/g, '');
const squash = (s: string) => s.replace(/\s+/g, '');

function data(over: Partial<SellerStatementData> = {}): SellerStatementData {
  return {
    sellerId: '00000000-0000-4000-8000-0000000000aa',
    shopName: '=HYPERLINK("x") Shop',
    legalName: 'Apex Sellers LLC',
    periodStart: new Date('2026-11-01T00:00:00Z'),
    periodEnd: new Date('2026-12-01T00:00:00Z'),
    currency: 'USD',
    opening: { escrow: 1000n, available: 500n, reserve: 0n, owed: 0n },
    closing: { escrow: 0n, available: 1250n, reserve: 50n, owed: 200n },
    change: { escrow: -1000n, available: 750n, reserve: 50n, owed: 200n },
    entries: [
      {
        at: new Date('2026-11-05T10:15:30Z'),
        bucket: 'escrow',
        journalType: 'release',
        amountMinor: -1000n,
        orderNumber: 'SN-101',
        parcelCode: 'P-1',
        reference: null,
      },
      {
        at: new Date('2026-11-05T10:15:30Z'),
        bucket: 'available',
        journalType: 'release',
        amountMinor: 950n,
        orderNumber: 'SN-101',
        parcelCode: 'P-1',
        reference: null,
      },
      {
        at: new Date('2026-11-09T03:00:00Z'),
        bucket: 'available',
        journalType: 'payout_transfer',
        amountMinor: -200n,
        orderNumber: null,
        parcelCode: null,
        reference: '-tr_123',
      },
    ],
    payouts: [
      {
        at: new Date('2026-11-09T03:00:00Z'),
        amountMinor: 200n,
        method: 'stripe_transfer',
        status: 'sent',
        stripeTransferRef: 'tr_123',
        reference: null,
      },
    ],
    ...over,
  };
}

describe('statement CSV (plan/45 PO-T30)', () => {
  it('plain decimal amounts, both signs', () => {
    expect(minorToDecimal(123456n)).toBe('1234.56');
    expect(minorToDecimal(-5n)).toBe('-0.05');
    expect(minorToDecimal(0n)).toBe('0.00');
  });

  it('opening rows, entries in words, closing rows; UTC dates; injection-safe text', () => {
    const csv = statementCsv(data(), m);
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe('"Date (UTC)","Balance","Type","Order","Parcel","Reference","Amount"');
    expect(lines[1]).toBe('"2026-11-01 00:00","Pending (escrow)","Opening","","","",10.00');
    expect(lines).toContain(
      '"2026-11-05 10:15","Available","Escrow release","SN-101","P-1","",9.50',
    );
    // A reference starting with "-" cannot become a spreadsheet formula.
    expect(lines).toContain('"2026-11-09 03:00","Available","Payout sent","","","\'-tr_123",-2.00');
    expect(lines.at(-1)).toBe('"2026-12-01 00:00","You owe","Closing","","","",2.00');
    expect(lines).toHaveLength(1 + 4 + 3 + 4);
  });
});

describe('statement PDF (plan/45 PO-T31)', () => {
  it('a PDF with the title, month, balances in words and payouts; same input, same bytes', async () => {
    const created = new Date('2026-12-01T04:00:00Z');
    const pdf = await statementPdf(data(), m, created, { compress: false });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = textOf(pdf);
    for (const want of [
      'Seller statement',
      'November 2026 (UTC)',
      'You owe',
      'Payout sent',
      'tr_123',
      '$12.50',
    ]) {
      expect(text.includes(squash(want)), want).toBe(true);
    }
    const again = await statementPdf(data(), m, created, { compress: false });
    expect(again.equals(pdf)).toBe(true);
  });

  it('many entries flow onto more pages with page numbers', async () => {
    const one = data().entries[1]!;
    const many = Array.from({ length: 120 }, (_, i) => ({ ...one, orderNumber: `SN-${i}` }));
    const pdf = await statementPdf(data({ entries: many }), m, new Date('2026-12-01T04:00:00Z'), {
      compress: false,
    });
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0;
    expect(pages).toBeGreaterThan(1);
    expect(textOf(pdf).includes(squash(`Page ${pages} of ${pages}`))).toBe(true);
  });

  it('month label in UTC', () => {
    expect(monthLabel(new Date('2026-11-01T00:00:00Z'))).toBe('November 2026');
  });
});

describe('seller:statements arguments', () => {
  const now = new Date('2026-12-07T10:00:00Z');
  it('default last month; a finished month; refuses the current month and bad input', () => {
    expect(parseStatementCliArgs([], now).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(parseStatementCliArgs(['--month=2026-01'], now).toISOString()).toBe(
      '2026-01-01T00:00:00.000Z',
    );
    expect(() => parseStatementCliArgs(['--month=2026-12'], now)).toThrow(/not over/);
    expect(() => parseStatementCliArgs(['--month=2026-13'], now)).toThrow(/Invalid month/);
    expect(() => parseStatementCliArgs(['--all'], now)).toThrow(/Unknown argument/);
  });
});
