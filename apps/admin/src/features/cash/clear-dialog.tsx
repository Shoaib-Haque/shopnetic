'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { CASH_NOTE_MAX, CASH_NOTE_MIN, type CodBlock } from '@shopnetic/contracts';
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
import type { CashErrorKey } from './error-copy';

/** Cash on delivery again for one buyer, with the reason (OL-D24). */
export function ClearDialog({
  block,
  busy,
  online,
  errorKey,
  onClear,
  onClose,
}: {
  block: CodBlock | null;
  busy: boolean;
  online: boolean;
  errorKey: CashErrorKey | null;
  onClear: (note: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('cash');
  const id = useId();
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const accountId = block?.account.id;

  useEffect(() => {
    setNote('');
    setTried(false);
  }, [accountId]);

  const short = note.trim().length < CASH_NOTE_MIN;

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (busy || !online) return;
    setTried(true);
    if (!short) onClear(note.trim());
  }

  return (
    <Modal open={block !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>{t('block.title')}</ModalTitle>
          <ModalDescription className="break-words">
            {t('block.body', { name: block?.account.email ?? '' })}
          </ModalDescription>
        </ModalHeader>
        <form onSubmit={submit} noValidate>
          <ModalBody className="space-y-4">
            <Field
              label={t('block.note')}
              htmlFor={`${id}-note`}
              error={tried && short ? t('block.noteRequired') : undefined}
            >
              <NoteArea
                id={`${id}-note`}
                value={note}
                onChange={setNote}
                maxLength={CASH_NOTE_MAX}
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
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              loading={busy}
              disabled={busy || !online}
              className="min-h-11 flex-1"
            >
              {t('block.clear')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
