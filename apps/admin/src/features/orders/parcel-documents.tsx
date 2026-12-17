'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, FileText, Loader2, Printer } from 'lucide-react';
import type { AdminOrderParcel } from '@shopnetic/contracts';
import { Button, triggerFileDownload } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { downloadOrderDocument, downloadPackingSlip } from './api';

function formatIssued(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export function ParcelDocuments({
  orderId,
  parcel,
  locale,
}: {
  orderId: string;
  parcel: AdminOrderParcel;
  locale: string;
}) {
  const t = useTranslations('orders');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const canPrintSlip = parcel.status !== 'pending' && parcel.status !== 'cancelled';
  const showSection =
    canPrintSlip || parcel.documentStatus !== 'none' || parcel.documents.length > 0;
  if (!showSection) return null;
  // A slip names what is in its box, so every box has its own.
  const slips: { id?: string; boxNo?: number }[] =
    parcel.boxes.length > 1 ? parcel.boxes.filter((b) => b.status !== 'cancelled') : [{}];

  function formatError(err: unknown): string {
    if (err instanceof AdminApiError) {
      if (err.code === 'OFFLINE') return t('errors.offline');
      if (err.code === 'DOCUMENT_NOT_READY') return t('errors.documentNotReady');
      if (err.code === 'DOCUMENT_NOT_FOUND') return t('errors.documentNotFound');
      if (err.code === 'PACKING_SLIP_NOT_AVAILABLE') return t('errors.slipNotAvailable');
      if (err.status === 403) return t('errors.forbidden');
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
      const url = await downloadOrderDocument(orderId, documentId);
      triggerFileDownload(url);
    } catch (err) {
      setError(formatError(err));
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
  }

  async function handlePrintSlip(boxId?: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyKey(`slip-${boxId ?? ''}`);
    setError(null);
    try {
      const { blob, filename } = await downloadPackingSlip(orderId, parcel.id, boxId);
      const url = URL.createObjectURL(blob);
      triggerFileDownload(url, filename);
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (err) {
      setError(formatError(err));
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{t('documents.title')}</p>
        {canPrintSlip ? (
          <div className="flex flex-wrap gap-2">
            {slips.map((slip) => (
              <Button
                key={slip.id ?? 'all'}
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11"
                disabled={busyKey !== null}
                onClick={() => void handlePrintSlip(slip.id)}
              >
                {busyKey === `slip-${slip.id ?? ''}` ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                    {t('documents.printingSlip')}
                  </>
                ) : (
                  <>
                    <Printer className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                    {slip.boxNo === undefined
                      ? t('documents.printPackingSlip')
                      : t('documents.printBoxSlip', { no: slip.boxNo })}
                  </>
                )}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {parcel.documentStatus === 'preparing' ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{t('documents.preparing')}</span>
        </p>
      ) : null}

      {parcel.documents.length > 0 ? (
        <ul className="space-y-1.5">
          {parcel.documents.map((doc) => {
            const label =
              doc.kind === 'credit_note'
                ? t('documents.creditNote', { number: doc.number })
                : t('documents.invoice', { number: doc.number });
            return (
              <li
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="font-medium">{label}</span>
                  <span className="text-muted-foreground">
                    {formatIssued(doc.issuedAt, locale)}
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
                  <span className="text-muted-foreground">{t('documents.preparingDoc')}</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
