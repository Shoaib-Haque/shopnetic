'use client';

import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  SIZE_CHART_CELL_MAX,
  SIZE_CHART_COLUMNS_MAX,
  SIZE_CHART_LABEL_MAX,
  SIZE_CHART_ROWS_MAX,
  SIZE_CHART_TITLE_MAX,
  createSizeChartRequestSchema,
  sizeUnitSchema,
  updateSizeChartRequestSchema,
  type SizeChart,
  type SizeUnit,
} from '@shopnetic/contracts';
import {
  AsyncMultiSelect,
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type AsyncMultiSelectOption,
} from '@shopnetic/ui';
import { FormModal } from '@/components/crud/form-modal';
import { AdminApiError } from '@/features/admin-api/client';
import { listBrandsPage } from '@/features/catalog/brands/api';
import { listCategoriesPage } from '@/features/catalog/categories/api';
import { catalogErrorKey } from '@/features/catalog/error-copy';
import { createSizeChart, updateSizeChart } from './api';
import {
  SIZE_TEMPLATES,
  gridOf,
  newColumn,
  newRow,
  removeColumn,
  tableOf,
  templateGrid,
  type Grid,
} from './size-chart-grid';

interface Values {
  category: AsyncMultiSelectOption[];
  brand: AsyncMultiSelectOption[];
  title: string;
  unit: SizeUnit;
  grid: Grid;
}

const valuesOf = (chart: SizeChart | null): Values =>
  chart
    ? {
        category: [{ id: chart.categoryId, label: chart.categoryName.en ?? chart.categoryId }],
        brand: chart.brandId ? [{ id: chart.brandId, label: chart.brandName ?? '' }] : [],
        title: chart.title.en ?? '',
        unit: chart.unit,
        grid: gridOf(chart.table),
      }
    : {
        category: [],
        brand: [],
        title: SIZE_TEMPLATES.clothing.title,
        unit: SIZE_TEMPLATES.clothing.unit,
        grid: templateGrid('clothing'),
      };

