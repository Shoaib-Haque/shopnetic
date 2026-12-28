'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Flag } from 'lucide-react';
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
import { useSession } from '@/features/auth/session-store';
import { usePdpSelection } from '@/features/catalog/pdp/pdp-selection';
import { buyBoxOffer } from '@/features/catalog/pdp/variant-model';

export function ReportProductButton({ productId }: { productId: string }) {
  const t = useTranslations('reviews.report');
  const tErr = useTranslations('reviews.errors');
  const session = useSession();
  const { variant } = usePdpSelection();
  const buyBox = buyBoxOffer(variant);

  const [open, setOpen] = useState(false);
  const [reasonCategory, setReasonCategory] = useState<
    'counterfeit' | 'misleading_specs' | 'offensive' | 'scam'
  >('counterfeit');
  const [evidenceText, setEvidenceText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (session.status !== 'user') return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (evidenceText.trim().length < 10) {
      setError(t('evidenceTooShort'));
      return;
    }
    if (!navigator.onLine) {
      setError(tErr('offline'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/reviews/reports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          targetType: 'product',
          targetId: productId,
          ...(buyBox ? { offerId: buyBox.id, sellerId: buyBox.sellerId } : {}),
          reasonCategory,
          evidenceText: evidenceText.trim(),
        }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: {
            code?: string;
            fields?: Array<{ field?: string }>;
            errors?: Array<{ field?: string }>;
          };
        } | null;
        const field = (json?.error?.fields ?? json?.error?.errors)?.[0]?.field;
        setError(
          json?.error?.code === 'BUYER_BLOCKED'
            ? tErr('buyerBlocked')
            : json?.error?.code === 'VALIDATION_ERROR' && field === 'evidenceText'
              ? t('evidenceTooShort')
              : t('submitFailed'),
        );
        return;
      }
      notify.saved(t('submitted'));
      setEvidenceText('');
      setOpen(false);
    } catch {
      setError(navigator.onLine ? t('submitFailed') : tErr('offline'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 w-fit gap-1.5 text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(true)}
      >
        <Flag className="size-4" aria-hidden="true" />
        {t('trigger')}
      </Button>

      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent className="sm:max-w-md">
          <ModalHeader>
            <ModalTitle>{t('title')}</ModalTitle>
          </ModalHeader>
          <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
            <ModalBody className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="report-reason" className="text-body-sm font-medium text-foreground">
                  {t('reasonLabel')}
                </label>
                <select
                  id="report-reason"
                  value={reasonCategory}
                  onChange={(e) =>
                    setReasonCategory(
                      e.target.value as 'counterfeit' | 'misleading_specs' | 'offensive' | 'scam',
                    )
                  }
                  className="min-h-11 w-full rounded-control border border-input bg-background px-3 text-body-sm text-foreground"
                >
                  <option value="counterfeit">{t('reasons.counterfeit')}</option>
                  <option value="misleading_specs">{t('reasons.misleading_specs')}</option>
                  <option value="offensive">{t('reasons.offensive')}</option>
                  <option value="scam">{t('reasons.scam')}</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="report-evidence"
                  className="text-body-sm font-medium text-foreground"
                >
                  {t('evidenceLabel')}
                </label>
                <textarea
                  id="report-evidence"
                  value={evidenceText}
                  onChange={(e) => setEvidenceText(e.target.value)}
                  placeholder={t('evidencePlaceholder')}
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
                onClick={() => setOpen(false)}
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
    </>
  );
}
