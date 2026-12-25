import type { Response } from 'express';
import writeXlsxFile from 'write-excel-file/node';
import { exportFormatQuerySchema, parseCsv, type ExportFormat } from '@shopnetic/contracts';
import { AppError } from './app-error.js';

/** Building a workbook needs all rows in memory; above this the caller is told to use CSV. */
export const XLSX_MAX_ROWS = 50_000;
const XLSX_MAX_CHARS = 30_000_000;

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Last word of a heading whose column is an identifier or a name, even if it looks like a number. */
const TEXT_HEADINGS = new Set(
  'id sku gtin title name product variant shop order parcel reference notes slug code status day date bucket category seller type'.split(
    ' ',
  ),
);
/** No leading zeros and at most 15 digits: Excel keeps such a number exactly. */
const NUMBER_RE = /^-?(0|[1-9]\d{0,14})(\.\d{1,6})?$/;
/** The `'` that CSV text needs in front of = + - @ (formula injection); a workbook text cell does not. */
const GUARD_RE = /^'(?=[=+\-@\t\r])/;

function isTextHeading(heading: string): boolean {
  const words = heading
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/);
  return TEXT_HEADINGS.has(words.filter(Boolean).at(-1) ?? '');
}

function tooLarge(): AppError {
  return new AppError('EXPORT_TOO_LARGE', 422, { detail: 'too many rows for an xlsx export' });
}

/**
 * plan/53 SD-T33: one workbook from any of our CSV exports, so a report never needs its own Excel
 * code. A column is numeric only when every filled cell is a plain number and the heading is not an
 * identifier; everything else is a text cell, which Excel never runs as a formula.
 */
export async function csvToXlsx(csv: string): Promise<Buffer> {
  if (csv.length > XLSX_MAX_CHARS) throw tooLarge();
  const [header = [], ...rows] = parseCsv(csv.replace(/^\uFEFF/, ''));
  if (rows.length > XLSX_MAX_ROWS) throw tooLarge();

  const columns = header.map((heading, i) => {
    let numeric = !isTextHeading(heading);
    let filled = false;
    let money = true;
    let width = heading.length;
    for (const row of rows) {
      const cell = row[i] ?? '';
      if (cell === '') continue;
      filled = true;
      width = Math.max(width, cell.length);
      if (numeric && !NUMBER_RE.test(cell)) numeric = false;
      if (!/\.\d\d$/.test(cell)) money = false;
    }
    return {
      numeric: numeric && filled,
      money: money && filled,
      width: Math.min(Math.max(width, 8), 60) + 2,
    };
  });

  const data = [
    header.map((h) => ({ value: h, type: String, fontWeight: 'bold' as const })),
    ...rows.map((row) =>
      columns.map((col, i) => {
        const cell = row[i] ?? '';
        if (cell === '') return null;
        if (!col.numeric) return { value: cell.replace(GUARD_RE, ''), type: String };
        return { value: Number(cell), type: Number, ...(col.money ? { format: '#,##0.00' } : {}) };
      }),
    ),
  ];
  return writeXlsxFile(data, {
    sheet: 'Export',
    stickyRowsCount: 1,
    columns: columns.map((c) => ({ width: c.width })),
  }).toBuffer();
}

/** `format` of an export address: `csv` unless `xlsx` is asked for. */
export function exportFormatOf(rawQuery: unknown): ExportFormat {
  return exportFormatQuerySchema.parse(rawQuery).format;
}

/**
 * Sends one export as CSV (streamed as it is made) or as a workbook (built first, so a failure is
 * still a normal error answer). `name` has no extension.
 */
export async function sendTableExport(
  res: Response,
  name: string,
  format: ExportFormat,
  write: (sink: (chunk: string) => void) => void | Promise<void>,
): Promise<void> {
  if (format === 'csv') {
    setHeaders(res, 'text/csv; charset=utf-8', `${name}.csv`);
    res.flushHeaders();
    await write((chunk) => {
      res.write(chunk);
    });
    res.end();
    return;
  }
  const chunks: string[] = [];
  let size = 0;
  await write((chunk) => {
    size += chunk.length;
    if (size > XLSX_MAX_CHARS) throw tooLarge();
    chunks.push(chunk);
  });
  const file = await csvToXlsx(chunks.join(''));
  setHeaders(res, XLSX_MIME, `${name}.xlsx`);
  res.send(file);
}

function setHeaders(res: Response, type: string, filename: string): void {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
}
