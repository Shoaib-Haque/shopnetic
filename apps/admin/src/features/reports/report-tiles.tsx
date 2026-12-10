'use client';

import type { ReportTile } from '@shopnetic/contracts';

export function formatMinorMoney(minor: string | number | null | undefined): string {
  if (minor === null || minor === undefined) return '—';
  const n = typeof minor === 'number' ? BigInt(minor) : BigInt(minor);
  const sign = n < 0n ? '-' : '';
  const abs = n < 0n ? -n : n;
  const whole = abs / 100n;
  const cents = abs % 100n;
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}$${wholeFormatted}.${cents.toString().padStart(2, '0')}`;
}

export function formatTileValue(tile: ReportTile): string {
  if (tile.value === null) return '—';
  if (tile.unit === 'money') return formatMinorMoney(tile.value);
  if (tile.unit === 'hours') return `${tile.value}h`;
  return tile.value.toLocaleString('en-US');
}

export function formatDeltaBps(bps: number | null): string | null {
  if (bps === null) return null;
  const sign = bps > 0 ? '+' : bps < 0 ? '-' : '';
  const abs = Math.abs(bps);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}${whole}.${String(frac).padStart(2, '0')}%`;
}

export function ReportTiles({
  tiles,
  labelForKey,
  vsPreviousLabel,
  vsLastYearLabel,
}: {
  tiles: ReportTile[];
  labelForKey: (key: string) => string;
  vsPreviousLabel: string;
  vsLastYearLabel: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {tiles.map((tile) => {
        const prevDelta = formatDeltaBps(tile.deltaPreviousBps);
        const lyDelta = formatDeltaBps(tile.deltaLastYearBps);
        return (
          <div
            key={tile.key}
            data-testid={`report-tile-${tile.key}`}
            className="rounded-lg border border-border bg-card p-3.5 shadow-sm"
          >
            <p className="text-xs font-medium text-muted-foreground">{labelForKey(tile.key)}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">
              {formatTileValue(tile)}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
              {prevDelta !== null && (
                <span
                  className={
                    (tile.deltaPreviousBps ?? 0) > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : (tile.deltaPreviousBps ?? 0) < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : ''
                  }
                >
                  {prevDelta} {vsPreviousLabel}
                </span>
              )}
              {lyDelta !== null && (
                <span>
                  {lyDelta} {vsLastYearLabel}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
