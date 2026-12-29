import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AreaChart, BarChart, ChartDataTable, ChartTooltip } from './charts';

// Recharts' ResponsiveContainer relies on ResizeObserver / layout measurements unavailable in JSDOM.
vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div style={{ width: 640, height: 280 }}>{children}</div>
    ),
  };
});

afterEach(cleanup);

const SAMPLE = [
  { day: '2026-12-01', gross: 4500, units: 3 },
  { day: '2026-12-02', gross: 2500, units: 1 },
];

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

describe('UI charts (@shopnetic/ui)', () => {
  it('renders AreaChart and BarChart with data and ChartDataTable numbers', () => {
    const { container } = render(
      <div>
        <AreaChart
          ariaLabel="Sales trend"
          data={SAMPLE}
          index="day"
          categories={['gross']}
          valueFormatter={usd}
          seriesLabels={{ gross: 'Gross sales' }}
        />
        <BarChart
          ariaLabel="Units sold"
          data={SAMPLE}
          index="day"
          categories={['units']}
          seriesLabels={{ units: 'Units' }}
        />
      </div>,
    );

    expect(screen.getByRole('region', { name: 'Sales trend' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Units sold' })).toBeTruthy();
    // Visually hidden screen-reader tables contain the exact formatted data
    const tables = container.querySelectorAll('div.sr-only > table');
    expect(tables).toHaveLength(2);
    expect(tables[0]?.textContent).toContain('$45.00');
    expect(tables[0]?.textContent).toContain('$25.00');
    expect(tables[1]?.textContent).toContain('2026-12-01');
    expect(tables[1]?.textContent).toContain('3');
  });

  it('renders empty state cleanly for empty data', () => {
    render(
      <>
        <AreaChart data={[]} index="day" categories={['gross']} emptyLabel="No sales" />
        <BarChart data={[]} index="day" categories={['units']} emptyLabel="No units" />
      </>,
    );
    expect(screen.getByText('No sales')).toBeTruthy();
    expect(screen.getByText('No units')).toBeTruthy();
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });

  it('renders inside a .dark container and renders ChartTooltip + standalone ChartDataTable', () => {
    render(
      <div className="dark">
        <AreaChart
          ariaLabel="Dark sales"
          data={SAMPLE}
          index="day"
          categories={['gross']}
          valueFormatter={usd}
        />
        <ChartTooltip
          active
          label="2026-12-01"
          valueFormatter={usd}
          seriesLabels={{ gross: 'Gross sales' }}
          payload={[{ dataKey: 'gross', name: 'gross', value: 4500, color: 'hsl(var(--primary))' }]}
        />
        <ChartDataTable
          data={SAMPLE}
          index="day"
          categories={['gross']}
          valueFormatter={usd}
          caption="Export table"
        />
      </div>,
    );
    expect(screen.getByText('Gross sales')).toBeTruthy();
    expect(screen.getAllByText('$45.00').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Export table')).toBeTruthy();
  });
});
