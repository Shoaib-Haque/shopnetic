'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  TAX_EXEMPT_REASON_MAX,
  TAX_EXEMPT_REASON_MIN,
  type AdminBuyerDetail,
} from '@shopnetic/contracts';
import {
  Button,
  Field,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  StatusBadge,
  notify,
} from '@shopnetic/ui';
import { LocalTime } from '@/features/deliveries/local-time';
import { NoteArea } from '@/features/deliveries/note-area';
import { removeTaxExempt, setTaxExempt } from './api';
import { buyerErrorKey, isStale, type BuyerErrorKey } from './error-copy';

/** Today as YYYY-MM-DD in UTC: the end date is a UTC day (plan/33 TX-T17). */
function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Tax-exempt card on the buyer page (plan/33 TX-D6, TX-T18). Staff check the certificate outside
 * Shopnetic, then mark the buyer here; checkout then charges no sales tax. Needs `buyer:tax`.
 */
export function TaxExemptCard({
  buyer,
  locale,
  online,
  onUpdated,
  onStale,
}: {
  buyer: AdminBuyerDetail;
  locale: string;
  online: boolean;
  onUpdated: (after: AdminBuyerDetail) => void;
  /** Someone else changed the buyer: reload the page data. */
  onStale: () => void;
}) {
  const t = useTranslations('buyers.taxExempt');
  const tErrors = useTranslations('buyers.errors');
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [errorKey, setErrorKey] = useState<BuyerErrorKey | null>(null);
  const running = useRef(false);
  const exempt = buyer.taxExempt;
  const canEdit = buyer.canManageTaxExempt && buyer.status !== 'anonymized';

  useEffect(() => {
    if (!editing) return;
    setReason(exempt?.reason ?? '');
    setUntil(exempt?.until ?? '');
    setTried(false);
    setErrorKey(null);
  }, [editing, exempt]);

  const short = reason.trim().length < TAX_EXEMPT_REASON_MIN;
  const today = utcToday();
  const past = until !== '' && until < today;

  async function run(kind: 'save' | 'remove', call: () => Promise<AdminBuyerDetail>) {
    if (running.current || !online) return;
    running.current = true;
    setBusy(kind);
    setErrorKey(null);
    try {
      const after = await call();
      onUpdated(after);
      setEditing(false);
      notify.saved(t(kind === 'save' ? 'saved' : 'removed', { email: buyer.email }));
    } catch (err: unknown) {
      const key = buyerErrorKey(err);
      if (isStale(key)) {
        setEditing(false);
        notify.error(tErrors(key), 5000);
        onStale();
      } else if (kind === 'remove') {
        notify.error(tErrors(key), 5000);
      } else {
        setErrorKey(key);
      }
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    setTried(true);
    if (short || past || busy) return;
    void run('save', () =>
      setTaxExempt(buyer.id, {
        reason: reason.trim(),
        until: until === '' ? null : until,
        expectedUpdatedAt: buyer.updatedAt,
      }),
    );
  }

  return (
    <section
      className="space-y-3 rounded-xl border bg-card p-4 shadow-sm"
      data-testid="tax-exempt-card"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{t('title')}</h2>
        {exempt ? (
          <StatusBadge tone={exempt.active ? 'success' : 'neutral'}>
            {t(exempt.active ? 'active' : 'ended')}
          </StatusBadge>
        ) : null}
      </div>
      {exempt ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t('reason')}</dt>
          <dd className="min-w-0 break-words">{exempt.reason}</dd>
          <dt className="text-muted-foreground">{t('until')}</dt>
          <dd>{exempt.until ?? t('noEnd')}</dd>
          <dt className="text-muted-foreground">{t('setBy')}</dt>
          <dd className="min-w-0 break-words">
            {exempt.setByEmail ?? t('unknownStaff')} ·{' '}
            <LocalTime iso={exempt.setAt} locale={locale} />
          </dd>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{t('none')}</p>
      )}
      <p className="text-xs text-muted-foreground">{t('note')}</p>
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={busy !== null}
            onClick={() => setEditing(true)}
          >
            {t(exempt ? 'edit' : 'mark')}
          </Button>
          {exempt ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              loading={busy === 'remove'}
              disabled={busy !== null || !online}
              onClick={() =>
                void run('remove', () =>
                  removeTaxExempt(buyer.id, { expectedUpdatedAt: buyer.updatedAt }),
                )
              }
            >
              {t('remove')}
            </Button>
          ) : null}
        </div>
      ) : null}

      <Modal open={editing} onOpenChange={(o) => (!o && !busy ? setEditing(false) : undefined)}>
        <ModalContent size="md" closeLabel={t('close')}>
          <ModalHeader>
            <ModalTitle className="break-words">
              {t('dialogTitle', { email: buyer.email })}
            </ModalTitle>
            <ModalDescription>{t('dialogBody')}</ModalDescription>
          </ModalHeader>
          <form onSubmit={submit} noValidate>
            <ModalBody className="space-y-4">
              <Field
                label={t('reason')}
                htmlFor={`${id}-reason`}
                hint={t('reasonHint')}
                error={
                  tried && short ? t('reasonRequired', { min: TAX_EXEMPT_REASON_MIN }) : undefined
                }
              >
                <NoteArea
                  id={`${id}-reason`}
                  value={reason}
                  onChange={setReason}
                  maxLength={TAX_EXEMPT_REASON_MAX}
                  invalid={tried && short}
                  readOnly={busy !== null}
                />
              </Field>
              <Field
                label={t('until')}
                htmlFor={`${id}-until`}
                hint={t('untilHint')}
                error={tried && past ? t('untilPast') : undefined}
              >
                <Input
                  id={`${id}-until`}
                  type="date"
                  value={until}
                  min={today}
                  onChange={(e) => setUntil(e.target.value)}
                  invalid={tried && past}
                  readOnly={busy !== null}
                  className="w-44"
                />
              </Field>
              {errorKey ? (
                <p role="alert" className="text-sm text-destructive">
                  {tErrors(errorKey)}
                </p>
              ) : null}
            </ModalBody>
            <ModalFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditing(false)}
                disabled={busy !== null}
                className="min-h-11"
              >
                {t('cancel')}
              </Button>
              <Button
                type="submit"
                loading={busy === 'save'}
                disabled={busy !== null || !online}
                className="min-h-11 flex-1"
              >
                {t('save')}
              </Button>
            </ModalFooter>
          </form>
        </ModalContent>
      </Modal>
    </section>
  );
}
