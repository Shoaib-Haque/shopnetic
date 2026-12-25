'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import {
  REPORT_MAX_RANGE_DAYS,
  shippingCostsQuerySchema,
  shippingCostsReportSchema,
  type ShippingCostsReport,
  type ExportFormat,
} from '@shopnetic/contracts';
import { Button, Field, Input, notify } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { ScrollLoadError, ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { AdminApiError, adminApi } from '@/features/admin-api/client';
import { formatMinorMoney } from '@/features/reports/report-tiles';
import { computePresetRange, downloadCsv, type ReportPreset } from '@/features/reports/reports-api';

const PRESETS: Exclude<ReportPreset, 'custom'>[] = ['last7', 'last30', 'thisMonth', 'lastMonth'];

interface Range {
  from: string;
  to: string;
}

const isOffline = (err: unknown): boolean =>
  navigator.onLine === false ||
  err instanceof TypeError ||
  (err instanceof AdminApiError && err.status === 0);

/** plan/50 SH-T83: shipping and return fees against label costs, per zone. */
export function ShippingCostsView() {
  const t = useTranslations('shipping.costs');
  const tPresets = useTranslations('reports.presets');
  const id = useId();
  const [preset, setPreset] = useState<ReportPreset>('last30');
  const [range, setRange] = useState<Range>(() => rangeOf('last30'));
  const [draft, setDraft] = useState<Range>(range);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [report, setReport] = useState<ShippingCostsReport | null>(null);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [downloading, setDownloading] = useState<ExportFormat | null>(null);
  const downloadingRef = useRef(false);
  const requestNo = useRef(0);

  const load = useCallback(async () => {
    const no = ++requestNo.current;
    setReport(null); // other days never show the old numbers
    setError(null);
    try {
      const raw = await adminApi<unknown>(`/shipping/costs?${new URLSearchParams({ ...range })}`);
      const next = shippingCostsReportSchema.parse(raw);
      if (no === requestNo.current) setReport(next);
    } catch (err: unknown) {
      if (no === requestNo.current) setError(isOffline(err) ? 'offline' : 'failed');
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);

  function choose(next: Exclude<ReportPreset, 'custom'>) {
    const days = rangeOf(next);
    setPreset(next);
    setDraft(days);
    setRange(days);
    setRangeError(null);
  }

  function applyDraft(e: FormEvent) {
    e.preventDefault();
    if (!draft.from || !draft.to) return setRangeError(t('errors.missing'));
    if (draft.from > draft.to) return setRangeError(t('errors.order'));
    if (!shippingCostsQuerySchema.safeParse(draft).success) {
      return setRangeError(t('errors.max', { max: REPORT_MAX_RANGE_DAYS }));
    }
    setRangeError(null);
    setPreset('custom');
    setRange({ ...draft });
  }

  async function download(format: ExportFormat) {
    if (downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloading(format);
    try {
      await downloadCsv(
        `/api/admin/shipping/costs/export?${new URLSearchParams({ ...range, format })}`,
        `shopnetic-shipping-costs-${range.from}-${range.to}.${format}`,
      );
    } catch (err: unknown) {
      const key = isOffline(err)
        ? 'csvOffline'
        : err instanceof AdminApiError && err.code === 'RATE_LIMITED'
          ? 'rateLimited'
          : 'csvFailed';
      notify.error(t(`errors.${key}`), 5000);
    } finally {
      downloadingRef.current = false;
      setDownloading(null);
    }
  }

  const cell = 'px-4 py-3 text-right tabular-nums';

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('intro')} />

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('range')}>
          {PRESETS.map((p) => (
            <Button
              key={p}
              variant={preset === p ? 'primary' : 'outline'}
              aria-pressed={preset === p}
              className="min-h-11"
              onClick={() => choose(p)}
            >
              {tPresets(p)}
            </Button>
          ))}
        </div>
        <form className="flex flex-wrap items-end gap-3" onSubmit={applyDraft} noValidate>
          {(['from', 'to'] as const).map((side) => (
            <div key={side} className="w-40">
              <Field label={t(side)} htmlFor={`${id}-${side}`}>
                <Input
                  id={`${id}-${side}`}
                  type="date"
                  className="min-h-11"
                  value={draft[side]}
                  aria-invalid={rangeError !== null}
                  onChange={(e) => {
                    const { value } = e.target;
                    setDraft((d) => ({ ...d, [side]: value }));
                  }}
                />
              </Field>
            </div>
          ))}
          <Button type="submit" variant="outline" className="min-h-11">
            {t('apply')}
          </Button>
        </form>
        {(['csv', 'xlsx'] as const).map((format) => (
          <Button
            key={format}
            variant="outline"
            className="min-h-11 gap-1.5"
            loading={downloading === format}
            disabled={downloading !== null || !report || report.rows.length === 0}
            onClick={() => void download(format)}
          >
            <Download className="h-4 w-4" aria-hidden />
            {t(format)}
          </Button>
        ))}
      </div>
      {rangeError ? (
        <p role="alert" className="text-sm text-destructive">
          {rangeError}
        </p>
      ) : null}

      {!report ? (
        error ? (
          <ScrollLoadError onRetry={() => void load()} message={t(`errors.${error}`)} />
        ) : (
          <ScrollLoadSkeleton />
        )
      ) : report.rows.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
          {t('empty')}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3">
                  {t('columns.zone')}
                </th>
                {(['outboundFees', 'returnFees', 'labelCost', 'labels', 'margin'] as const).map(
                  (c) => (
                    <th key={c} scope="col" className="px-4 py-3 text-right">
                      {t(`columns.${c}`)}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.rows.map((r) => (
                <tr key={r.zoneId ?? 'none'}>
                  <th scope="row" className="px-4 py-3 font-medium">
                    {r.zoneName ?? t('noZone')}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {r.zoneId === null
                        ? t('noZoneHint')
                        : r.way === 'own_staff' && r.labels === null
                          ? t('ownStaffHint')
                          : r.way
                            ? t(`ways.${r.way}`)
                            : ''}
                    </span>
                  </th>
                  <td className={cell}>{formatMinorMoney(r.outboundFeesMinor)}</td>
                  <td className={cell}>{formatMinorMoney(r.returnFeesMinor)}</td>
                  <td className={cell}>{formatMinorMoney(r.labelCostMinor)}</td>
                  <td className={cell}>{r.labels ?? '—'}</td>
                  <td
                    className={`${cell} ${r.marginMinor?.startsWith('-') ? 'text-destructive' : ''}`}
                  >
                    {formatMinorMoney(r.marginMinor)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t bg-muted/40 font-semibold">
              <tr>
                <th scope="row" className="px-4 py-3">
                  {t('total')}
                </th>
                <td className={cell}>{formatMinorMoney(report.total.outboundFeesMinor)}</td>
                <td className={cell}>{formatMinorMoney(report.total.returnFeesMinor)}</td>
                <td className={cell}>{formatMinorMoney(report.total.labelCostMinor)}</td>
                <td className={cell}>{report.total.labels}</td>
                <td className={cell}>{formatMinorMoney(report.total.marginMinor)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('note')}</p>
    </div>
  );
}

function rangeOf(preset: Exclude<ReportPreset, 'custom'>): Range {
  const { from, to } = computePresetRange(preset);
  return { from, to };
}
