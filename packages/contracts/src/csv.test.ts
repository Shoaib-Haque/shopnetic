import { describe, expect, it } from 'vitest';
import { safeCsvText, stringifyCsv } from './csv.js';

describe('safeCsvText & stringifyCsv (CM-T40)', () => {
  it('prefixes a single quote when a cell starts with a formula character', () => {
    expect(safeCsvText('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(safeCsvText('+123')).toBe("'+123");
    expect(safeCsvText('-123')).toBe("'-123");
    expect(safeCsvText('@cmd')).toBe("'@cmd");
    expect(safeCsvText('\tlead')).toBe("'\tlead");
    expect(safeCsvText('\rlead')).toBe("'\rlead");
    expect(safeCsvText('\nlead')).toBe("'\nlead");
  });

  it('leaves normal text and numbers untouched', () => {
    expect(safeCsvText('Winter Jacket')).toBe('Winter Jacket');
    expect(safeCsvText('12.50')).toBe('12.50');
    expect(safeCsvText('')).toBe('');
  });

  it('keeps commas, quotes, and decimal money formats intact through stringifyCsv', () => {
    const csv = stringifyCsv([
      ['Title', 'Sales', 'Discount'],
      [safeCsvText('=HYPERLINK("http://x","click")'), '120.00', '40.00'],
      [safeCsvText('Coat, "Warm"'), '60.00', '-5.00'],
    ]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('Title,Sales,Discount');
    expect(lines[1]).toBe('"\'=HYPERLINK(""http://x"",""click"")",120.00,40.00');
    expect(lines[2]).toBe('"Coat, ""Warm""",60.00,-5.00');
  });
});
