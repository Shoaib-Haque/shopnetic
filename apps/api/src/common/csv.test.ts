import { describe, expect, it } from 'vitest';
import { parseCsv, stringifyCsv } from './csv.js';

describe('CSV Parser & Serializer', () => {
  it('parses standard unquoted CSV text', () => {
    const csv = 'sku,price,currency\nSKU-1,1000,USD\nSKU-2,2000,USD';
    const rows = parseCsv(csv);
    expect(rows).toEqual([
      ['sku', 'price', 'currency'],
      ['SKU-1', '1000', 'USD'],
      ['SKU-2', '2000', 'USD'],
    ]);
  });

  it('handles CRLF line endings', () => {
    const csv = 'a,b\r\n1,2\r\n3,4';
    expect(parseCsv(csv)).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('handles quotes with commas inside', () => {
    const csv = 'sku,title,price\nSKU-1,"Laptop, 16GB RAM",120000';
    expect(parseCsv(csv)).toEqual([
      ['sku', 'title', 'price'],
      ['SKU-1', 'Laptop, 16GB RAM', '120000'],
    ]);
  });

  it('handles escaped quotes inside quoted fields', () => {
    const csv = 'sku,desc\nSKU-1,"15"" Display with Retina"';
    expect(parseCsv(csv)).toEqual([
      ['sku', 'desc'],
      ['SKU-1', '15" Display with Retina'],
    ]);
  });

  it('handles multiline fields within quotes', () => {
    const csv = 'sku,notes\nSKU-1,"Line 1\nLine 2"';
    expect(parseCsv(csv)).toEqual([
      ['sku', 'notes'],
      ['SKU-1', 'Line 1\nLine 2'],
    ]);
  });

  it('stringifies rows with quotes when needed', () => {
    const input = [
      ['sku', 'notes', 'price'],
      ['SKU-1', 'Line 1, with comma', 1000],
      ['SKU-2', 'Display "15" inch', 2000],
    ];
    const csv = stringifyCsv(input);
    expect(csv).toBe(
      'sku,notes,price\nSKU-1,"Line 1, with comma",1000\nSKU-2,"Display ""15"" inch",2000',
    );

    // Round-trip verification
    expect(parseCsv(csv)).toEqual([
      ['sku', 'notes', 'price'],
      ['SKU-1', 'Line 1, with comma', '1000'],
      ['SKU-2', 'Display "15" inch', '2000'],
    ]);
  });
});
