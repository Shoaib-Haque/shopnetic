'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  ATTEMPT_NOTE_MAX,
  DELIVERY_ATTEMPT_GAP_HOURS,
  DELIVERY_MAX_ATTEMPTS,
  deliveryAttemptReasonSchema,
  goesBack,
  type DeliveryAttemptReason,
  type DeliveryParcel,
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
import type { DeliveryErrorKey } from './error-copy';
import { NoteArea } from './note-area';
import { useParcelName } from './parcel-name';

/** Why it could not be delivered; says first when the parcel goes back (plan/42 OL-D9, OL-D25). */
export function FailedDialog({
  parcel,
  busy,
  online,
  errorKey,
  onFailed,
  onClose,
}: {
  parcel: DeliveryParcel | null;
  busy: boolean;
  online: boolean;
  errorKey: DeliveryErrorKey | null;
  onFailed: (reason: DeliveryAttemptReason, note: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('deliveries');
  const parcelName = useParcelName();
  const id = useId();
  const [reason, setReason] = useState<DeliveryAttemptReason | null>(null);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const parcelId = parcel?.id;

  useEffect(() => {
    setReason(null);
    setNote('');
    setTried(false);
  }, [parcelId]);

  const attemptNo = (parcel?.attempts ?? 0) + 1;
  const back = reason !== null && goesBack(reason, attemptNo);
  // plan/50 SH3 adds the way back for one of several boxes; until then the server refuses it.
  const stuck = back && (parcel?.boxCount ?? 1) > 1;
  const tooSoon =
    reason !== null &&
    !goesBack(reason, 1) &&
    parcel?.nextAttemptAt != null &&
    new Date(parcel.nextAttemptAt).getTime() > Date.now();
  const noteMissing = reason === 'other' && note.trim() === '';
  const cod = parcel?.paymentMethodType === 'cod';

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (busy || !online) return;
    setTried(true);
    if (reason && !noteMissing && !tooSoon && !stuck) onFailed(reason, note.trim());
  }

  return (
    <Modal open={parcel !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>{t('failed.title', { number: parcelName(parcel) })}</ModalTitle>
          <ModalDescription>
            {t('attempt', { no: attemptNo, max: DELIVERY_MAX_ATTEMPTS })}
          </ModalDescription>
        </ModalHeader>
        <form onSubmit={submit} noValidate>
          <ModalBody className="space-y-4">
            <fieldset className="space-y-1" disabled={busy}>
              <legend className="mb-1 text-sm font-medium">{t('failed.reason')}</legend>
              {deliveryAttemptReasonSchema.options.map((r) => (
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
                  {t(`reasons.${r}`)}
                </label>
              ))}
              {tried && !reason ? (
                <p role="alert" className="text-sm text-destructive">
                  {t('failed.reasonRequired')}
                </p>
              ) : null}
            </fieldset>
            <Field
              label={t(reason === 'other' ? 'failed.note' : 'failed.noteOptional')}
              htmlFor={`${id}-note`}
              error={tried && noteMissing ? t('failed.noteRequired') : undefined}
            >
              <NoteArea
                id={`${id}-note`}
                value={note}
                onChange={setNote}
                maxLength={ATTEMPT_NOTE_MAX}
                invalid={tried && noteMissing}
                readOnly={busy}
              />
            </Field>
            {tooSoon ? (
              <p role="alert" className="text-sm text-destructive">
                {t('errors.tooSoon', { hours: DELIVERY_ATTEMPT_GAP_HOURS })}
              </p>
            ) : stuck ? (
              <p role="alert" className="text-sm text-destructive">
                {t('errors.boxReturn')}
              </p>
            ) : back ? (
              <p role="status" className="rounded-lg border border-warning bg-muted p-3 text-sm">
                {t('failed.back')}{' '}
                {cod
                  ? null
                  : t(reason === 'refused' ? 'failed.refundRefused' : 'failed.refundFull')}
              </p>
            ) : null}
            {errorKey ? (
              <p role="alert" className="text-sm text-destructive">
                {t(`errors.${errorKey}`, { hours: DELIVERY_ATTEMPT_GAP_HOURS })}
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
              {t('pickup.notNow')}
            </Button>
            <Button
              type="submit"
              variant={back ? 'destructive' : 'primary'}
              loading={busy}
              disabled={busy || !online || tooSoon || stuck}
              className="min-h-11 flex-1"
            >
              {t(back ? 'failed.submitBack' : 'failed.submit')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
