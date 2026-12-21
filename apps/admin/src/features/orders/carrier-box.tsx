'use client';

import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import type { AdminOrderBox } from '@shopnetic/contracts';
import { Button, Field, notify } from '@shopnetic/ui';
import { FormModal } from '@/components/crud/form-modal';
import { labelsErrorKey, markLostByCarrier, switchToOwnStaff } from '@/features/carrier-labels/api';
import { NoteArea } from '@/features/deliveries/note-area';

const NOTE_MAX = 500;

type CarrierFacts = Pick<
  AdminOrderBox,
  | 'id'
  | 'boxNo'
  | 'status'
  | 'way'
  | 'trackingNo'
  | 'trackingUrl'
  | 'trackingEvents'
  | 'label'
  | 'attentionReason'
  | 'updatedAt'
  | 'canMarkLost'
>;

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
  const tLabels = useTranslations('shipping.labels');
  const [modal, setModal] = useState<'switch' | 'lost' | null>(null);
  if (box.way !== 'carrier') return null;
  return (
    <div className="space-y-1.5">
      <CarrierTracking
        facts={box}
        title={box.trackingNo ? t('byTracking', { tracking: box.trackingNo }) : t('by')}
        showNews={box.label?.status === 'bought'}
      >
        {box.attentionReason ? (
          <p className="text-xs font-medium text-destructive" data-testid="carrier-attention">
            {t('needsAttention', { reason: tLabels(`attentionReasons.${box.attentionReason}`) })}
          </p>
        ) : null}
      </CarrierTracking>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {canManage && canSwitchToOwnStaff(box) ? (
          <Button
            variant="outline"
            className="min-h-11"
            disabled={disabled}
            aria-label={t('switchNamed', { no: box.boxNo, shop })}
            onClick={() => setModal('switch')}
          >
            {t('switch')}
          </Button>
        ) : null}
        {canManage && box.canMarkLost && box.updatedAt ? (
          <Button
            variant="outline"
            className="min-h-11"
            disabled={disabled}
            aria-label={t('lost.named', { no: box.boxNo, shop })}
            onClick={() => setModal('lost')}
          >
            {t('lost.open')}
          </Button>
        ) : null}
      </div>
      {modal === 'switch' ? (
        <CarrierNoteModal
          mode="switch"
          boxId={box.id}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            onSwitched();
          }}
        />
      ) : null}
      {modal === 'lost' && box.updatedAt ? (
        <CarrierNoteModal
          mode="lost"
          boxId={box.id}
          expectedUpdatedAt={box.updatedAt}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            onSwitched();
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Title, link to the carrier, last news and scans (newest first) of a box or a return label.
 * `showNews`: say "No news yet" while there is no scan. `children` go under the title.
 */
export function CarrierTracking({
  facts,
  title,
  showNews,
  children,
}: {
  facts: Pick<CarrierFacts, 'trackingUrl' | 'trackingEvents'>;
  title: string;
  showNews: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations('orders.carrier');
  const locale = useLocale();
  const events = facts.trackingEvents ?? [];
  const latest = events[0];
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="break-words">{title}</p>
        {facts.trackingUrl ? (
          <a
            href={facts.trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-8 items-center gap-1 text-xs font-medium text-primary underline underline-offset-2 hover:opacity-80"
          >
            {t('trackOnCarrier')}
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </a>
        ) : null}
      </div>
      {children}
      {showNews || latest ? (
        latest ? (
          <div className="space-y-1 text-xs text-muted-foreground" data-testid="carrier-tracking">
            <p className="font-medium text-foreground">
              <span>{t(`trackingStatus.${latest.status}`)}</span>
              {' · '}
              <span>
                {t.rich('lastNews', {
                  when: formatScanTime(latest.time, locale),
                  time: (chunks) => <time dateTime={latest.time}>{chunks}</time>,
                })}
              </span>
            </p>
            <ul aria-label={t('scansLabel')} className="space-y-0.5 border-l pl-3">
              {events.map((ev, index) => {
                const place = [ev.city, ev.state, ev.country].filter(Boolean).join(', ');
                return (
                  <li key={`${ev.time}-${ev.status}-${index}`} className="break-words">
                    <time dateTime={ev.time}>{formatScanTime(ev.time, locale)}</time>
                    {place ? ` · ${place}` : ''}
                    {ev.substatus ? ` (${ev.substatus})` : ''}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t('noNews')}</p>
        )
      ) : null}
    </>
  );
}

function formatScanTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

// 409 (the box moved on, or is no longer open) and 404 reload the order to show where it stands.
const REFRESH_ON_KEYS = new Set(['stale', 'gone', 'labelPending']);

function CarrierNoteModal({
  mode,
  boxId,
  expectedUpdatedAt,
  onClose,
  onDone,
}: {
  mode: 'switch' | 'lost';
  boxId: string;
  expectedUpdatedAt?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('orders.carrier');
  const tErr = useTranslations('shipping.labels.errors');
  const id = useId();
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // State is too late for a second click in the same frame.
  const running = useRef(false);
  const isLost = mode === 'lost';
  const noteRequired = isLost && note.trim() === '';

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setTried(true);
    if (running.current || noteRequired) return;
    running.current = true;
    setBusy(true);
    setFailure(null);
    try {
      if (isLost && expectedUpdatedAt) {
        await markLostByCarrier(boxId, { note: note.trim(), expectedUpdatedAt });
        notify.saved(t('lost.done'));
      } else {
        await switchToOwnStaff(boxId, { note: note.trim() });
        notify.saved(t('done'));
      }
      onDone();
    } catch (err: unknown) {
      const key = labelsErrorKey(err);
      if (REFRESH_ON_KEYS.has(key)) {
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
      title={t(isLost ? 'lost.title' : 'title')}
      description={t(isLost ? 'lost.body' : 'body')}
      onSubmit={(e) => void submit(e)}
      submitting={busy}
      submitLabel={t(isLost ? 'lost.confirm' : 'confirm')}
      dirty={note !== ''}
    >
      <div className="space-y-4">
        {failure ? (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            {tErr(failure)}
          </p>
        ) : null}
        <Field
          label={t(isLost ? 'lost.note' : 'note')}
          htmlFor={`${id}-note`}
          hint={t(isLost ? 'lost.noteHint' : 'noteHint')}
          error={tried && noteRequired ? t('lost.noteRequired') : undefined}
        >
          <NoteArea
            id={`${id}-note`}
            value={note}
            maxLength={NOTE_MAX}
            invalid={tried && noteRequired}
            readOnly={busy}
            onChange={setNote}
          />
        </Field>
      </div>
    </FormModal>
  );
}
