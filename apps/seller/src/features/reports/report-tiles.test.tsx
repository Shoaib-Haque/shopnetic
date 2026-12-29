import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReportTile } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { ReportTiles } from './report-tiles';

afterEach(cleanup);

function tile(
  key: string,
  deltaPreviousBps: number | null,
  deltaLastYearBps: number | null,
): ReportTile {
  return {
    key,
    unit: 'money',
    value: '10000',
    previous: '5000',
    lastYear: '8000',
    deltaPreviousBps,
    deltaLastYearBps,
  };
}

describe('ReportTiles delta colours (RV-154)', () => {
  it('colours rising refunds as bad (destructive) and falling refunds as good (emerald)', () => {
    renderSeller(
      <ReportTiles
        locale="en"
        tiles={[tile('refunds', 255600, -1500), tile('grossSales', 2500, -1000)]}
      />,
    );

    const refunds = screen.getByTestId('report-tile-refunds');
    const refundsUp = within(refunds).getByText(/vs prev/i).parentElement;
    const refundsDown = within(refunds).getByText(/vs last year/i).parentElement;
    expect(refundsUp).toHaveClass('text-destructive');
    expect(refundsDown).toHaveClass('text-emerald-700');

    const gross = screen.getByTestId('report-tile-grossSales');
    const grossUp = within(gross).getByText(/vs prev/i).parentElement;
    const grossDown = within(gross).getByText(/vs last year/i).parentElement;
    expect(grossUp).toHaveClass('text-emerald-700');
    expect(grossDown).toHaveClass('text-destructive');
  });

  it('keeps flat and unavailable deltas muted even on refunds', () => {
    renderSeller(<ReportTiles locale="en" tiles={[tile('refunds', 0, null)]} />);
    const refunds = screen.getByTestId('report-tile-refunds');
    expect(within(refunds).getByText(/vs prev/i).parentElement).toHaveClass(
      'text-muted-foreground',
    );
    expect(within(refunds).getByText(/vs last year/i).parentElement).toHaveClass(
      'text-muted-foreground',
    );
  });
});
