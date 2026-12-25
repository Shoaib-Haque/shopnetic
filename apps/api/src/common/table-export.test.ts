import { inflateRawSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { csvToXlsx, exportFormatOf, sendTableExport, XLSX_MAX_ROWS } from './table-export.js';

/** Reads one file of a zip through its central directory. */
function unzip(zip: Buffer, name: string): string {
  let at = zip.readUInt32LE(zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')) + 16);
  while (zip.readUInt32LE(at) === 0x02014b50) {
    const nameLen = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    if (zip.toString('utf8', at + 46, at + 46 + nameLen) === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const body = zip.subarray(start, start + zip.readUInt32LE(at + 20));
      return (zip.readUInt16LE(at + 10) === 8 ? inflateRawSync(body) : body).toString('utf8');
    }
    at += 46 + nameLen + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  throw new Error(`${name} not in zip`);
}

const sheetOf = (file: Buffer) => unzip(file, 'xl/worksheets/sheet1.xml');
const textOf = (file: Buffer) => unzip(file, 'xl/sharedStrings.xml');

function fakeRes() {
  const headers: Record<string, string> = {};
  const res = {
    setHeader: (k: string, v: string) => void (headers[k] = v),
    flushHeaders: vi.fn(),
    write: vi.fn(),
    end: vi.fn(),
    send: vi.fn(),
  };
  return { res, headers };
}

describe('csvToXlsx', () => {
  it('keeps numbers as numbers and identifiers as text', async () => {
    const file = await csvToXlsx(
      '\uFEFFday,variantSku,productTitle,units,sales\r\n2026-12-24,00123,1984,3,1299.50\r\n2026-12-25,456,"Tee, red",12,-5.00\r\n',
    );
    const sheet = sheetOf(file);
    expect(sheet).toMatch(/<v>1299\.5<\/v>/);
    expect(sheet).toMatch(/<v>-5<\/v>/);
    expect(sheet).toMatch(/<v>12<\/v>/);
    const text = textOf(file);
    for (const s of ['00123', '456', '1984', 'Tee, red', '2026-12-24']) expect(text).toContain(s);
    expect(text).not.toContain('\uFEFF');
  });

  it('writes formula-like text as plain text, without the CSV quote', async () => {
    const file = await csvToXlsx(`title,units\r\n'=HYPERLINK("x"),1\r\n`);
    expect(sheetOf(file)).not.toContain('<f>');
    expect(textOf(file)).toContain('=HYPERLINK');
    expect(textOf(file)).not.toContain("'=HYPERLINK");
  });

  it('does not round a column of long numbers', async () => {
    const file = await csvToXlsx('barcodes\r\n12345678901234567890\r\n');
    expect(textOf(file)).toContain('12345678901234567890');
  });

  it('works with only a header', async () => {
    expect((await csvToXlsx('day,units\r\n')).subarray(0, 2).toString()).toBe('PK');
  });

  it('refuses more rows than the limit', async () => {
    const csv = `n\n${'1\n'.repeat(XLSX_MAX_ROWS + 1)}`;
    await expect(csvToXlsx(csv)).rejects.toMatchObject({ code: 'EXPORT_TOO_LARGE', status: 422 });
  });

  it('builds the largest allowed sheet in a few seconds', async () => {
    const row =
      '2026-12-24,0192f3a1-0000-7000-8000-000000000000,Classic Cotton Tee,12,34,5,99.90\n';
    const t = performance.now();
    const file = await csvToXlsx(`day,productId,title,a,b,c,sales\n${row.repeat(XLSX_MAX_ROWS)}`);
    expect(file.length).toBeGreaterThan(100_000);
    expect(performance.now() - t).toBeLessThan(15_000);
  });
});

describe('sendTableExport', () => {
  it('streams CSV as before', async () => {
    const { res, headers } = fakeRes();
    await sendTableExport(res as object as Response, 'a', 'csv', (sink) => sink('x\n'));
    expect(headers['Content-Disposition']).toBe('attachment; filename="a.csv"');
    expect(res.write).toHaveBeenCalledWith('x\n');
    expect(res.end).toHaveBeenCalled();
  });

  it('sends no headers when making the workbook fails', async () => {
    const { res, headers } = fakeRes();
    const failing = sendTableExport(res as object as Response, 'a', 'xlsx', () =>
      Promise.reject(new Error('db down')),
    );
    await expect(failing).rejects.toThrow('db down');
    expect(headers).toEqual({});
  });

  it('knows the two formats only', () => {
    expect(exportFormatOf({ from: 'x' })).toBe('csv');
    expect(exportFormatOf({ format: 'xlsx' })).toBe('xlsx');
    expect(() => exportFormatOf({ format: 'pdf' })).toThrow();
  });
});
