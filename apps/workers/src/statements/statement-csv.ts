import type { SellerStatementData, StatementBucket } from '@shopnetic/payments';
import { STATEMENT_BUCKETS } from '@shopnetic/payments';
import type { StatementMessages } from '@shopnetic/i18n';

/** `1234` → `12.34`; plain numbers so a spreadsheet can add them up. */
export function minorToDecimal(minor: bigint): string {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const whole = abs / 100n;
  const cents = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${cents}`;
}

/** Quotes a cell; text starting with = + - @ (or a tab / return) gets a leading ' (CSV injection). */
function textCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function utcStamp(d: Date): string {
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

/**
 * One table (plan/45 PO-T30): opening balance rows, the month's entries, closing balance rows.
 * Amounts in USD as plain decimals; dates in UTC.
 */
export function statementCsv(data: SellerStatementData, m: StatementMessages): string {
  const header = [
    m.entries.date,
    m.entries.balance,
    m.entries.type,
    m.entries.order,
    m.entries.parcel,
    m.entries.reference,
    m.entries.amount,
  ];
  const rows: string[] = [header.map(textCell).join(',')];
  const balanceRow = (at: Date, label: string, bucket: StatementBucket, minor: bigint) =>
    [
      textCell(utcStamp(at)),
      textCell(m.buckets[bucket]),
      textCell(label),
      '""',
      '""',
      '""',
      minorToDecimal(minor),
    ].join(',');

  for (const b of STATEMENT_BUCKETS) {
    rows.push(balanceRow(data.periodStart, m.balances.opening, b, data.opening[b]));
  }
  for (const e of data.entries) {
    rows.push(
      [
        textCell(utcStamp(e.at)),
        textCell(m.buckets[e.bucket]),
        textCell(m.types[e.journalType] ?? e.journalType),
        textCell(e.orderNumber ?? ''),
        textCell(e.parcelCode ?? ''),
        textCell(e.reference ?? ''),
        minorToDecimal(e.amountMinor),
      ].join(','),
    );
  }
  for (const b of STATEMENT_BUCKETS) {
    rows.push(balanceRow(data.periodEnd, m.balances.closing, b, data.closing[b]));
  }
  // CRLF (RFC 4180) and a BOM so spreadsheet apps read the text as UTF-8.
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}
