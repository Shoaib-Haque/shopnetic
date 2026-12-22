'use client';

import { useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import { offerStatusSchema, type DigitalFile, type DigitalOffer } from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Spinner,
  StatusBadge,
  notify,
} from '@shopnetic/ui';
import { getDigitalOffer, openDigitalFile, reviewDigitalOffer } from './api';
import { digitalErrorKey } from './errors';
import { DigitalReviewBadge, FileScanBadge } from './badges';

const NOTE_MIN = 5;
const NOTE_MAX = 500;

const textareaCls =
  'w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

function sizeText(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export interface DigitalReviewModalProps {
  offer: DigitalOffer | null;
  onOpenChange: (open: boolean) => void;
  onReviewed: (offer: DigitalOffer) => void;
}

/** plan/51 DG1 A5 / DG-P7: staff open checked files, see key counts, approve or reject. */
export function DigitalReviewModal({ offer, onOpenChange, onReviewed }: DigitalReviewModalProps) {
  const t = useTranslations('catalog.digital');
  const noteId = useId();
  const [current, setCurrent] = useState<DigitalOffer | null>(offer);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | 'reload' | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCurrent(offer);
    setRejecting(false);
    setNote('');
    setError(null);
  }, [offer]);

  if (!current) return null;

  const reload = async (): Promise<void> => {
    setBusy('reload');
    setError(null);
    try {
      const fresh = await getDigitalOffer(current.offerId);
      setCurrent(fresh);
      onReviewed(fresh);
    } catch (err) {
      setError(t(digitalErrorKey(err)));
    } finally {
      setBusy(null);
    }
  };

  const decide = async (decision: 'approve' | 'reject'): Promise<void> => {
    if (busy) return;
    if (decision === 'reject' && note.trim().length < NOTE_MIN) {
      setError(t('detail.noteTooShort', { min: NOTE_MIN }));
      return;
    }
    setBusy(decision);
    setError(null);
    try {
      const updated = await reviewDigitalOffer(
        current.offerId,
        decision === 'approve'
          ? { decision, expectedUpdatedAt: current.updatedAt }
          : { decision, note: note.trim(), expectedUpdatedAt: current.updatedAt },
      );
      setCurrent(updated);
      onReviewed(updated);
      setRejecting(false);
      notify.saved(decision === 'approve' ? t('detail.approved') : t('detail.rejected'));
    } catch (err) {
      setError(t(digitalErrorKey(err)));
    } finally {
      setBusy(null);
    }
  };

  const open = async (file: DigitalFile): Promise<void> => {
    if (opening) return;
    setOpening(file.id);
    setError(null);
    try {
      const link = await openDigitalFile(file.id);
      window.open(link.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(t(digitalErrorKey(err)));
    } finally {
      setOpening(null);
    }
  };

  const title = current.productTitle['en'] ?? current.skuCode;
  const parsedStatus = offerStatusSchema.safeParse(current.status);
  const offerStatusLabel = parsedStatus.success
    ? t(`detail.offerStatus.${parsedStatus.data}`)
    : t('detail.offerStatus.unknown');

  return (
    <Modal open onOpenChange={onOpenChange}>
      <ModalContent className="max-w-2xl">
        <ModalHeader>
          <ModalTitle>{title}</ModalTitle>
          <ModalDescription>
            {t(`kind.${current.productKind}`)} · {current.shopName} · {current.skuCode}
          </ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <DigitalReviewBadge review={current.review} />
            <StatusBadge tone={current.sellable ? 'success' : 'warning'}>
              {current.sellable ? t('detail.sellable') : t('detail.notSellable')}
            </StatusBadge>
            <span className="text-xs text-muted-foreground">
              {t('detail.status', { status: offerStatusLabel })}
            </span>
          </div>
          {current.review === 'not_approved' && current.reviewNote ? (
            <p className="text-xs">{t('detail.note', { note: current.reviewNote })}</p>
          ) : null}

          {current.productKind === 'digital_file' ? (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t('detail.files')}</h3>
              {current.files.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('detail.noFiles')}</p>
              ) : (
                <ul className="divide-y divide-border rounded-md border">
                  {current.files.map((file) => (
                    <li key={file.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm">{file.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {sizeText(file.sizeBytes)} · {t('detail.version', { n: file.version })}
                        </p>
                      </div>
                      <FileScanBadge status={file.scanStatus} />
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1"
                        disabled={file.scanStatus !== 'clean' || opening !== null}
                        title={file.scanStatus !== 'clean' ? t('detail.openOnlyClean') : undefined}
                        onClick={() => void open(file)}
                      >
                        {opening === file.id ? (
                          <Spinner className="h-3.5 w-3.5" />
                        ) : (
                          <ExternalLink className="h-3.5 w-3.5" />
                        )}
                        {t('detail.open')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t('detail.keys')}</h3>
              <div className="flex flex-wrap gap-2">
                {(['free', 'held', 'sold', 'withdrawn'] as const).map((s) => (
                  <StatusBadge key={s} tone={s === 'free' ? 'success' : 'neutral'}>
                    {t(`detail.keyCount.${s}`, { count: current.keys[s] })}
                  </StatusBadge>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t('detail.keysHidden')}</p>
            </section>
          )}

          {rejecting ? (
            <div className="space-y-1">
              <label htmlFor={noteId} className="text-sm font-medium">
                {t('detail.noteLabel')}
              </label>
              <textarea
                id={noteId}
                className={textareaCls}
                rows={3}
                maxLength={NOTE_MAX}
                value={note}
                disabled={busy !== null}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('detail.notePlaceholder')}
              />
              <p className="text-right text-xs text-muted-foreground">
                {note.length}/{NOTE_MAX}
              </p>
            </div>
          ) : null}

          {error ? (
            <div
              className="flex flex-wrap items-center gap-2 text-sm text-destructive"
              role="alert"
            >
              <span>{error}</span>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => void reload()}
              >
                {busy === 'reload' ? <Spinner className="h-3.5 w-3.5" /> : null}
                {t('detail.reload')}
              </Button>
            </div>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('detail.close')}
          </Button>
          {rejecting ? (
            <>
              <Button variant="ghost" disabled={busy !== null} onClick={() => setRejecting(false)}>
                {t('detail.cancel')}
              </Button>
              <Button
                variant="destructive"
                disabled={busy !== null || note.trim().length < NOTE_MIN}
                onClick={() => void decide('reject')}
              >
                {busy === 'reject' ? <Spinner className="mr-1 h-3.5 w-3.5" /> : null}
                {t('detail.confirmReject')}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={busy !== null || current.review === 'not_approved'}
                onClick={() => setRejecting(true)}
              >
                {t('detail.reject')}
              </Button>
              <Button
                disabled={busy !== null || !current.sellable || current.review === 'approved'}
                title={!current.sellable ? t('detail.approveNeedsSellable') : undefined}
                onClick={() => void decide('approve')}
              >
                {busy === 'approve' ? <Spinner className="mr-1 h-3.5 w-3.5" /> : null}
                {t('detail.approve')}
              </Button>
            </>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
