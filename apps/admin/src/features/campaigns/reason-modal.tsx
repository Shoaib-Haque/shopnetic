'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { campaignReasonBodySchema } from '@shopnetic/contracts';
import { Field, Input } from '@shopnetic/ui';
import { FormModal } from '@/components/crud/form-modal';
import { campaignErrorKey } from './campaign-display';

/** Asks for the reason that goes to the audit log, and to the seller when `sellerSees`. */
export function ReasonModal({
  title,
  message,
  submitLabel,
  sellerSees = false,
  onSubmit,
  onClose,
}: {
  title: ReactNode;
  message?: ReactNode;
  submitLabel: string;
  sellerSees?: boolean;
  /** Runs the action; the modal stays open and shows the error when it throws. */
  onSubmit: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations('campaigns');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (busy) return;
    const parsed = campaignReasonBodySchema.safeParse({ reason });
    if (!parsed.success) return setError(t('reasonError'));
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(parsed.data.reason);
    } catch (err) {
      setError(t(`errors.${campaignErrorKey(err)}`));
      setBusy(false);
    }
  }

  return (
    <FormModal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={title}
      description={message}
      onSubmit={(e) => void submit(e)}
      submitting={busy}
      submitLabel={submitLabel}
      size="sm"
    >
      <Field
        label={t('reason')}
        htmlFor="campaign-reason"
        error={error}
        hint={t(sellerSees ? 'reasonHintSeller' : 'reasonHint')}
      >
        <Input
          id="campaign-reason"
          value={reason}
          maxLength={500}
          aria-invalid={error !== undefined}
          onChange={(e) => {
            setReason(e.target.value);
            setError(undefined);
          }}
        />
      </Field>
    </FormModal>
  );
}
