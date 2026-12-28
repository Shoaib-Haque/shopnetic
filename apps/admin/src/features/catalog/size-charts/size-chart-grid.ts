import type { LocalizedText, SizeChartTable, SizeUnit } from '@shopnetic/contracts';

/** The table while staff edit it: ids keep the inputs in place when rows or columns go. */
export interface GridColumn {
  id: number;
  label: string;
  isMeasure: boolean;
  /** Other languages of the label, kept as they are. */
  stored: LocalizedText | null;
}
export interface GridRow {
  id: number;
  cells: string[];
}
export interface Grid {
  columns: GridColumn[];
  rows: GridRow[];
}

let nextId = 0;
const newId = (): number => (nextId += 1);

export const newColumn = (label = '', isMeasure = false): GridColumn => ({
  id: newId(),
  label,
  isMeasure,
  stored: null,
});
export const newRow = (cells: string[]): GridRow => ({ id: newId(), cells });

export const gridOf = (table: SizeChartTable): Grid => ({
  columns: table.columns.map((c) => ({
    ...newColumn(c.label.en ?? '', c.isMeasure),
    stored: c.label,
  })),
  rows: table.rows.map((cells) => newRow([...cells])),
});

export const tableOf = (grid: Grid): SizeChartTable => ({
  columns: grid.columns.map((c) => ({
    label: { ...c.stored, en: c.label.trim() },
    isMeasure: c.isMeasure,
  })),
  rows: grid.rows.map((r) => r.cells.map((cell) => cell.trim())),
});

export const removeColumn = (grid: Grid, index: number): Grid => ({
  columns: grid.columns.filter((_, i) => i !== index),
  rows: grid.rows.map((r) => ({ ...r, cells: r.cells.filter((_, i) => i !== index) })),
});

/** Common tables to start from; staff change the numbers to those of the shop's makers. */
export const SIZE_TEMPLATES: Record<
  'clothing' | 'shoes',
  { title: string; unit: SizeUnit; columns: [string, boolean][]; rows: string[][] }
> = {
  clothing: {
    title: 'Clothing sizes',
    unit: 'in',
    columns: [
      ['Size', false],
      ['Chest', true],
      ['Waist', true],
    ],
    rows: [
      ['XS', '33-35', '26-28'],
      ['S', '35-38', '28-31'],
      ['M', '38-41', '31-34'],
      ['L', '41-44', '34-37'],
      ['XL', '44-48', '37-41'],
    ],
  },
  shoes: {
    title: 'Shoe sizes',
    unit: 'cm',
    columns: [
      ['US', false],
      ['UK', false],
      ['EU', false],
      ['Foot length', true],
    ],
    rows: [
      ['7', '6', '40', '25'],
      ['8', '7', '41', '26'],
      ['9', '8', '42.5', '27'],
      ['10', '9', '44', '28'],
      ['11', '10', '45', '29'],
    ],
  },
};

export const templateGrid = (name: keyof typeof SIZE_TEMPLATES): Grid => ({
  columns: SIZE_TEMPLATES[name].columns.map(([label, isMeasure]) => newColumn(label, isMeasure)),
  rows: SIZE_TEMPLATES[name].rows.map((cells) => newRow([...cells])),
});
