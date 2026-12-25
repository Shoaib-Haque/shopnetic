import { z } from 'zod';

/** plan/53 SD-D8: every download offers both; `format=xlsx` on the CSV address gives a workbook. */
export const exportFormatSchema = z.enum(['csv', 'xlsx']);
export type ExportFormat = z.infer<typeof exportFormatSchema>;
export const exportFormatQuerySchema = z.object({ format: exportFormatSchema.default('csv') });

/**
 * Lightweight, zero-dependency, RFC-4180 compliant CSV parser and serializer.
 * Supports quoted fields, escaped double quotes (""), multiline fields, and CRLF / LF line endings.
 */

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let insideQuotes = false;

  const sanitized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < sanitized.length; i++) {
    const char = sanitized[i]!;

    if (insideQuotes) {
      if (char === '"') {
        if (i + 1 < sanitized.length && sanitized[i + 1] === '"') {
          currentField += '"';
          i++; // skip escaped quote
        } else {
          insideQuotes = false;
        }
      } else {
        currentField += char;
      }
    } else {
      if (char === '"') {
        insideQuotes = true;
      } else if (char === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (char === '\n') {
        currentRow.push(currentField.trim());
        if (currentRow.some((f) => f.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
      } else {
        currentField += char;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((f) => f.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

export function safeCsvText(value: string | null | undefined): string {
  if (value == null) return '';
  return /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
}

export function stringifyCsv(
  rows: Array<Array<string | number | boolean | null | undefined>>,
): string {
  return rows
    .map((row) =>
      row
        .map((field) => {
          if (field == null) return '';
          const str = String(field);
          if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        })
        .join(','),
    )
    .join('\n');
}
