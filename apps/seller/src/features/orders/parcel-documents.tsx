'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, FileText, Loader2, Printer } from 'lucide-react';
import type { SellerOrderDetail } from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';
import { OrdersApiError, downloadOrderDocument, downloadPackingSlip } from './api';
import { LocalTime } from './local-time';

export function ParcelDocuments({ order, locale }: { order: SellerOrderDetail; locale: string }) {
  const t = useTranslations('orders');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const canPrintSlip = order.status !== 'pending' && order.status !== 'cancelled';
  const showSection = canPrintSlip || order.documentStatus !== 'none' || order.documents.length > 0;
  if (!showSection) return null;

  function formatError(err: unknown): string {
    if (err instanceof OrdersApiError) {
      if (err.code === 'OFFLINE') return t('errors.offline');
      if (err.code === 'DOCUMENT_NOT_READY') return t('errors.documentNotReady');
      if (err.code === 'DOCUMENT_NOT_FOUND') return t('errors.documentNotFound');
      if (err.code === 'PACKING_SLIP_NOT_AVAILABLE') return t('errors.slipNotAvailable');
      if (err.status === 401) return t('errors.signedOut');
      if (err.status === 429) return t('errors.rateLimited');
    }
    return t('errors.generic');
  }

  async function handleDownloadDoc(documentId: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyKey(documentId);
    setError(null);
    try {
      const url = await downloadOrderDocument(order.id, documentId);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(formatError(err));
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
  }

  async function handlePrintSlip() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyKey('packing-slip');
    setError(null);
    try {
      const { blob, filename } = await downloadPackingSlip(order.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(formatError(err));
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
  }

  return (
    <section className="space-y-3" aria-label={t('documents.title')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t('documents.title')}</h2>
        {canPrintSlip ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11"
            disabled={busyKey !== null}
            onClick={handlePrintSlip}
          >
            {busyKey === 'packing-slip' ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                {t('documents.printingSlip')}
              </>
            ) : (
              <>
                <Printer className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                {t('documents.printPackingSlip')}
              </>
            )}
          </Button>
        ) : null}
      </div>

      {order.documentStatus === 'preparing' ? (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <FileText className="h-4 w-4 shrink-0" aria-hidden />
          <span>{t('documents.preparing')}</span>
        </p>
      ) : null}

      {order.documents.length > 0 ? (
        <ul className="divide-y rounded-xl border bg-card">
          {order.documents.map((doc) => {
            const label =
              doc.kind === 'credit_note'
                ? t('documents.creditNote', { number: doc.number })
                : t('documents.invoice', { number: doc.number });
            return (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-2 text-sm">
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="font-medium">{label}</span>
                  <span className="text-muted-foreground">
                    <LocalTime iso={doc.issuedAt} locale={locale} />
                  </span>
                </div>
                {doc.ready ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    disabled={busyKey !== null}
                    onClick={() => handleDownloadDoc(doc.id)}
                  >
                    {busyKey === doc.id ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                        {t('documents.downloading')}
                      </>
                    ) : (
                      <>
                        <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                        {t('documents.download')}
                      </>
                    )}
                  </Button>
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {t('documents.preparingDoc')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
