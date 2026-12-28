import { z } from 'zod';
import { localizedTextSchema } from './catalog.js';

/** plan/54 SR-T22: size tables per category, a brand's own on top, edited by staff. */

export const SIZE_CHART_COLUMNS_MAX = 8;
export const SIZE_CHART_ROWS_MAX = 40;
export const SIZE_CHART_TITLE_MAX = 80;
export const SIZE_CHART_LABEL_MAX = 30;
export const SIZE_CHART_CELL_MAX = 20;
/** The fit result shows from this many votes (SR-D16). */
export const FIT_VOTES_MIN = 5;

export const sizeUnitSchema = z.enum(['in', 'cm']);
export type SizeUnit = z.infer<typeof sizeUnitSchema>;

const NUMBER = String.raw`\d{1,3}(?:\.\d{1,2})?`;
const MEASURE = new RegExp(`^(${NUMBER})(?:\\s*[-–]\\s*(${NUMBER}))?$`);

/** "33" → [33]; "33 - 35.5" → [33, 35.5]; anything else → null. */
export function parseMeasure(cell: string): number[] | null {
  const match = MEASURE.exec(cell.trim());
  if (!match) return null;
  const numbers = match.slice(1).flatMap((n) => (n === undefined ? [] : [Number(n)]));
  const [from = 0, to = from] = numbers;
  return from > 0 && to >= from ? numbers : null;
}

/** A tape measure is not finer than this: small lengths to 0.1, body sizes to 0.5 in or 1 cm. */
function roundLength(value: number, unit: SizeUnit): number {
  const step = unit === 'cm' ? (value >= 50 ? 1 : 0.1) : value >= 20 ? 0.5 : 0.1;
  return Number((Math.round(value / step) * step).toFixed(1));
}

/** A measurement in the unit the buyer chose. The unit it was typed in is never changed. */
export function convertMeasure(cell: string, from: SizeUnit, to: SizeUnit): string {
  const numbers = parseMeasure(cell);
  if (!numbers) return cell;
  const shown =
    from === to ? numbers : numbers.map((n) => roundLength(to === 'cm' ? n * 2.54 : n / 2.54, to));
  return shown.join('–');
}

const columnSchema = z.object({
  label: localizedTextSchema,
  /** A length: shown in inches or centimetres. Others ("US", "Size") are shown as typed. */
  isMeasure: z.boolean(),
});

export const sizeChartTableSchema = z
  .object({
    columns: z.array(columnSchema).min(2).max(SIZE_CHART_COLUMNS_MAX),
    /** The first cell names the size; the others may be empty. */
    rows: z
      .array(z.array(z.string().trim().max(SIZE_CHART_CELL_MAX)))
      .min(1)
      .max(SIZE_CHART_ROWS_MAX),
  })
  .superRefine(({ columns, rows }, ctx) => {
    const issue = (path: (string | number)[], message: string): void =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
    columns.forEach((column, i) => {
      const label = column.label.en?.trim() ?? '';
      if (!label || label.length > SIZE_CHART_LABEL_MAX) {
        issue(['columns', i], `Enter a column name of at most ${SIZE_CHART_LABEL_MAX} characters`);
      }
    });
    if (columns[0]?.isMeasure) issue(['columns', 0], 'The first column names the size');
    const seen = new Set<string>();
    rows.forEach((row, r) => {
      if (row.length !== columns.length) issue(['rows', r], 'Every row needs one cell per column');
      const size = row[0]?.toLowerCase() ?? '';
      if (!size) issue(['rows', r, 0], 'Enter the size');
      else if (seen.has(size)) issue(['rows', r, 0], 'This size is already in the table');
      seen.add(size);
      row.forEach((cell, c) => {
        if (columns[c]?.isMeasure && cell && !parseMeasure(cell)) {
          issue(['rows', r, c], 'Enter a number or a range, for example 33 or 33-35');
        }
      });
    });
  });
export type SizeChartTable = z.infer<typeof sizeChartTableSchema>;

const sizeChartFieldsSchema = z.object({
  title: localizedTextSchema.refine(
    (title) => {
      const text = title.en?.trim() ?? '';
      return text.length > 0 && text.length <= SIZE_CHART_TITLE_MAX;
    },
    { message: `Enter a title of at most ${SIZE_CHART_TITLE_MAX} characters` },
  ),
  unit: sizeUnitSchema,
  table: sizeChartTableSchema,
});

export const createSizeChartRequestSchema = sizeChartFieldsSchema.extend({
  categoryId: z.string().uuid(),
  brandId: z.string().uuid().nullable().default(null),
});
export type CreateSizeChartRequest = z.infer<typeof createSizeChartRequestSchema>;

/** Category and brand stay as they were: a table for another place is a new table. */
export const updateSizeChartRequestSchema = sizeChartFieldsSchema.extend({
  expectedUpdatedAt: z.string().datetime(),
});
export type UpdateSizeChartRequest = z.infer<typeof updateSizeChartRequestSchema>;

export const sizeChartListStatusSchema = z.enum(['active', 'archived', 'all']);
export type SizeChartListStatus = z.infer<typeof sizeChartListStatusSchema>;

export const sizeChartSchema = z.object({
  id: z.string().uuid(),
  categoryId: z.string().uuid(),
  categoryName: localizedTextSchema,
  brandId: z.string().uuid().nullable(),
  brandName: z.string().nullable(),
  title: localizedTextSchema,
  unit: sizeUnitSchema,
  table: sizeChartTableSchema,
  deletedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SizeChart = z.infer<typeof sizeChartSchema>;

/** On the product page: the brand's own table first, then the general one of the category. */
export const publicSizeChartSchema = sizeChartSchema.pick({
  id: true,
  brandName: true,
  title: true,
  unit: true,
  table: true,
});
export type PublicSizeChart = z.infer<typeof publicSizeChartSchema>;

/** `null` on the product until there are `FIT_VOTES_MIN` votes. */
export const fitSummarySchema = z.object({
  runsSmall: z.number().int().nonnegative(),
  trueToSize: z.number().int().nonnegative(),
  runsLarge: z.number().int().nonnegative(),
});
export type FitSummary = z.infer<typeof fitSummarySchema>;
