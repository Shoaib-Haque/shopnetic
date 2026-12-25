'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import type { SellerStatement, StatementFormat } from '@shopnetic/contracts';
import { Button, Skeleton } from '@shopnetic/ui';
import { listSellerStatements, payoutErrorKind, sellerStatementLink } from './api';

function monthName(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
}

/** Monthly statements in the admin seller window (plan/45 PO-T32, D2). */
export function SellerStatements({
  sellerId,
  locale,
  open = (url: string) => window.location.assign(url),
}: {
  sellerId: string;
  locale: string;
  open?: (url: string) => void;
}) {
  const t = useTranslations('payouts');
  const [items, setItems] = useState<SellerStatement[] | null>(null);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<'offline' | 'failed' | null>(null);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    setItems(null);
    setError(null);
    try {
      setItems(await listSellerStatements(sellerId));
    } catch (err: unknown) {
      setError(payoutErrorKind(err) === 'offline' ? 'offline' : 'failed');
    }
  }, [sellerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const download = async (id: string, format: StatementFormat) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(`${id}:${format}`);
    setDownloadError(null);
    try {
      open(await sellerStatementLink(sellerId, id, format));
    } catch (err: unknown) {
      setDownloadError(payoutErrorKind(err) === 'offline' ? 'offline' : 'failed');
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2" data-testid="seller-statements">
      <h4 className="text-xs font-semibold">{t('statements.title')}</h4>
      {error ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{error === 'offline' ? t('errors.offline') : t('statements.loadFailed')}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
            {t('errors.retry')}
          </Button>
        </div>
      ) : !items ? (
        <Skeleton className="h-8 w-full" />
      ) : items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('statements.empty')}</p>
      ) : (
        <>
          {downloadError ? (
            <p role="alert" className="text-xs text-destructive">
              {downloadError === 'offline' ? t('errors.offline') : t('statements.downloadFailed')}
            </p>
          ) : null}
          <ul className="divide-y rounded-md border">
            {items.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <span className="font-medium">{monthName(s.month, locale)}</span>
                <span className="flex gap-1.5">
                  {(['pdf', 'csv', 'xlsx'] as const).map((format) => (
                    <Button
                      key={format}
                      type="button"
                      size="sm"
                      variant="outline"
                      loading={busy === `${s.id}:${format}`}
                      disabled={busy !== null}
                      aria-label={t(`statements.${format}Label`, {
                        month: monthName(s.month, locale),
                      })}
                      onClick={() => void download(s.id, format)}
                    >
                      <Download className="size-3.5" aria-hidden />
                      {t(`statements.${format}`)}
                    </Button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
