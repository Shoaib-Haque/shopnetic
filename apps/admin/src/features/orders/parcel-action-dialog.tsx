'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  ADMIN_ORDER_NOTE_MIN,
  CANCEL_NOTE_MAX,
  sendBackReasonSchema,
  staffCancelReasonSchema,
  type AdminOrderBox,
  type AdminOrderParcel,
} from '@shopnetic/contracts';
import {
  Button,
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
import type { OrderErrorKey } from './error-copy';

export type ParcelAction = 'cancel' | 'sendBack';

/** One shop's part of the order, or one of its boxes (plan/50 SH3). */
export interface ParcelActionTarget {
  action: ParcelAction;
  parcel: AdminOrderParcel;
  box: AdminOrderBox | null;
}

/**
 * Cancel before pickup, or send back after pickup (plan/42 section 8, OL-7a). Reason and note are
 * required; the note is for staff only.
 */
export function ParcelActionDialog({
  target,
  isCard,
  busy,
  online,
  errorKey,
  onSubmit,
  onClose,
}: {
  target: ParcelActionTarget | null;
  isCard: boolean;
  busy: boolean;
  online: boolean;
  errorKey: OrderErrorKey | null;
  onSubmit: (reason: string, note: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('orders');
  const id = useId();
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const key = `${target?.action ?? ''}${target?.box?.id ?? target?.parcel.id ?? ''}`;

  useEffect(() => {
    setReason(null);
    setNote('');
    setTried(false);
  }, [key]);

  const kind = target?.action ?? 'cancel';
  const box = target?.box ?? null;
  const shop = target?.parcel.sellerName ?? '';
  const reasons =
    kind === 'sendBack' ? sendBackReasonSchema.options : staffCancelReasonSchema.options;
  const short = note.trim().length < ADMIN_ORDER_NOTE_MIN;

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (busy || !online) return;
    setTried(true);
    if (reason && !short) onSubmit(reason, note.trim());
  }

  return (
    <Modal open={target !== null} onOpenChange={(o) => (!o && !busy ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>
            {box ? t(`${kind}.titleBox`, { no: box.boxNo, shop }) : t(`${kind}.title`, { shop })}
          </ModalTitle>
          <ModalDescription>
            {t(`${kind}.body`)}{' '}
            {t(box ? 'boxes.refundHint' : isCard ? `${kind}.card` : `${kind}.cod`)}
          </ModalDescription>
        </ModalHeader>
        <form onSubmit={submit} noValidate>
          <ModalBody className="space-y-4">
            <fieldset className="space-y-1" disabled={busy}>
              <legend className="mb-1 text-sm font-medium">{t('reason')}</legend>
              {reasons.map((r) => (
                <label
                  key={r}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-muted"
                >
                  <input
                    type="radio"
                    name={`${id}-reason`}
                    checked={reason === r}
                    onChange={() => setReason(r)}
                    className="size-4 accent-primary"
                  />
                  {t(`${kind}.reasons.${r}`)}
                </label>
              ))}
              {tried && !reason ? (
                <p role="alert" className="text-sm text-destructive">
                  {t('reasonRequired')}
                </p>
              ) : null}
            </fieldset>
            <Field
              label={t('note')}
              htmlFor={`${id}-note`}
              hint={t('noteHint')}
              error={tried && short ? t('noteRequired', { min: ADMIN_ORDER_NOTE_MIN }) : undefined}
            >
              <NoteArea
                id={`${id}-note`}
                value={note}
                onChange={setNote}
                maxLength={CANCEL_NOTE_MAX}
                invalid={tried && short}
                readOnly={busy}
              />
            </Field>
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
              {t('keep')}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              loading={busy}
              disabled={busy || !online}
              className="min-h-11 flex-1"
            >
              {t(box ? `${kind}.submitBox` : `${kind}.submit`)}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
