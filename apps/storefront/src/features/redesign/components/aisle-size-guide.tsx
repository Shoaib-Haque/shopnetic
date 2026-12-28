'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Ruler } from 'lucide-react';
import {
  convertMeasure,
  sizeUnitSchema,
  type FitSummary,
  type PublicSizeChart,
  type ReviewFitVote,
  type SizeUnit,
} from '@shopnetic/contracts';
import { Modal, ModalContent, ModalTitle, cn } from '@shopnetic/ui';
import { localized } from '@/lib/localized';

/** The answer most buyers gave; on a tie the calmer one, "true to size", comes first. */
export function mainFit(fit: FitSummary): { vote: ReviewFitVote; votes: number; total: number } {
  const answers: { vote: ReviewFitVote; votes: number }[] = [
    { vote: 'true_to_size', votes: fit.trueToSize },
    { vote: 'runs_small', votes: fit.runsSmall },
    { vote: 'runs_large', votes: fit.runsLarge },
  ];
  const total = answers.reduce((sum, a) => sum + a.votes, 0);
  const top = answers.reduce((best, a) => (a.votes > best.votes ? a : best));
  return { ...top, total };
}

/**
 * Size tables staff made for this category, a brand's own first, and how buyers say it fits
 * (plan/54 SR-T22). Without a table there is nothing to show.
 */
export function AisleSizeGuide({
  charts,
  fit,
}: {
  charts: readonly PublicSizeChart[];
  fit: FitSummary | null;
}) {
  const t = useTranslations('catalog.redesign.sizes');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [unit, setUnit] = useState<SizeUnit>('in');

  if (charts.length === 0) return null;
  const hasMeasures = charts.some((c) => c.table.columns.some((column) => column.isMeasure));
  const top = fit && mainFit(fit);

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-semibold text-[var(--link)] underline underline-offset-4 hover:decoration-2"
      >
        <Ruler className="size-4" aria-hidden="true" />
        {t('title')}
      </button>
      {top ? (
        <p className="text-sm text-[var(--soft)]">
          <strong className="text-[var(--ink)]">{t(`fit.${top.vote}`)}</strong>{' '}
          {t('fitVotes', { votes: top.votes, total: top.total })}
        </p>
      ) : null}

      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent className="max-w-xl rounded-2xl p-6">
          <div className="mb-4 pr-8">
            <ModalTitle className="aisle-heading text-2xl">{t('title')}</ModalTitle>
          </div>

          {hasMeasures ? (
            <div
              role="group"
              aria-label={t('units')}
              className="mb-4 inline-flex w-fit rounded-full bg-[var(--mist)] p-1 text-xs font-semibold"
            >
              {sizeUnitSchema.options.map((u) => (
                <button
                  key={u}
                  type="button"
                  aria-pressed={unit === u}
                  onClick={() => setUnit(u)}
                  className={cn(
                    'min-h-9 rounded-full px-3 py-1.5 transition',
                    unit === u ? 'bg-[var(--ink)] text-[var(--paper)]' : 'text-[var(--soft)]',
                  )}
                >
                  {t(u === 'in' ? 'inches' : 'centimetres')}
                </button>
              ))}
            </div>
          ) : null}

          <div className="space-y-6">
            {charts.map((chart) => (
              <div
                key={chart.id}
                className="overflow-x-auto"
                tabIndex={0}
                role="group"
                aria-label={localized(chart.title, locale, t('title'))}
              >
                <table className="w-full border-collapse text-sm tabular-nums">
                  <caption className="mb-1 text-left font-semibold text-[var(--ink)]">
                    {localized(chart.title, locale, t('title'))}
                    {chart.brandName ? (
                      <span className="ml-2 font-normal text-[var(--soft)]">
                        {t('brandTable', { brand: chart.brandName })}
                      </span>
                    ) : null}
                  </caption>
                  <thead>
                    <tr className="border-b border-[var(--line)] text-left text-xs uppercase text-[var(--soft)]">
                      {chart.table.columns.map((column, c) => {
                        const label = localized(column.label, locale, '');
                        return (
                          <th key={c} scope="col" className="py-2 pr-3">
                            {column.isMeasure
                              ? t('measureColumn', { label, unit: t(unit) })
                              : label}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {chart.table.rows.map((row) => (
                      <tr key={row[0]} className="border-b border-[var(--line)]/60">
                        {row.map((cell, c) =>
                          c === 0 ? (
                            <th key={c} scope="row" className="py-2.5 pr-3 text-left font-bold">
                              {cell}
                            </th>
                          ) : (
                            <td key={c} className="py-2.5 pr-3">
                              {cell === ''
                                ? '–'
                                : chart.table.columns[c]?.isMeasure
                                  ? convertMeasure(cell, chart.unit, unit)
                                  : cell}
                            </td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </ModalContent>
      </Modal>
    </div>
  );
}
