'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, FileText, Loader2 } from 'lucide-react';
import type { DocumentParcelStatus, DocumentView } from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';
import { downloadOrderDocument } from '../order-api';
import { dateTime } from '../order-status';

interface Props {
  orderNumber: string;
  documents: DocumentView[];
  documentStatus: DocumentParcelStatus;
  locale: string;
  online: boolean;
}

export function ParcelDocuments({ orderNumber, documents, documentStatus, locale, online }: Props) {
  const t = useTranslations('orders.detail');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef(false);

  if (documentStatus === 'none' && documents.length === 0) return null;

  async function handleDownload(documentId: string) {
    if (activeRef.current) return;
    activeRef.current = true;
    setDownloadingId(documentId);
    setError(null);
    const result = await downloadOrderDocument(orderNumber, documentId);
    if ('url' in result) {
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } else if (result.error === 'offline') {
      setError(t('offline'));
    } else if (result.error === 'signedOut' || result.error === 'rateLimited') {
      setError(t(`errors.${result.error}`));
    } else if (result.error === 'notReady' || result.error === 'notFound') {
      setError(t(`documents.errors.${result.error}`));
    } else {
      setError(t('documents.errors.generic'));
    }
    activeRef.current = false;
    setDownloadingId(null);
  }

  return (
    <div className="border-t border-border/60 pt-3 space-y-2">
      <p className="text-caption font-semibold text-foreground">{t('documents.title')}</p>

      {documentStatus === 'preparing' ? (
        <p className="text-caption text-muted-foreground flex items-center gap-1.5">
          <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{t('documents.preparing')}</span>
        </p>
      ) : null}

      {documents.length > 0 ? (
        <ul className="space-y-2">
          {documents.map((doc) => {
            const isBusy = downloadingId === doc.id;
            const label =
              doc.kind === 'credit_note'
                ? t('documents.creditNote', { number: doc.number })
                : t('documents.invoice', { number: doc.number });
            return (
              <li
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-2 text-caption"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="font-medium text-foreground">{label}</span>
                  <span className="text-muted-foreground">
                    {t('documents.issuedOn', { date: dateTime(doc.issuedAt, locale) })}
                  </span>
                </div>
                {doc.ready ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    disabled={!online || downloadingId !== null}
                    onClick={() => handleDownload(doc.id)}
                  >
                    {isBusy ? (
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
        <p className="text-caption text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
