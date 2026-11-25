'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  CASH_NOTE_MAX,
  CASH_NOTE_MIN,
  CASH_RECEIVED_MAX,
  formatMoney,
  type CashHandinRequest,
  type CashHolder,
  type CashSummary,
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
  Skeleton,
} from '@shopnetic/ui';
import { NoteArea } from '@/features/deliveries/note-area';
import { parseDollarsToMinor } from '@/lib/dollars';
import { fetchHolder, newId } from './api';
import { cashErrorKey, type CashErrorKey } from './error-copy';

/** The office counts the cash; another amount than expected needs a note (OL-6). */
export function HandinDialog({
  holder,
  locale,
  busy,
  online,
  errorKey,
  onReceive,
  onClose,
}: {
  holder: CashHolder | null;
  locale: string;
  busy: boolean;
  online: boolean;
  errorKey: CashErrorKey | null;
  onReceive: (body: CashHandinRequest) => void;
  onClose: () => void;
}) {
  const t = useTranslations('cash');
  const id = useId();
  const [summary, setSummary] = useState<CashSummary | null>(null);
  const [loadError, setLoadError] = useState<CashErrorKey | null>(null);
  const [received, setReceived] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const requestId = useRef('');
  const loadNo = useRef(0);
  const staffId = holder?.staff.id;
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);

  const load = useCallback(async (staffAccountId: string): Promise<void> => {
    const no = ++loadNo.current;
    setLoadError(null);
    setSummary(null);
    try {
      const result = await fetchHolder(staffAccountId);
      if (no === loadNo.current) setSummary(result);
    } catch (err: unknown) {
      if (no === loadNo.current) setLoadError(cashErrorKey(err));
    }
  }, []);

  useEffect(() => {
    loadNo.current += 1;
    setReceived('');
    setNote('');
    setTried(false);
    if (!staffId) return;
    // One hand-in per opened dialog, however often it is sent.
    requestId.current = newId();
    void load(staffId);
  }, [staffId, load]);

  const expected = summary?.totalMinor ?? 0;
  const parsed = parseDollarsToMinor(received);
  const counted = parsed.success ? parsed.minor : null;
  const tooLarge = counted !== null && counted > CASH_RECEIVED_MAX;
  const difference = counted === null || tooLarge ? 0 : counted - expected;
  const noteShort = difference !== 0 && note.trim().length < CASH_NOTE_MIN;
  const amountError =
    tooLarge && received !== ''
      ? t('handin.tooLarge')
      : tried && counted === null
        ? t('handin.invalid')
        : undefined;

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (busy || !online || !staffId || !summary) return;
    setTried(true);
    if (counted === null || tooLarge || noteShort || expected === 0) return;
    onReceive({
      id: requestId.current,
      staffAccountId: staffId,
      expectedMinor: expected,
      receivedMinor: counted,
      ...(difference !== 0 ? { note: note.trim() } : {}),
    });
  }

  return (
    <Modal open={holder !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>{t('handin.title')}</ModalTitle>
          <ModalDescription className="break-words">
            {t('handin.from', { name: holder?.staff.email ?? '' })}
          </ModalDescription>
        </ModalHeader>
        <form onSubmit={submit} noValidate>
          <ModalBody className="space-y-4">
            {loadError ? (
              <div role="alert" className="space-y-3 text-center">
                <p className="text-sm text-destructive">{t(`errors.${loadError}`)}</p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => staffId && void load(staffId)}
                  className="min-h-11"
                >
                  {t('retry')}
                </Button>
              </div>
            ) : !summary ? (
              <div className="space-y-3" role="status" aria-label={t('loading')}>
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-11 w-full" />
              </div>
            ) : (
              <>
                <div className="rounded-lg bg-muted p-3">
                  <p className="text-sm text-muted-foreground">{t('handin.expected')}</p>
                  <p className="text-2xl font-semibold tabular-nums">{money(expected)}</p>
                </div>
                <div
                  className="max-h-40 overflow-y-auto"
                  tabIndex={0}
                  aria-label={t('handin.parcels')}
                  role="region"
                >
                  <ul className="divide-y text-sm">
                    {summary.parcels.map((p) => (
                      <li key={p.id} className="flex justify-between gap-3 py-1.5">
                        <span className="min-w-0 break-words font-mono">{p.orderNumber}</span>
                        <span className="shrink-0 tabular-nums">{money(p.amountMinor)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                {summary.parcels.length < summary.parcelCount ? (
                  <p className="text-xs text-muted-foreground">
                    {t('handin.more', { count: summary.parcels.length })}
                  </p>
                ) : null}
                <Field label={t('handin.received')} htmlFor={`${id}-received`} error={amountError}>
                  <Input
                    id={`${id}-received`}
                    value={received}
                    onChange={(e) => setReceived(e.target.value)}
                    invalid={amountError !== undefined}
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={12}
                    readOnly={busy}
                    className="h-12 text-lg tabular-nums"
                  />
                </Field>
                {difference !== 0 ? (
                  <>
                    <p role="status" className="text-sm font-medium text-warning">
                      {t(difference < 0 ? 'handin.short' : 'handin.over', {
                        amount: money(Math.abs(difference)),
                      })}
                    </p>
                    <Field
                      label={t('handin.note')}
                      htmlFor={`${id}-note`}
                      error={tried && noteShort ? t('handin.noteRequired') : undefined}
                    >
                      <NoteArea
                        id={`${id}-note`}
                        value={note}
                        onChange={setNote}
                        maxLength={CASH_NOTE_MAX}
                        invalid={tried && noteShort}
                        readOnly={busy}
                      />
                    </Field>
                  </>
                ) : null}
                <p className="text-xs text-muted-foreground">{t('handin.final')}</p>
                {errorKey ? (
                  <p role="alert" className="text-sm text-destructive">
                    {t(`errors.${errorKey}`)}
                  </p>
                ) : null}
              </>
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
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              loading={busy}
              disabled={busy || !online || !summary || expected === 0}
              className="min-h-11 flex-1"
            >
              {counted === null || tooLarge
                ? t('handin.submitPlain')
                : t('handin.submit', { amount: money(counted) })}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
