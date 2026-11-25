'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  DELIVERY_CODE_LENGTH,
  RECEIVED_BY_MAX,
  WITHOUT_CODE_REASON_MAX,
  deliverRequestSchema,
  type DeliverRequest,
  type DeliveryParcel,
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
} from '@shopnetic/ui';
import type { DeliveryErrorKey } from './error-copy';
import { NoteArea } from './note-area';

/** Receiver name plus the buyer's code, or a reason why there is none (plan/42 OL-D7, OL-D8). */
export function DeliverDialog({
  parcel,
  busy,
  online,
  errorKey,
  locked,
  onDeliver,
  onClose,
}: {
  parcel: DeliveryParcel | null;
  busy: boolean;
  online: boolean;
  errorKey: DeliveryErrorKey | null;
  /** Too many wrong codes: only the way without a code is left. */
  locked: boolean;
  onDeliver: (body: DeliverRequest) => void;
  onClose: () => void;
}) {
  const t = useTranslations('deliveries');
  const id = useId();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [noCode, setNoCode] = useState(false);
  const [tried, setTried] = useState(false);
  const [wasLocked, setWasLocked] = useState(false);
  const parcelId = parcel?.id;

  useEffect(() => {
    setName('');
    setCode('');
    setReason('');
    setNoCode(false);
    setTried(false);
    setWasLocked(false);
  }, [parcelId]);

  // It stays locked also while the next answer is awaited.
  useEffect(() => {
    if (!locked) return;
    setWasLocked(true);
    setTried(false);
  }, [locked]);

  const withoutCode = noCode || wasLocked;
  const body = deliverRequestSchema.safeParse(
    withoutCode ? { receivedBy: name, withoutCodeReason: reason } : { receivedBy: name, code },
  );
  const nameMissing = tried && name.trim() === '';
  const codeShort = tried && code.length !== DELIVERY_CODE_LENGTH;
  const reasonShort = tried && reason.trim().length < 3;
  const serverError = errorKey && errorKey !== 'codeLocked' ? t(`errors.${errorKey}`) : undefined;

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (busy || !online) return;
    setTried(true);
    if (body.success) onDeliver(body.data);
  }

  return (
    <Modal open={parcel !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>{t('deliver.title', { number: parcel?.orderNumber ?? '' })}</ModalTitle>
          <ModalDescription>
            {t('deliver.to', { name: parcel?.receiver?.name ?? '' })}
          </ModalDescription>
        </ModalHeader>
        <form onSubmit={submit} noValidate>
          <ModalBody className="space-y-4">
            {wasLocked ? (
              <p role="alert" className="text-sm font-medium text-destructive">
                {t('errors.codeLocked')}
              </p>
            ) : null}
            <Field
              label={t('deliver.receivedBy')}
              htmlFor={`${id}-name`}
              error={nameMissing ? t('deliver.nameRequired') : undefined}
            >
              <Input
                id={`${id}-name`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                invalid={nameMissing}
                maxLength={RECEIVED_BY_MAX}
                autoComplete="off"
                readOnly={busy}
                className="h-12"
              />
            </Field>
            {withoutCode ? (
              <Field
                label={t('deliver.reason')}
                htmlFor={`${id}-reason`}
                hint={t('deliver.reasonHint')}
                error={reasonShort ? t('deliver.reasonRequired') : serverError}
              >
                <NoteArea
                  id={`${id}-reason`}
                  value={reason}
                  onChange={setReason}
                  maxLength={WITHOUT_CODE_REASON_MAX}
                  invalid={reasonShort}
                  readOnly={busy}
                />
              </Field>
            ) : (
              <Field
                label={t('deliver.code')}
                htmlFor={`${id}-code`}
                hint={t('deliver.codeHint')}
                error={codeShort ? t('deliver.codeShort') : serverError}
              >
                <Input
                  id={`${id}-code`}
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, '').slice(0, DELIVERY_CODE_LENGTH))
                  }
                  invalid={codeShort || serverError !== undefined}
                  inputMode="numeric"
                  autoComplete="off"
                  // Not `disabled`: that would take the focus away before a second try.
                  readOnly={busy}
                  className="h-14 text-center font-mono text-2xl tracking-widest"
                />
              </Field>
            )}
            {wasLocked ? null : (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setNoCode((v) => !v);
                  setTried(false);
                }}
                disabled={busy}
                className="min-h-11 w-full"
              >
                {t(noCode ? 'deliver.useCode' : 'deliver.noCode')}
              </Button>
            )}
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
              loading={busy}
              disabled={busy || !online}
              className="min-h-11 flex-1"
            >
              {t('deliver.submit')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
