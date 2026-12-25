'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import type { SellerStatement, StatementFormat } from '@shopnetic/contracts';
import { Button, Skeleton } from '@shopnetic/ui';
import { listStatements, payoutErrorOf, statementLink, type PayoutLoadError } from './payout-api';

function monthName(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
}

/** Seller's monthly statements, PDF and CSV (plan/45 PO-T32, "Statements" tab). */
export function StatementList({
  locale,
  /** Opens the signed link; replaced in tests. */
  open = (url: string) => window.location.assign(url),
}: {
  locale: string;
  open?: (url: string) => void;
}) {
  const t = useTranslations('balance');
  const [items, setItems] = useState<SellerStatement[] | null>(null);
  const [error, setError] = useState<PayoutLoadError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<PayoutLoadError | null>(null);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    setItems(null);
    setError(null);
    try {
      setItems(await listStatements());
    } catch (err: unknown) {
      setError(payoutErrorOf(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const download = async (id: string, format: StatementFormat) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(`${id}:${format}`);
    setDownloadError(null);
    try {
      open(await statementLink(id, format));
    } catch (err: unknown) {
      setDownloadError(payoutErrorOf(err));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  if (error) {
    return (
      <div className="space-y-3 rounded-lg border p-6 text-center text-sm text-muted-foreground">
        <p>{t(error === 'offline' ? 'offline' : 'loadError')}</p>
        <Button type="button" variant="outline" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (!items) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t('statementList.hint')}</p>
      {downloadError ? (
        <p role="alert" className="text-sm text-destructive">
          {t(downloadError === 'offline' ? 'offline' : 'statementList.downloadFailed')}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          {t('statementList.empty')}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {items.map((s) => (
            <li
              key={s.id}
              data-testid={`statement-${s.month}`}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium">{monthName(s.month, locale)}</p>
                {s.updatedAt !== s.createdAt ? (
                  <p className="text-xs text-muted-foreground">
                    {t('statementList.rebuilt', {
                      date: new Date(s.updatedAt).toLocaleDateString(locale, { timeZone: 'UTC' }),
                    })}
                  </p>
                ) : null}
              </div>
              <div className="flex gap-2">
                {(['pdf', 'csv', 'xlsx'] as const).map((format) => (
                  <Button
                    key={format}
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={busy === `${s.id}:${format}`}
                    disabled={busy !== null}
                    aria-label={t(`statementList.${format}Label`, {
                      month: monthName(s.month, locale),
                    })}
                    onClick={() => void download(s.id, format)}
                  >
                    <Download className="size-3.5" aria-hidden />
                    {t(`statementList.${format}`)}
                  </Button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
