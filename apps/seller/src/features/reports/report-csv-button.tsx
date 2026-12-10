'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import type { ReportGranularity } from '@shopnetic/contracts';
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReportLoadError | null>(null);
  const busyRef = useRef(false);

  const onClick = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await download({ tab, from, to, granularity });
    } catch (err: unknown) {
      setError(reportErrorOf(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        loading={busy}
        disabled={busy}
        onClick={() => void onClick()}
        data-testid="report-csv-button"
      >
        <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
        <span>{busy ? t('csv.downloading') : t('csv.download')}</span>
      </Button>
      {error ? (
        <p role="alert" data-testid="report-csv-error" className="text-xs text-destructive">
          {t(error === 'offline' ? 'offline' : 'csv.failed')}
        </p>
      ) : null}
    </div>
  );
}
