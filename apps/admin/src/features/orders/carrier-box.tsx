'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import type { AdminOrderBox } from '@shopnetic/contracts';
import { Button, Field, notify } from '@shopnetic/ui';
import { FormModal } from '@/components/crud/form-modal';
import { labelsErrorKey, switchToOwnStaff } from '@/features/carrier-labels/api';
import { NoteArea } from '@/features/deliveries/note-area';

const NOTE_MAX = 500;

type CarrierFacts = Pick<AdminOrderBox, 'id' | 'boxNo' | 'status' | 'way' | 'trackingNo' | 'label'>;

/** A label still being bought or voided blocks the switch (SH-T53). */
const labelOpen = (box: CarrierFacts): boolean =>
  box.label !== null && box.label.status !== 'failed' && box.label.status !== 'voided';

/** The switch is offered while the box waits and has no open label. */
export const canSwitchToOwnStaff = (box: CarrierFacts): boolean =>
  box.way === 'carrier' && box.status === 'waiting' && !labelOpen(box);

/**
 * Carrier line of one box on the admin order page, with "Switch to own staff"
 * (plan/50 SH-T53). Own-staff boxes show nothing here.
 */
export function CarrierBox({
  box,
  shop,
  canManage,
  disabled,
  onSwitched,
}: {
  box: CarrierFacts;
  shop: string;
  canManage: boolean;
  disabled: boolean;
  onSwitched: () => void;
}) {
  const t = useTranslations('orders.carrier');
  const [open, setOpen] = useState(false);
  if (box.way !== 'carrier') return null;
  return (
    <div className="space-y-1">
      <p className="break-words">
        {box.trackingNo ? t('byTracking', { tracking: box.trackingNo }) : t('by')}
      </p>
      {canManage && canSwitchToOwnStaff(box) ? (
        <Button
          variant="outline"
          className="min-h-11"
          disabled={disabled}
          aria-label={t('switchNamed', { no: box.boxNo, shop })}
          onClick={() => setOpen(true)}
        >
          {t('switch')}
        </Button>
      ) : null}
      {open ? (
        <SwitchModal
          boxId={box.id}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            onSwitched();
          }}
        />
      ) : null}
    </div>
  );
}

function SwitchModal({
  boxId,
  onClose,
  onDone,
}: {
  boxId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('orders.carrier');
  const tErr = useTranslations('shipping.labels.errors');
  const id = useId();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // State is too late for a second click in the same frame.
  const running = useRef(false);

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await switchToOwnStaff(boxId, { note: note.trim() });
      notify.saved(t('done'));
      onDone();
    } catch (err: unknown) {
      const key = labelsErrorKey(err);
      if (key === 'stale' || key === 'gone' || key === 'labelPending') {
        // The box changed meanwhile: reload to show where it stands.
        notify.error(tErr(key));
        onDone();
      } else {
        setFailure(key);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <FormModal
      open
      onOpenChange={(next) => (next || busy ? undefined : onClose())}
      title={t('title')}
      description={t('body')}
      onSubmit={(e) => void submit(e)}
      submitting={busy}
      submitLabel={t('confirm')}
      dirty={note !== ''}
    >
      <div className="space-y-4">
        {failure ? (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            {tErr(failure)}
          </p>
        ) : null}
        <Field label={t('note')} htmlFor={`${id}-note`} hint={t('noteHint')}>
          <NoteArea
            id={`${id}-note`}
            value={note}
            maxLength={NOTE_MAX}
            invalid={false}
            readOnly={busy}
            onChange={setNote}
          />
        </Field>
      </div>
    </FormModal>
  );
}
