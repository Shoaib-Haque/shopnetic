'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { disputeRefusalSchema } from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  notify,
} from '@shopnetic/ui';

interface OpenDisputeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subOrderId: string;
  sellerName: string;
  /** plan/47 RT-P3: damaged or not-as-described items go through a return; null when none is possible. */
  returnHref?: string | null;
  /** plan/51 DG-T16: a digital part: "faulty or not as described"; unused items are refunded in My downloads. */
  digitalHref?: string | null;
}

export function OpenDisputeModal({
  open,
  onOpenChange,
  subOrderId,
  sellerName,
  returnHref = null,
  digitalHref = null,
}: OpenDisputeModalProps) {
  const t = useTranslations('reviews.dispute');
  const tErr = useTranslations('reviews.errors');

  // plan/47 RT-P3: a parcel case is "Item not received" only; plan/51: a digital one is the item itself.
  const claimReason = digitalHref ? 'materially_different' : 'not_received';
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!navigator.onLine) {
      setError(tErr('offline'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/reviews/disputes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          subOrderId,
          claimReason,
          message: message.trim(),
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { caseNumber?: string };
        error?: {
          code?: string;
          reason?: string;
          fields?: Array<{ field?: string }>;
          errors?: Array<{ field?: string }>;
        };
      } | null;
      if (!res.ok || !json?.data) {
        const reason = disputeRefusalSchema.safeParse(json?.error?.reason);
        const field = (json?.error?.fields ?? json?.error?.errors)?.[0]?.field;
        if (json?.error?.code === 'DISPUTE_NOT_ALLOWED' && reason.success) {
          setError(t(`notAllowed.${reason.data}`));
        } else if (json?.error?.code === 'VALIDATION_ERROR' && field === 'message') {
          setError(t('messageTooShort'));
        } else {
          setError(t('submitFailed'));
        }
        return;
      }
      notify.saved(t('openedToast', { caseNumber: json.data.caseNumber ?? '' }));
      setMessage('');
      onOpenChange(false);
    } catch {
      setError(navigator.onLine ? t('submitFailed') : tErr('offline'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="sm:max-w-md">
        <ModalHeader>
          <ModalTitle>{t('title', { seller: sellerName })}</ModalTitle>
        </ModalHeader>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <ModalBody className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-body-sm font-medium text-foreground">{t('reasonLabel')}</p>
              <p id="dispute-reason" className="text-body-sm text-foreground">
                {t(digitalHref ? 'reasons.digital' : 'reasons.not_received')}
              </p>
              {digitalHref ? (
                <p
                  className="text-caption text-muted-foreground"
                  data-testid="dispute-digital-hint"
                >
                  {t('digitalHint')}{' '}
                  <Link href={digitalHref} className="font-medium text-primary hover:underline">
                    {t('digitalLink')}
                  </Link>
                </p>
              ) : (
                <p className="text-caption text-muted-foreground" data-testid="dispute-return-hint">
                  {t('returnHint')}{' '}
                  {returnHref ? (
                    <Link href={returnHref} className="font-medium text-primary hover:underline">
                      {t('returnLink')}
                    </Link>
                  ) : null}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="dispute-message" className="text-body-sm font-medium text-foreground">
                {t('messageLabel')}
              </label>
              <textarea
                id="dispute-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={t(digitalHref ? 'messagePlaceholderDigital' : 'messagePlaceholder')}
                minLength={10}
                maxLength={2000}
                rows={4}
                required
                className="flex w-full rounded-control border border-input bg-background px-3 py-2 text-body-sm text-foreground placeholder:text-muted-foreground"
              />
            </div>

            {error ? (
              <p role="alert" className="text-body-sm text-destructive">
                {error}
              </p>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" className="min-h-11" loading={busy} disabled={busy}>
              {t('submit')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
