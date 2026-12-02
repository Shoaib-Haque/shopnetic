'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  BUYER_CONFIRM_EMAIL_MAX,
  BUYER_REASON_MAX,
  BUYER_REASON_MIN,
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
} from '@shopnetic/ui';
import { NoteArea } from '@/features/deliveries/note-area';
import type { BuyerErrorKey } from './error-copy';

export interface AnonymizeValues {
  reason: string;
  confirmEmail: string;
}

/**
 * GDPR anonymize (plan/43 BM3, BM-D3). Cannot be undone, so the buyer's email must be typed.
 * While something blocks it, the dialog says what and the button stays off.
 */
export function AnonymizeDialog({
  open,
  buyer,
  busy,
  online,
  errorKey,
  onSubmit,
  onClose,
}: {
  open: boolean;
  buyer: AdminBuyerDetail;
  busy: boolean;
  online: boolean;
  errorKey: BuyerErrorKey | null;
  onSubmit: (values: AnonymizeValues) => void;
  onClose: () => void;
}) {
  const t = useTranslations('buyers');
  const id = useId();
  const [reason, setReason] = useState('');
  const [email, setEmail] = useState('');
  const [tried, setTried] = useState(false);

  useEffect(() => {
    setReason('');
    setEmail('');
    setTried(false);
  }, [open]);

  const blocked = buyer.anonymizeBlockers.length > 0;
  const short = reason.trim().length < BUYER_REASON_MIN;
  const matches = email.trim().toLowerCase() === buyer.email.toLowerCase();

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (busy || !online || blocked) return;
    setTried(true);
    if (short || !matches) return;
    onSubmit({ reason: reason.trim(), confirmEmail: email.trim() });
  }

  return (
    <Modal open={open} onOpenChange={(o) => (!o && !busy ? onClose() : undefined)}>
      <ModalContent size="md" closeLabel={t('dialog.close')}>
        <ModalHeader>
          <ModalTitle className="break-words">
            {t('anonymize.title', { email: buyer.email })}
          </ModalTitle>
          <ModalDescription>{t('anonymize.body')}</ModalDescription>
        </ModalHeader>
        <form onSubmit={submit} noValidate>
          <ModalBody className="space-y-4">
            <ul className="list-disc space-y-1 ps-5 text-sm">
              <li>{t('anonymize.clears')}</li>
              <li>{t('anonymize.keeps')}</li>
              <li>{t('anonymize.points', { count: buyer.points })}</li>
            </ul>
            {blocked ? (
              <div
                role="status"
                data-testid="anonymize-blockers"
                className="space-y-1 rounded-md border border-warning bg-warning-muted p-3 text-sm text-foreground"
              >
                <p className="font-medium">{t('anonymize.blockedTitle')}</p>
                <ul className="list-disc space-y-1 ps-5">
                  {buyer.anonymizeBlockers.map((b) => (
                    <li key={b}>{t(`anonymize.blocker.${b}`)}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <>
                <Field
                  label={t('dialog.reason')}
                  htmlFor={`${id}-reason`}
                  hint={t('dialog.reasonHint')}
                  error={
                    tried && short
                      ? t('dialog.reasonRequired', { min: BUYER_REASON_MIN })
                      : undefined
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
                <Field
                  label={t('anonymize.confirmLabel', { email: buyer.email })}
                  htmlFor={`${id}-email`}
                  error={tried && !matches ? t('anonymize.confirmMismatch') : undefined}
                >
                  <Input
                    id={`${id}-email`}
                    type="email"
                    autoComplete="off"
                    spellCheck={false}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    maxLength={BUYER_CONFIRM_EMAIL_MAX}
                    aria-invalid={tried && !matches}
                    readOnly={busy}
                    className="min-h-11"
                  />
                </Field>
              </>
            )}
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
              variant="destructive"
              loading={busy}
              disabled={busy || !online || blocked}
              className="min-h-11 flex-1"
            >
              {t('anonymize.submit')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
