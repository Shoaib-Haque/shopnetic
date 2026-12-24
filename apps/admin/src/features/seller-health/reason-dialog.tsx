'use client';

import { useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from '@shopnetic/ui';

const textareaCls =
  'w-full rounded-control border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

/**
 * One reason box for every seller-health action and appeal answer (plan/53 SD-P10).
 * `onConfirm` returns an error message to show, or null when done.
 */
export function ReasonDialog({
  open,
  title,
  description,
  label,
  confirmLabel,
  min,
  max,
  danger = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  label: string;
  confirmLabel: string;
  min: number;
  max: number;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<string | null>;
}) {
  const t = useTranslations('sellers.healthPage.dialog');
  const id = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const close = () => {
    if (savingRef.current) return;
    setReason('');
    setError(null);
    onClose();
  };

  const submit = async () => {
    if (savingRef.current) return;
    const r = reason.trim();
    if (r.length < min) return setError(t('tooShort', { min }));
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const failed = await onConfirm(r);
      if (failed) setError(failed);
      else setReason('');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={(o) => (!o ? close() : null)}>
      <ModalContent>
        <ModalHeader>
          <ModalTitle>{title}</ModalTitle>
          <ModalDescription>{description}</ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-2">
          <label htmlFor={`${id}-reason`} className="text-sm font-medium">
            {label}
          </label>
          <textarea
            id={`${id}-reason`}
            rows={3}
            value={reason}
            maxLength={max}
            disabled={saving}
            aria-invalid={error !== null}
            onChange={(e) => {
              setReason(e.target.value);
              setError(null);
            }}
            className={textareaCls}
          />
          <p className="text-xs text-muted-foreground">
            {t('count', { count: reason.length, min, max })}
          </p>
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={close}>
            {t('cancel')}
          </Button>
          <Button
            type="button"
            variant={danger ? 'destructive' : 'primary'}
            loading={saving}
            disabled={saving}
            onClick={() => void submit()}
          >
            {confirmLabel}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
