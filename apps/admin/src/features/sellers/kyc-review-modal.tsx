'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, ExternalLink, FileText, X } from 'lucide-react';
import type { KycDocument, KycQueueItem } from '@shopnetic/contracts';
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
import { getKycDocumentViewUrl, reviewKycDocument } from './api';

export interface KycReviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: KycQueueItem | null;
  onReviewed: (updated: KycDocument) => void;
}

export function KycReviewModal({ open, onOpenChange, item, onReviewed }: KycReviewModalProps) {
  const t = useTranslations('kyc');

  const [viewUrl, setViewUrl] = useState<string | null>(null);
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);

  const [showRejectForm, setShowRejectForm] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !item) {
      setViewUrl(null);
      setShowRejectForm(false);
      setRejectReason('');
      setErrorMsg(null);
      setUrlError(null);
      return;
    }

    let active = true;
    setLoadingUrl(true);
    setUrlError(null);

    getKycDocumentViewUrl(item.id)
      .then((res) => {
        if (active) {
          // If the signed view URL points to the local backend /admin/v1/storage/view,
          // rewrite to /api/admin/storage/view so it traverses the BFF proxy on the current origin.
          // This prevents broken image / 503 failures if STORAGE_UPLOAD_BASE_URL points to an unreachable host/IP.
          const url = res.viewUrl.includes('/admin/v1/storage/view')
            ? res.viewUrl.replace(
                /^https?:\/\/[^/]+\/admin\/v1\/storage\/view/,
                '/api/admin/storage/view',
              )
            : res.viewUrl;
          setViewUrl(url);
        }
      })
      .catch((err) => {
        if (active) {
          setUrlError(err instanceof Error ? err.message : t('reviewModal.previewFailed'));
        }
      })
      .finally(() => {
        if (active) {
          setLoadingUrl(false);
        }
      });

    return () => {
      active = false;
    };
  }, [open, item, t]);

  if (!item) return null;

  const isPdf = item.fileKey.toLowerCase().endsWith('.pdf');
  const isPending = item.status === 'pending';

  const handleVerify = async () => {
    if (submitting) return;
    try {
      setSubmitting(true);
      setErrorMsg(null);
      const res = await reviewKycDocument(item.id, { decision: 'verify' });
      notify.saved(t('toast.verified', { seller: item.sellerShopName || item.sellerLegalName }));
      onReviewed(res);
      onOpenChange(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to verify document');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (submitting) return;
    if (rejectReason.trim().length < 3) {
      setErrorMsg(t('reviewModal.reasonMinLength'));
      return;
    }

    try {
      setSubmitting(true);
      setErrorMsg(null);
      const res = await reviewKycDocument(item.id, {
        decision: 'reject',
        rejectReason: rejectReason.trim(),
      });
      notify.error(t('toast.rejected', { seller: item.sellerShopName || item.sellerLegalName }));
      onReviewed(res);
      onOpenChange(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reject document');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <ModalHeader>
          <div className="flex items-start justify-between gap-4">
            <div>
              <ModalTitle className="text-lg">
                {t('reviewModal.title')}: {t(`kind.${item.kind}`)}
              </ModalTitle>
              <ModalDescription className="text-xs mt-0.5">
                {t('reviewModal.subtitle', {
                  sellerName: item.sellerShopName
                    ? `${item.sellerShopName} (${item.sellerLegalName})`
                    : item.sellerLegalName,
                  country: item.sellerCountry,
                })}
              </ModalDescription>
            </div>
            <StatusBadge
              tone={
                item.status === 'verified'
                  ? 'success'
                  : item.status === 'rejected_resubmit_needed'
                    ? 'danger'
                    : 'warning'
              }
            >
              {t(`status.${item.status}`)}
            </StatusBadge>
          </div>
        </ModalHeader>

        <ModalBody className="space-y-4">
          {errorMsg && (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
              {errorMsg}
            </div>
          )}

          {/* Document Preview Box */}
          <div className="rounded-xl border border-border bg-muted/20 p-4">
            <div className="flex items-center justify-between pb-3 border-b border-border text-xs">
              <span className="font-semibold text-foreground flex items-center gap-1.5">
                <FileText className="size-4 text-muted-foreground" aria-hidden />
                {t('reviewModal.preview')} ({item.fileKey.split('/').pop()})
              </span>
              {viewUrl && (
                <a
                  href={viewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                >
                  <span>{t('reviewModal.openNewTab')}</span>
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              )}
            </div>

            <div className="mt-3 flex items-center justify-center min-h-[300px] max-h-[460px] overflow-hidden rounded-lg bg-background border border-border">
              {loadingUrl ? (
                <div className="flex flex-col items-center gap-2 text-muted-foreground text-xs">
                  <Spinner className="size-6" />
                  <span>{t('reviewModal.previewLoading')}</span>
                </div>
              ) : urlError ? (
                <div className="text-center p-6 text-xs text-destructive">
                  <p>{urlError}</p>
                </div>
              ) : viewUrl ? (
                isPdf ? (
                  <iframe
                    src={viewUrl}
                    title="PDF Preview"
                    className="w-full h-[450px] border-none"
                  />
                ) : (
                  <img
                    src={viewUrl}
                    alt={t(`kind.${item.kind}`)}
                    className="max-h-[450px] w-auto max-w-full object-contain"
                  />
                )
              ) : null}
            </div>
          </div>

          {/* Existing Rejection Reason (if already rejected) */}
          {item.rejectReason && !showRejectForm && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs">
              <span className="font-semibold text-destructive block">
                {t('reviewModal.reasonLabel')}:
              </span>
              <p className="mt-1 text-foreground/80">{item.rejectReason}</p>
            </div>
          )}

          {/* Rejection Form Input */}
          {showRejectForm && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 space-y-3">
              <div>
                <h4 className="text-xs font-semibold text-destructive">
                  {t('reviewModal.rejectConfirmTitle')}
                </h4>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {t('reviewModal.rejectConfirmSubtitle')}
                </p>
              </div>

              <div className="space-y-1">
                <textarea
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder={t('reviewModal.reasonPlaceholder')}
                  rows={3}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  aria-label={t('reviewModal.reasonLabel')}
                />
                <span className="text-[10px] text-muted-foreground">
                  {t('reviewModal.reasonMinLength')}
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  onClick={() => setShowRejectForm(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={submitting || rejectReason.trim().length < 3}
                  onClick={() => void handleReject()}
                  className="gap-1.5"
                >
                  {submitting && <Spinner className="size-3" />}
                  {submitting ? t('reviewModal.rejecting') : 'Confirm Rejection'}
                </Button>
              </div>
            </div>
          )}
        </ModalBody>

        <ModalFooter className="flex items-center justify-between sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            {t('reviewModal.close')}
          </Button>

          {isPending && !showRejectForm && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={submitting}
                onClick={() => setShowRejectForm(true)}
                className="gap-1.5"
              >
                <X className="size-3.5" aria-hidden />
                <span>{t('reviewModal.reject')}</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={submitting}
                onClick={() => void handleVerify()}
                className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                {submitting ? (
                  <Spinner className="size-3" />
                ) : (
                  <Check className="size-3.5" aria-hidden />
                )}
                <span>{submitting ? t('reviewModal.verifying') : t('reviewModal.verify')}</span>
              </Button>
            </div>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
