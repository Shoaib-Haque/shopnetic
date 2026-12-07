'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SellerPayoutTermsView } from '@shopnetic/contracts';
import {
  Button,
  Checkbox,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Skeleton,
  notify,
} from '@shopnetic/ui';
import {
  acceptPayoutTerms,
  getPayoutTerms,
  payoutErrorOf,
  type PayoutLoadError,
} from './payout-api';
import { TermsText } from './terms-text';

/** Read and accept the current payout terms (plan/45 PO-T29). */
export function PayoutTermsDialog({
  open,
  locale,
  onClose,
  onAccepted,
}: {
  open: boolean;
  locale: string;
  onClose: () => void;
  onAccepted: () => void;
}) {
  const t = useTranslations('balance');
  const [terms, setTerms] = useState<SellerPayoutTermsView | null>(null);
  const [loadError, setLoadError] = useState<PayoutLoadError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const load = useCallback(async () => {
    setTerms(null);
    setLoadError(null);
    setChecked(false);
    try {
      setTerms(await getPayoutTerms());
    } catch (err: unknown) {
      setLoadError(payoutErrorOf(err));
    }
  }, []);

  useEffect(() => {
    if (open) {
      setNotice(null);
      void load();
    }
  }, [open, load]);

  const accept = async () => {
    if (!terms || !checked || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await acceptPayoutTerms(terms.version);
      notify.saved(t('terms.acceptedToast'));
      onAccepted();
      onClose();
    } catch (err: unknown) {
      const kind = payoutErrorOf(err);
      if (kind === 'outdated') {
        setNotice(t('terms.outdated'));
        void load();
      } else {
        setNotice(kind === 'offline' ? t('offline') : t('terms.acceptFailed'));
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={(o) => (!o && !saving ? onClose() : null)}>
      <ModalContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <ModalHeader>
          <ModalTitle>{t('terms.title', { version: terms?.version ?? '' })}</ModalTitle>
          <ModalDescription>{t('terms.description')}</ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-4">
          {loadError ? (
            <div className="space-y-3 text-center text-sm text-muted-foreground">
              <p>{loadError === 'offline' ? t('offline') : t('terms.loadFailed')}</p>
              <Button type="button" variant="outline" onClick={() => void load()}>
                {t('retry')}
              </Button>
            </div>
          ) : !terms ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-4/6" />
            </div>
          ) : (
            <>
              <div
                data-testid="payout-terms-body"
                className="max-h-[45vh] overflow-y-auto break-words rounded-md border bg-muted/30 p-3 text-sm"
              >
                <TermsText body={terms.body} />
              </div>
              {terms.accepted && terms.acceptedAt ? (
                <p className="text-sm text-muted-foreground">
                  {t('terms.acceptedOn', {
                    version: terms.version,
                    date: new Date(terms.acceptedAt).toLocaleString(locale),
                  })}
                </p>
              ) : (
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    checked={checked}
                    disabled={saving}
                    onCheckedChange={(v) => setChecked(v === true)}
                    className="mt-0.5"
                  />
                  <span>{t('terms.checkbox', { version: terms.version })}</span>
                </label>
              )}
            </>
          )}
          {notice ? (
            <p role="alert" className="text-sm text-destructive">
              {notice}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            {t('terms.cancel')}
          </Button>
          {terms && !terms.accepted ? (
            <Button
              type="button"
              loading={saving}
              disabled={!checked || saving}
              onClick={() => void accept()}
            >
              {saving ? t('terms.accepting') : t('terms.accept')}
            </Button>
          ) : null}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
