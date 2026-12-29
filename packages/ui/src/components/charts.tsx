'use client';

import type { ReactNode } from 'react';
import {
  Area,
  AreaChart as RechartsAreaChart,
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { cn } from '../lib/cn';

/** Semantic color tokens from `tokens.css` (works in both light and `.dark`). */
export type ChartColor = 'primary' | 'success' | 'warning' | 'destructive' | 'muted';

const COLOR_VAR: Record<ChartColor, string> = {
  primary: 'hsl(var(--primary))',
  success: 'hsl(var(--success))',
  warning: 'hsl(var(--warning))',
  destructive: 'hsl(var(--destructive))',
  muted: 'hsl(var(--muted-foreground))',
};

const DEFAULT_COLORS: readonly ChartColor[] = ['primary', 'success', 'warning', 'destructive'];

export type ChartDatum = Record<string, string | number>;

export interface BaseChartProps {
  data: readonly ChartDatum[];
  index: string;
  categories: readonly string[];
  valueFormatter?: ((value: number) => string) | undefined;
  colors?: readonly ChartColor[] | undefined;
  seriesLabels?: Record<string, string> | undefined;
  emptyLabel?: string | undefined;
  className?: string | undefined;
  height?: number | undefined;
  ariaLabel?: string | undefined;
}

export interface ChartTooltipPayloadItem {
  name?: string | number | undefined;
  value?: string | number | Array<string | number> | undefined;
  color?: string | undefined;
  dataKey?: string | number | undefined;
}

export interface ChartTooltipProps {
  active?: boolean | undefined;
  payload?: readonly ChartTooltipPayloadItem[] | undefined;
  label?: string | number | undefined;
  valueFormatter?: ((value: number) => string) | undefined;
  seriesLabels?: Record<string, string> | undefined;
}

/** Accessible, token-themed tooltip card matching `@shopnetic/ui` surfaces. */
export function ChartTooltip({
  active,
  payload,
  label,
  valueFormatter = (v) => String(v),
  seriesLabels,
}: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-[var(--radius-control)] border border-border bg-surface px-3 py-2 text-xs text-foreground shadow-2">
      {label !== undefined ? (
        <p className="mb-1.5 font-medium text-foreground">{String(label)}</p>
      ) : null}
      <ul className="space-y-1">
        {payload.map((entry, i) => {
          const key = String(entry.dataKey ?? entry.name ?? i);
          const displayName = seriesLabels?.[key] ?? String(entry.name ?? key);
          const numeric = typeof entry.value === 'number' ? entry.value : Number(entry.value ?? 0);
          const formatted = Number.isFinite(numeric)
            ? valueFormatter(numeric)
            : String(entry.value ?? '');
          return (
            <li key={key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: entry.color ?? COLOR_VAR.primary }}
                />
                <span>{displayName}</span>
              </span>
              <span className="font-medium tabular-nums text-foreground">{formatted}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export interface ChartDataTableProps {
  data: readonly ChartDatum[];
  index: string;
  categories: readonly string[];
  valueFormatter?: ((value: number) => string) | undefined;
  seriesLabels?: Record<string, string> | undefined;
  caption?: string | undefined;
}

/** Visually hidden table providing screen-reader access to every chart data point. */
export function ChartDataTable({
  data,
  index,
  categories,
  valueFormatter = (v) => String(v),
  seriesLabels,
  caption,
}: ChartDataTableProps) {
  if (data.length === 0) return null;
  return (
    // The box is hidden, not the table: a table keeps its full width and would widen the page.
    <div className="sr-only">
      <table>
        {caption ? <caption>{caption}</caption> : null}
        <thead>
          <tr>
            <th scope="col">{index}</th>
            {categories.map((cat) => (
              <th key={cat} scope="col">
                {seriesLabels?.[cat] ?? cat}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row, rIdx) => (
            <tr key={`${String(row[index] ?? rIdx)}-${rIdx}`}>
              <th scope="row">{String(row[index] ?? '')}</th>
              {categories.map((cat) => {
                const raw = row[cat];
                const num = typeof raw === 'number' ? raw : Number(raw ?? 0);
                return (
                  <td key={cat}>
                    {Number.isFinite(num) ? valueFormatter(num) : String(raw ?? '')}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChartFrame({
  className,
  height = 280,
  empty,
  emptyLabel,
  children,
}: {
  className?: string | undefined;
  height?: number | undefined;
  empty: boolean;
  emptyLabel?: string | undefined;
  children: ReactNode;
}) {
  if (empty) {
    return (
      <div
        className={cn(
          'flex items-center justify-center rounded-[var(--radius-card)] border border-border bg-surface text-sm text-muted-foreground',
          className,
        )}
        style={{ height }}
      >
        <span>{emptyLabel ?? '—'}</span>
      </div>
    );
  }
  return (
    <div className={cn('w-full text-foreground', className)} style={{ height }}>
      {children}
    </div>
  );
}

function resolveColor(colors: readonly ChartColor[], idx: number): string {
  const token = colors[idx % colors.length] ?? 'primary';
  return COLOR_VAR[token];
}

export function AreaChart({
  data,
  index,
  categories,
  valueFormatter = (v) => String(v),
  colors = DEFAULT_COLORS,
  seriesLabels,
  emptyLabel,
  className,
  height = 280,
  ariaLabel,
}: BaseChartProps) {
  const mutableData = data.map((d) => ({ ...d }));
  return (
    <div className="w-full" role={ariaLabel ? 'region' : undefined} aria-label={ariaLabel}>
      <ChartFrame
        className={className}
        height={height}
        empty={data.length === 0}
        emptyLabel={emptyLabel}
      >
        <ResponsiveContainer width="100%" height="100%">
          <RechartsAreaChart data={mutableData} margin={{ top: 8, right: 8, left: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis
              dataKey={index}
              tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={valueFormatter}
              tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              width={56}
            />
            <Tooltip
              content={<ChartTooltip valueFormatter={valueFormatter} seriesLabels={seriesLabels} />}
            />
            {categories.map((cat, idx) => {
              const stroke = resolveColor(colors, idx);
              return (
                <Area
                  key={cat}
                  type="monotone"
                  dataKey={cat}
                  name={seriesLabels?.[cat] ?? cat}
                  stroke={stroke}
                  fill={stroke}
                  fillOpacity={0.14}
                  strokeWidth={2}
                />
              );
            })}
          </RechartsAreaChart>
        </ResponsiveContainer>
      </ChartFrame>
      <ChartDataTable
        data={data}
        index={index}
        categories={categories}
        valueFormatter={valueFormatter}
        seriesLabels={seriesLabels}
        caption={ariaLabel}
      />
    </div>
  );
}

export function BarChart({
  data,
  index,
  categories,
  valueFormatter = (v) => String(v),
  colors = DEFAULT_COLORS,
  seriesLabels,
  emptyLabel,
  className,
  height = 280,
  ariaLabel,
}: BaseChartProps) {
  const mutableData = data.map((d) => ({ ...d }));
  return (
    <div className="w-full" role={ariaLabel ? 'region' : undefined} aria-label={ariaLabel}>
      <ChartFrame
        className={className}
        height={height}
        empty={data.length === 0}
        emptyLabel={emptyLabel}
      >
        <ResponsiveContainer width="100%" height="100%">
          <RechartsBarChart data={mutableData} margin={{ top: 8, right: 8, left: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis
              dataKey={index}
              tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={valueFormatter}
              tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              width={56}
            />
            <Tooltip
              content={<ChartTooltip valueFormatter={valueFormatter} seriesLabels={seriesLabels} />}
            />
            {categories.map((cat, idx) => (
              <Bar
                key={cat}
                dataKey={cat}
                name={seriesLabels?.[cat] ?? cat}
                fill={resolveColor(colors, idx)}
                radius={[4, 4, 0, 0]}
              />
            ))}
          </RechartsBarChart>
        </ResponsiveContainer>
      </ChartFrame>
      <ChartDataTable
        data={data}
        index={index}
        categories={categories}
        valueFormatter={valueFormatter}
        seriesLabels={seriesLabels}
        caption={ariaLabel}
      />
    </div>
  );
}
