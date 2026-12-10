'use client';

import { useTranslations } from 'next-intl';
import { ArrowDownRight, ArrowUpRight, Info } from 'lucide-react';
import type { ReportTile } from '@shopnetic/contracts';
import { cn } from '@shopnetic/ui';
import { formatCount, formatDeltaBps, formatMinorUsd } from './format';

function DeltaBadge({ bps, label, locale }: { bps: number | null; label: string; locale: string }) {
  const text = formatDeltaBps(bps, locale);
  const tone =
    bps === null || bps === 0
      ? 'text-muted-foreground'
      : bps > 0
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-destructive';

  return (
    <span className={cn('inline-flex items-center gap-0.5 text-xs font-medium tabular-nums', tone)}>
      {bps !== null && bps > 0 ? <ArrowUpRight className="h-3 w-3" aria-hidden="true" /> : null}
      {bps !== null && bps < 0 ? <ArrowDownRight className="h-3 w-3" aria-hidden="true" /> : null}
      <span>
        {text} {label}
      </span>
    </span>
  );
}

export function ReportTiles({
  tiles,
  locale,
  columnsClass = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
  nestedInLink = false,
}: {
  tiles: readonly ReportTile[];
  locale: string;
  columnsClass?: string;
  nestedInLink?: boolean;
}) {
  const t = useTranslations('reports');

  return (
    <div className={cn('grid gap-4', columnsClass)} data-testid="report-tiles">
      {tiles.map((tile) => {
        const label = t(`tiles.${tile.key}.label`);
        const info = t(`tiles.${tile.key}.info`);
        const formattedValue =
          tile.unit === 'money'
            ? formatMinorUsd(tile.value, locale)
            : formatCount(tile.value, locale);

        return (
          <div
            key={tile.key}
            data-testid={`report-tile-${tile.key}`}
            className="rounded-xl border bg-card p-5 shadow-sm space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-sm font-medium text-muted-foreground">
              <span>{label}</span>
              <span
                role="img"
                aria-label={info}
                title={info}
                {...(nestedInLink ? {} : { tabIndex: 0 })}
                className="inline-flex items-center justify-center rounded-full p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
              {formattedValue}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <DeltaBadge
                bps={tile.deltaPreviousBps}
                label={t('deltas.vsPrevious')}
                locale={locale}
              />
              <DeltaBadge
                bps={tile.deltaLastYearBps}
                label={t('deltas.vsLastYear')}
                locale={locale}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
