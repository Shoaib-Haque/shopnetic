'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  adminReturnViewSchema,
  type AdminReturnView,
  type DeliveryStaff,
} from '@shopnetic/contracts';
import { Button, notify } from '@shopnetic/ui';
import { adminApi, AdminApiError } from '@/features/admin-api/client';
import { fetchDeliveryStaff } from '@/features/deliveries/admin-api';
import { NoteArea } from '@/features/deliveries/note-area';

type Action = 'cancel' | 'forceAccept' | 'reassign' | 'ownStaff';
const PATHS = { cancel: 'cancel', forceAccept: 'force-accept', ownStaff: 'own-staff' } as const;
const POOL = 'pool';
const MIN = 3;
const MAX = 500;

/**
 * plan/47 RT5 (RT-T22): staff actions on one return, for `return:manage` only. The text and the
 * chosen driver are kept on any failure.
 */
export function ReturnActionsPanel({
  detail,
  online,
  onChanged,
  onReload,
}: {
  detail: AdminReturnView;
  online: boolean;
  onChanged: (next: AdminReturnView) => void;
  onReload: () => void;
}) {
  const t = useTranslations('orders.returns.actions');
  const id = useId();
  const [open, setOpen] = useState<Action | null>(null);
  const [text, setText] = useState('');
  const [driver, setDriver] = useState(POOL);
  const [staff, setStaff] = useState<DeliveryStaff[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    if (open !== 'reassign' || staff) return;
    fetchDeliveryStaff()
      .then(setStaff)
      .catch(() => setError(t('staffFailed')));
  }, [open, staff, t]);

  const can = detail.actions;
  if (!can || (!can.cancel && !can.forceAccept && !can.reassign && !can.ownStaff)) return null;

  const byCarrier = detail.way === 'carrier';
  const trimmed = text.trim();
  const textInvalid = open !== 'reassign' && (trimmed.length < MIN || trimmed.length > MAX);

  const start = (a: Action) => {
    setOpen(a);
    setText('');
    setTouched(false);
    setError(null);
    setDriver(POOL);
  };

  const submit = async () => {
    if (!open) return;
    setTouched(true);
    if (textInvalid || lock.current) return;
    if (!online || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setError(t('offline'));
      return;
    }
    lock.current = true;
    setBusy(true);
    setError(null);
    const path = `/returns/${encodeURIComponent(detail.returnNumber)}`;
    try {
      const raw =
        open === 'reassign'
          ? await adminApi<unknown>(`${path}/reassign`, {
              method: 'POST',
              body: {
                staffAccountId: driver === POOL ? null : driver,
                expectedAssignedTo: detail.assignedTo ?? null,
              },
            })
          : await adminApi<unknown>(`${path}/${PATHS[open]}`, {
              method: 'POST',
              body:
                open === 'cancel'
                  ? { expectedUpdatedAt: detail.updatedAt, reason: trimmed }
                  : { expectedUpdatedAt: detail.updatedAt, note: trimmed },
            });
      const parsed = adminReturnViewSchema.safeParse(raw);
      notify.saved(t(`done.${open}`));
      setOpen(null);
      if (parsed.success) onChanged(parsed.data);
      else onReload();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 0) setError(t('offline'));
      else if (err instanceof AdminApiError && err.code === 'LABEL_PENDING') {
        setError(t('labelPending'));
      } else if (err instanceof AdminApiError && err.code === 'LABEL_ALREADY_SCANNED') {
        setError(t('labelScanned'));
        onReload();
      } else if (err instanceof AdminApiError && err.status === 409) {
        setError(t('conflict'));
        onReload();
      } else if (err instanceof AdminApiError && err.status === 403) setError(t('forbidden'));
      else setError(t('failed'));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };

  return (
    <div className="space-y-3 rounded border p-3" data-testid="return-actions">
      <h3 className="text-sm font-semibold">{t('title')}</h3>
      {open === null ? (
        <div className="flex flex-wrap gap-2">
          {can.reassign ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => start('reassign')}
            >
              {t('reassign')}
            </Button>
          ) : null}
          {can.ownStaff ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => start('ownStaff')}
            >
              {t('ownStaff')}
            </Button>
          ) : null}
          {can.cancel ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => start('cancel')}
            >
              {t('cancel')}
            </Button>
          ) : null}
          {can.forceAccept ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => start('forceAccept')}
            >
              {t('forceAccept')}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {t(
              `hint.${open === 'forceAccept' && byCarrier ? 'forceAcceptCarrier' : open === 'ownStaff' && detail.status === 'sending_back' ? 'ownStaffSendBack' : open}`,
            )}
          </p>
          {open === 'reassign' ? (
            <>
              <label htmlFor={`${id}-driver`} className="text-sm font-medium">
                {t('driverLabel')}
              </label>
              <select
                id={`${id}-driver`}
                value={driver}
                disabled={staff === null}
                onChange={(e) => setDriver(e.target.value)}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value={POOL}>{t('pool')}</option>
                {(staff ?? [])
                  .filter((s) => s.id !== detail.assignedTo)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.email}
                    </option>
                  ))}
              </select>
            </>
          ) : (
            <>
              <label htmlFor={`${id}-text`} className="text-sm font-medium">
                {t(open === 'cancel' ? 'reasonLabel' : 'noteLabel')}
              </label>
              <NoteArea
                id={`${id}-text`}
                value={text}
                onChange={(v) => {
                  setText(v);
                  setTouched(true);
                }}
                maxLength={MAX}
                invalid={touched && textInvalid}
                readOnly={busy}
              />
              {touched && textInvalid ? (
                <p className="text-xs text-destructive">
                  {t('textLength', { min: MIN, max: MAX })}
                </p>
              ) : null}
            </>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={() => setOpen(null)}
            >
              {t('back')}
            </Button>
            <Button
              type="button"
              className="min-h-11"
              disabled={busy}
              loading={busy}
              onClick={() => void submit()}
            >
              {t(`confirm.${open}`)}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
