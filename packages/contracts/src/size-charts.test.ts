import { describe, expect, it } from 'vitest';
import {
  convertMeasure,
  createSizeChartRequestSchema,
  parseMeasure,
  sizeChartTableSchema,
} from './size-charts.js';

const column = (en: string, isMeasure = false) => ({ label: { en }, isMeasure });
const table = (patch: object = {}) => ({
  columns: [column('Size'), column('Chest', true)],
  rows: [
    ['S', '35-38'],
    ['M', ''],
  ],
  ...patch,
});
const problems = (value: object): string[] => {
  const parsed = sizeChartTableSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
};

describe('size tables (plan/54 SR-T22)', () => {
  it('reads a number or a range, and nothing else', () => {
    expect(parseMeasure('33')).toEqual([33]);
    expect(parseMeasure(' 33.5 – 35 ')).toEqual([33.5, 35]);
    for (const bad of ['', 'M', '35-33', '0', '-5', '33/35', '1e3', '33-35-37', '1234']) {
      expect(parseMeasure(bad)).toBeNull();
    }
  });

  it('converts both ways, finer for small lengths, and leaves the typed unit alone', () => {
    expect(convertMeasure('33-35', 'in', 'cm')).toBe('84–89');
    expect(convertMeasure('84-89', 'cm', 'in')).toBe('33–35');
    expect(convertMeasure('25', 'cm', 'in')).toBe('9.8');
    expect(convertMeasure('9.8', 'in', 'cm')).toBe('24.9');
    expect(convertMeasure('33.25-35', 'in', 'in')).toBe('33.25–35');
  });

  it('takes a table with empty cells', () => {
    expect(problems(table())).toEqual([]);
  });

  it('points at the cell that is wrong', () => {
    expect(problems(table({ rows: [['S', 'wide']] }))).toEqual(['rows.0.1']);
    expect(problems(table({ rows: [['', '33']] }))).toEqual(['rows.0.0']);
    expect(
      problems(
        table({
          rows: [
            ['S', '33'],
            [' s ', '34'],
          ],
        }),
      ),
    ).toEqual(['rows.1.0']);
    expect(problems(table({ rows: [['S']] }))).toEqual(['rows.0']);
    expect(problems(table({ columns: [column('Size', true), column('Chest')] }))).toContain(
      'columns.0',
    );
    expect(
      problems(table({ columns: [column('Size'), column('x'.repeat(31))], rows: [['S', '']] })),
    ).toEqual(['columns.1']);
    expect(problems(table({ rows: [] }))).toEqual(['rows']);
  });

  it('needs a title', () => {
    const body = { categoryId: '01a22c12-0000-7000-8000-000000000001', unit: 'in', table: table() };
    expect(createSizeChartRequestSchema.safeParse({ ...body, title: { en: 'Tops' } }).success).toBe(
      true,
    );
    expect(createSizeChartRequestSchema.safeParse({ ...body, title: { en: ' ' } }).success).toBe(
      false,
    );
  });
});
