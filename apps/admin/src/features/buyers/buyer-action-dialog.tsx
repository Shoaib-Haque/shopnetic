'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  BUYER_NOTE_MAX,
  BUYER_REASON_MAX,
  BUYER_REASON_MIN,
  formatMoney,
  type AdminBuyerDetail,
  type BuyerAction,
} from '@shopnetic/contracts';
import {
  Button,
  Checkbox,
  Field,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from '@shopnetic/ui';
import { NoteArea } from '@/features/deliveries/note-area';
import type { BuyerErrorKey } from './error-copy';

export interface BuyerActionValues {
  reason: string;
  noteToBuyer: string;
  cancelOpenParcels: boolean;
}

/**
 * Suspend, ban, reinstate or lift a ban (plan/43 BM-D1, BM-D2, BM-D8). The reason is for staff;
 * only the note goes to the buyer. Open parcels are listed only when there are any.
 */
export function BuyerActionDialog({
  action,
  buyer,
  locale,
  busy,
  online,
  errorKey,
  onSubmit,
  onClose,
}: {
  action: BuyerAction | null;
  buyer: AdminBuyerDetail;
  locale: string;
  busy: boolean;
  online: boolean;
  errorKey: BuyerErrorKey | null;
  onSubmit: (values: BuyerActionValues) => void;
  onClose: () => void;
}) {
  const t = useTranslations('buyers');
  const id = useId();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    setReason('');
    setNote('');
    setCancelOpen(false);
    setTried(false);
  }, [action]);

  const kind = action ?? 'suspend';
  const blocking = kind === 'suspend' || kind === 'ban';
  const short = reason.trim().length < BUYER_REASON_MIN;
  const cancellable = buyer.openParcels.filter((p) => p.canCancel);
  const onTheWay = buyer.openParcels.length > cancellable.length;
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (busy || !online) return;
    setTried(true);
    if (short) return;
    onSubmit({
      reason: reason.trim(),
      noteToBuyer: note.trim(),
      cancelOpenParcels: blocking && cancelOpen && cancellable.length > 0,
    });
  }

  return (
    <Modal open={action !== null} onOpenChange={(o) => (!o && !busy ? onClose() : undefined)}>
      <ModalContent size="md" closeLabel={t('dialog.close')}>
        <ModalHeader>
          <ModalTitle className="break-words">
            {t(`dialog.${kind}.title`, { email: buyer.email })}
          </ModalTitle>
          <ModalDescription>
            {t(`dialog.${kind}.body`)}{' '}
            {blocking
              ? buyer.sellerName
                ? t('sellerNote', { shop: buyer.sellerName })
                : t('dialog.signedOut')
              : null}
          </ModalDescription>
        </ModalHeader>
        <form onSubmit={submit} noValidate>
          <ModalBody className="space-y-4">
            <Field
              label={t('dialog.reason')}
              htmlFor={`${id}-reason`}
              hint={t('dialog.reasonHint')}
              error={
                tried && short ? t('dialog.reasonRequired', { min: BUYER_REASON_MIN }) : undefined
              }
            >
              <NoteArea
                id={`${id}-reason`}
                value={reason}
                onChange={setReason}
                maxLength={BUYER_REASON_MAX}
                invalid={tried && short}
                readOnly={busy}
              />
            </Field>
            <Field label={t('dialog.note')} htmlFor={`${id}-note`} hint={t('dialog.noteHint')}>
              <NoteArea
                id={`${id}-note`}
                value={note}
                onChange={setNote}
                maxLength={BUYER_NOTE_MAX}
                invalid={false}
                readOnly={busy}
              />
            </Field>
            {blocking && buyer.openParcels.length > 0 ? (
              <fieldset className="space-y-2" disabled={busy} data-testid="open-parcels">
                <legend className="text-sm font-medium">{t('dialog.openTitle')}</legend>
                <p className="text-sm">
                  {t('dialog.openSummary', {
                    before: cancellable.length,
                    beforeTotal: money(cancellable.reduce((s, p) => s + p.totalMinor, 0)),
                    onTheWay: buyer.openParcels.length - cancellable.length,
                  })}
                </p>
                {cancellable.length > 0 ? (
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm">
                    <Checkbox
                      checked={cancelOpen}
                      onCheckedChange={(v) => setCancelOpen(v === true)}
                    />
                    {t('dialog.cancelOpen', { count: cancellable.length })}
                  </label>
                ) : null}
                {onTheWay ? (
                  <p className="text-xs text-muted-foreground">{t('dialog.onTheWayNote')}</p>
                ) : null}
                <details className="text-sm">
                  <summary className="inline-flex min-h-11 cursor-pointer items-center underline underline-offset-2">
                    {t('dialog.showParcels', { count: buyer.openParcels.length })}
                  </summary>
                  <ul className="max-h-48 space-y-1 overflow-y-auto pe-1">
                    {buyer.openParcels.map((p) => (
                      <li key={p.id} className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate">
                          <span className="font-mono">{p.orderNumber}</span> · {p.sellerName} ·{' '}
                          {p.canCancel ? t('orders.beforePickup') : t('orders.onTheWay')}
                        </span>
                        <span className="shrink-0 tabular-nums">{money(p.totalMinor)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </fieldset>
            ) : null}
            {errorKey ? (
              <p role="alert" className="text-sm text-destructive">
                {t(`errors.${errorKey}`)}
              </p>
            ) : null}
          </ModalBody>
          <ModalFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={busy}
              className="min-h-11"
            >
              {t('dialog.keep')}
            </Button>
            <Button
              type="submit"
              variant={blocking ? 'destructive' : 'primary'}
              loading={busy}
              disabled={busy || !online}
              className="min-h-11 flex-1"
            >
              {t(`dialog.${kind}.submit`)}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
