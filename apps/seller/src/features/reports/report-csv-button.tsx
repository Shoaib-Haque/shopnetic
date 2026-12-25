'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import type { ExportFormat, ReportGranularity } from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';
import {
  downloadSellerReportCsv,
  reportErrorOf,
  type ReportLoadError,
  type ReportTab,
} from './reports-api';

export function ReportCsvButton({
  tab,
  from,
  to,
  granularity,
  download = downloadSellerReportCsv,
}: {
  tab: ReportTab;
  from: string;
  to: string;
  granularity: ReportGranularity;
  download?: typeof downloadSellerReportCsv;
}) {
  const t = useTranslations('reports');
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<ReportLoadError | 'tooLarge' | null>(null);
  const busyRef = useRef(false);

  const onClick = async (format: ExportFormat) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(format);
    setError(null);
    try {
      await download({ tab, from, to, granularity, format });
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message === 'EXPORT_TOO_LARGE'
          ? 'tooLarge'
          : reportErrorOf(err),
      );
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {(['csv', 'xlsx'] as const).map((format) => (
          <Button
            key={format}
            type="button"
            variant="outline"
            size="sm"
            loading={busy === format}
            disabled={busy !== null}
            onClick={() => void onClick(format)}
            data-testid={`report-${format}-button`}
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            <span>
              {busy === format
                ? t('csv.downloading')
                : t(format === 'csv' ? 'csv.download' : 'csv.downloadExcel')}
            </span>
          </Button>
        ))}
      </div>
      {error ? (
        <p role="alert" data-testid="report-csv-error" className="text-xs text-destructive">
          {t(
            error === 'offline' ? 'offline' : error === 'tooLarge' ? 'csv.tooLarge' : 'csv.failed',
          )}
        </p>
      ) : null}
    </div>
  );
}