/** Create, edit or (archived) view one size table (plan/54 SR-T22). Mount it only while open. */
export function SizeChartFormModal({
  chart,
  onClose,
  onSaved,
  onConflict,
}: {
  chart: SizeChart | null;
  onClose: () => void;
  onSaved: (chart: SizeChart) => void;
  onConflict: () => void;
}) {
  const t = useTranslations('catalog.sizeCharts.form');
  const tc = useTranslations('catalog');
  const [initial] = useState(() => valuesOf(chart));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<ReadonlySet<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const readOnly = chart !== null && chart.deletedAt !== null;
  const { columns, rows } = values.grid;

  const set = (change: Partial<Values>): void => {
    setValues((prev) => ({ ...prev, ...change }));
    setErrors(new Set());
    setFormError(null);
  };
  const setGrid = (change: Partial<Grid>): void => set({ grid: { ...values.grid, ...change } });
  const setCell = (r: number, c: number, text: string): void =>
    setGrid({
      rows: rows.map((row, i) =>
        i === r ? { ...row, cells: row.cells.map((cell, j) => (j === c ? text : cell)) } : row,
      ),
    });
  const setColumn = (c: number, change: { label?: string; isMeasure?: boolean }): void =>
    setGrid({ columns: columns.map((col, i) => (i === c ? { ...col, ...change } : col)) });

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (saving || readOnly) return;
    const fields = {
      title: { ...chart?.title, en: values.title.trim() },
      unit: values.unit,
      table: tableOf(values.grid),
    };
    const parsed = chart
      ? updateSizeChartRequestSchema.safeParse({ ...fields, expectedUpdatedAt: chart.updatedAt })
      : createSizeChartRequestSchema.safeParse({
          ...fields,
          categoryId: values.category[0]?.id,
          brandId: values.brand[0]?.id ?? null,
        });
    if (!parsed.success) {
      // `table.rows.2.1` → `rows.2.1`; everything below a title or label counts for its field.
      const paths = parsed.error.issues.map((i) =>
        i.path[0] === 'table'
          ? i.path.slice(1, i.path[1] === 'columns' ? 3 : 4).join('.')
          : String(i.path[0]),
      );
      setErrors(new Set(paths));
      setFormError(t('errors.fix'));
      return;
    }
    setSaving(true);
    setErrors(new Set());
    setFormError(null);
    try {
      onSaved(
        'expectedUpdatedAt' in parsed.data && chart
          ? await updateSizeChart(chart.id, parsed.data)
          : await createSizeChart(createSizeChartRequestSchema.parse(parsed.data)),
      );
    } catch (err) {
      const code = err instanceof AdminApiError ? err.code : undefined;
      if (code === 'CONFLICT') {
        onConflict();
        return;
      }
      const missing = err instanceof AdminApiError ? (err.details?.errors ?? []) : [];
      setErrors(new Set(missing.map((f) => f.field)));
      setFormError(missing.length > 0 ? t('errors.fix') : tc(catalogErrorKey(code)));
      setSaving(false);
    }
  }

  const picker = (
    field: 'category' | 'brand',
    loadOptions: (q: string) => Promise<AsyncMultiSelectOption[]>,
  ) => (
    <Field
      label={t(field)}
      htmlFor={`size-${field}`}
      hint={t(`${field}Hint`)}
      error={errors.has(`${field}Id`) ? t(`errors.${field}`) : undefined}
    >
      <AsyncMultiSelect
        id={`size-${field}`}
        max={1}
        value={values[field]}
        disabled={readOnly || chart !== null}
        invalid={errors.has(`${field}Id`)}
        onChange={(next) => set({ [field]: next })}
        loadOptions={loadOptions}
        labels={{
          add: t('picker.choose'),
          searchPlaceholder: t('picker.search'),
          empty: t('picker.empty'),
          loading: t('picker.loading'),
          error: t('picker.error'),
          remove: (label) => t('picker.remove', { label }),
        }}
      />
    </Field>
  );

  const gridErrors = [...errors].filter((e) => e.startsWith('rows') || e.startsWith('columns'));

  return (
    <FormModal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t(readOnly ? 'viewTitle' : chart ? 'editTitle' : 'createTitle')}
      onSubmit={(e) => void submit(e)}
      submitting={saving}
      submitLabel={t('save')}
      readOnly={readOnly}
      dirty={JSON.stringify(values) !== JSON.stringify(initial)}
      size="xl"
    >
      <fieldset disabled={readOnly} className="contents">
        {formError && (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {formError}
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {picker('category', loadCategories)}
          {picker('brand', loadBrands)}
          <Field
            label={t('title')}
            htmlFor="size-title"
            error={
              errors.has('title') ? t('errors.title', { max: SIZE_CHART_TITLE_MAX }) : undefined
            }
          >
            <Input
              id="size-title"
              value={values.title}
              maxLength={SIZE_CHART_TITLE_MAX}
              aria-invalid={errors.has('title')}
              onChange={(e) => set({ title: e.target.value })}
            />
          </Field>
          <Field label={t('unit')} htmlFor="size-unit" hint={t('unitHint')}>
            <Select
              value={values.unit}
              disabled={readOnly}
              onValueChange={(v) => set({ unit: sizeUnitSchema.catch(values.unit).parse(v) })}
            >
              <SelectTrigger id="size-unit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sizeUnitSchema.options.map((u) => (
                  <SelectItem key={u} value={u}>
                    {t(`units.${u}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        {!chart && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t('startFrom')}</span>
            {(['clothing', 'shoes'] as const).map((name) => (
              <Button
                key={name}
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  set({
                    title: SIZE_TEMPLATES[name].title,
                    unit: SIZE_TEMPLATES[name].unit,
                    grid: templateGrid(name),
                  })
                }
              >
                {t(`templates.${name}`)}
              </Button>
            ))}
          </div>
        )}

        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t('gridHint')}</p>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-max border-collapse text-sm">
              <thead>
                <tr className="border-b bg-muted/40 align-top">
                  {columns.map((column, c) => (
                    <th key={column.id} scope="col" className="min-w-32 p-2 text-left font-normal">
                      <div className="flex items-center gap-1">
                        <Input
                          value={column.label}
                          maxLength={SIZE_CHART_LABEL_MAX}
                          aria-label={t('columnName', { n: c + 1 })}
                          aria-invalid={errors.has(`columns.${c}`)}
                          onChange={(e) => setColumn(c, { label: e.target.value })}
                        />
                        {c > 0 && columns.length > 2 && !readOnly && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={t('removeColumn', { name: column.label || c + 1 })}
                            onClick={() => set({ grid: removeColumn(values.grid, c) })}
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        )}
                      </div>
                      {c === 0 ? (
                        <p className="mt-2 text-xs text-muted-foreground">{t('firstColumn')}</p>
                      ) : (
                        <label className="mt-2 flex items-center gap-2 text-xs">
                          <Checkbox
                            checked={column.isMeasure}
                            disabled={readOnly}
                            onCheckedChange={(on) => setColumn(c, { isMeasure: on === true })}
                          />
                          {t('isMeasure')}
                        </label>
                      )}
                    </th>
                  ))}
                  <th className="w-10 p-2">
                    <span className="sr-only">{t('rowActions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr key={row.id} className="border-b last:border-0">
                    {row.cells.map((cell, c) => (
                      <td key={columns[c]?.id ?? c} className="p-2">
                        <Input
                          value={cell}
                          maxLength={SIZE_CHART_CELL_MAX}
                          aria-label={t('cell', {
                            column: columns[c]?.label || c + 1,
                            row: r + 1,
                          })}
                          aria-invalid={errors.has(`rows.${r}.${c}`)}
                          onChange={(e) => setCell(r, c, e.target.value)}
                        />
                      </td>
                    ))}
                    <td className="p-2">
                      {rows.length > 1 && !readOnly && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={t('removeRow', { n: r + 1 })}
                          onClick={() => setGrid({ rows: rows.filter((_, i) => i !== r) })}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {gridErrors.length > 0 && <p className="text-sm text-destructive">{t('errors.grid')}</p>}
          {!readOnly && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={rows.length >= SIZE_CHART_ROWS_MAX}
                onClick={() => setGrid({ rows: [...rows, newRow(columns.map(() => ''))] })}
              >
                <Plus className="mr-1 size-4" aria-hidden />
                {t('addRow')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={columns.length >= SIZE_CHART_COLUMNS_MAX}
                onClick={() =>
                  setGrid({
                    columns: [...columns, newColumn('', true)],
                    rows: rows.map((row) => ({ ...row, cells: [...row.cells, ''] })),
                  })
                }
              >
                <Plus className="mr-1 size-4" aria-hidden />
                {t('addColumn')}
              </Button>
            </div>
          )}
        </div>
      </fieldset>
    </FormModal>
  );
}

async function loadCategories(q: string): Promise<AsyncMultiSelectOption[]> {
  const page = await listCategoriesPage({ ...(q ? { q } : {}), limit: 20 });
  return page.categories.map((c) => ({ id: c.id, label: c.name.en ?? c.slug, sublabel: c.slug }));
}

async function loadBrands(q: string): Promise<AsyncMultiSelectOption[]> {
  const page = await listBrandsPage({ ...(q ? { q } : {}), limit: 20 });
  return page.brands.map((b) => ({ id: b.id, label: b.name, sublabel: b.slug }));
}
