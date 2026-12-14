'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  DELIVERY_ATTEMPT_GAP_HOURS,
  deliveryAttemptReasonSchema,
  type DeliveryAttemptReason,
  type DeliveryReturn,
} from '@shopnetic/contracts';
import { Button, Input, Skeleton } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import {
  collectDeliveryReturn,
  collectReturnFromSeller,
  deliverReturnToBuyer,
  failDeliveryReturnAttempt,
  fetchDeliveryReturns,
  handDeliveryReturnToSeller,
  releaseDeliveryReturn,
  takeDeliveryReturn,
} from './api';

export function ReturnPickupsPanel({ view, online }: { view: 'pool' | 'mine'; online: boolean }) {
  const t = useTranslations('deliveries');
  const [items, setItems] = useState<DeliveryReturn[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [collectTarget, setCollectTarget] = useState<DeliveryReturn | null>(null);
  // plan/47 RT5: the same code form hands the rejected items back to the buyer.
  const deliverMode = collectTarget?.direction === 'to_buyer';
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [failTarget, setFailTarget] = useState<DeliveryReturn | null>(null);
  const [failReason, setFailReason] = useState<DeliveryAttemptReason>('nobody_home');
  const [failNote, setFailNote] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const lockRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchDeliveryReturns(view);
      setItems(page.data);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 0) {
        setError(t('returns.offline'));
      } else {
        setError(t('returns.loadFailed'));
      }
    } finally {
      setLoading(false);
    }
  }, [view, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTake = async (ret: DeliveryReturn) => {
    if (lockRef.current) return;
    if (!online) {
      setActionError(t('returns.offline'));
      return;
    }
    lockRef.current = true;
    setBusyId(ret.id);
    setActionError(null);
    try {
      await takeDeliveryReturn(ret.id);
      setItems((prev) => prev.filter((x) => x.id !== ret.id));
    } catch (err) {
      setActionError(
        err instanceof AdminApiError && err.status === 0
          ? t('returns.offline')
          : t('errors.generic'),
      );
    } finally {
      setBusyId(null);
      lockRef.current = false;
    }
  };

  const handleRelease = async (ret: DeliveryReturn) => {
    if (lockRef.current) return;
    lockRef.current = true;
    setBusyId(ret.id);
    setActionError(null);
    try {
      await releaseDeliveryReturn(ret.id);
      setItems((prev) => prev.filter((x) => x.id !== ret.id));
    } catch (err) {
      setActionError(
        err instanceof AdminApiError && err.status === 0
          ? t('returns.offline')
          : t('errors.generic'),
      );
    } finally {
      setBusyId(null);
      lockRef.current = false;
    }
  };

  const handleCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectTarget || lockRef.current) return;
    const trimmed = codeInput.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setCodeError(t('returns.codeInvalid'));
      return;
    }
    if (!online) {
      setCodeError(t('returns.offline'));
      return;
    }
    lockRef.current = true;
    setBusyId(collectTarget.id);
    setCodeError(null);
    try {
      const updated = deliverMode
        ? await deliverReturnToBuyer(collectTarget.id, trimmed)
        : await collectDeliveryReturn(collectTarget.id, trimmed);
      setActionError(null);
      setItems((prev) =>
        updated.status === 'closed'
          ? prev.filter((x) => x.id !== updated.id)
          : prev.map((x) => (x.id === updated.id ? updated : x)),
      );
      setCollectTarget(null);
      setCodeInput('');
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 0) setCodeError(t('returns.offline'));
        else if (err.code === 'CODE_LOCKED') setCodeError(t('returns.codeLocked'));
        else if (err.code === 'CODE_INVALID') setCodeError(t('returns.codeWrong'));
        else setCodeError(t('errors.generic'));
      } else {
        setCodeError(t('errors.generic'));
      }
    } finally {
      setBusyId(null);
      lockRef.current = false;
    }
  };

  const handleAttemptFailed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!failTarget || lockRef.current) return;
    if (!online) {
      setActionError(t('returns.offline'));
      return;
    }
    lockRef.current = true;
    setBusyId(failTarget.id);
    setActionError(null);
    try {
      const updated = await failDeliveryReturnAttempt(failTarget.id, {
        reason: failReason,
        note: failNote.trim() || undefined,
      });
      if (updated.status === 'cancelled') {
        setItems((prev) => prev.filter((x) => x.id !== updated.id));
      } else {
        setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      }
      setFailTarget(null);
      setFailNote('');
    } catch (err) {
      setActionError(
        err instanceof AdminApiError && err.status === 0
          ? t('returns.offline')
          : err instanceof AdminApiError && err.code === 'ATTEMPT_TOO_SOON'
            ? t('returns.tooSoon', { hours: DELIVERY_ATTEMPT_GAP_HOURS })
            : t('errors.generic'),
      );
    } finally {
      setBusyId(null);
      lockRef.current = false;
    }
  };

  const handleCollectFromSeller = async (ret: DeliveryReturn) => {
    if (lockRef.current) return;
    if (!online) {
      setActionError(t('returns.offline'));
      return;
    }
    lockRef.current = true;
    setBusyId(ret.id);
    setActionError(null);
    try {
      const updated = await collectReturnFromSeller(ret.id);
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setActionError(
        err instanceof AdminApiError && err.status === 0
          ? t('returns.offline')
          : t('errors.generic'),
      );
    } finally {
      setBusyId(null);
      lockRef.current = false;
    }
  };

  const handleHandToSeller = async (ret: DeliveryReturn) => {
    if (lockRef.current) return;
    if (!online) {
      setActionError(t('returns.offline'));
      return;
    }
    lockRef.current = true;
    setBusyId(ret.id);
    setActionError(null);
    try {
      await handDeliveryReturnToSeller(ret.id);
      setItems((prev) => prev.filter((x) => x.id !== ret.id));
    } catch (err) {
      setActionError(
        err instanceof AdminApiError && err.status === 0
          ? t('returns.offline')
          : t('errors.generic'),
      );
    } finally {
      setBusyId(null);
      lockRef.current = false;
    }
  };

  if (loading) {
    return (
      <div className="space-y-3 pt-4">
        <h2 className="text-base font-semibold">{t('returns.heading')}</h2>
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 space-y-2 mt-4">
        <p className="text-sm text-destructive">{error}</p>
        <Button type="button" variant="outline" onClick={() => void load()} className="min-h-11">
          {t('retry')}
        </Button>
      </div>
    );
  }

  if (items.length === 0) return null;

  return (
    <div className="space-y-3 pt-4 border-t">
      <h2 className="text-base font-semibold">{t('returns.heading')}</h2>
      {actionError ? (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      ) : null}

      <div className="space-y-3">
        {items.map((ret) => (
          <div key={ret.id} className="rounded-xl border bg-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-semibold">{ret.returnNumber}</span>
                <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                  {ret.direction === 'to_buyer' ? t('returns.sendBackBadge') : t('returns.badge')}
                </span>
              </div>
              <span className="text-xs text-muted-foreground">
                {t('attempt', { no: ret.attemptCount, max: 3 })}
              </span>
            </div>

            {ret.direction === 'to_buyer' ? (
              <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                <div>
                  <p className="font-medium text-foreground">{t('returns.fromSeller')}</p>
                  <p>{ret.sellerName}</p>
                  {ret.sellerAddress ? (
                    <p>
                      {ret.sellerAddress.line1}, {ret.sellerAddress.city}
                    </p>
                  ) : null}
                </div>
                <div>
                  <p className="font-medium text-foreground">{t('returns.toBuyer')}</p>
                  {ret.deliverTo ? (
                    <>
                      <p>{ret.deliverTo.name}</p>
                      <p>
                        {ret.deliverTo.line1}
                        {ret.deliverTo.line2 ? `, ${ret.deliverTo.line2}` : ''},{' '}
                        {ret.deliverTo.city}
                      </p>
                      {ret.deliverTo.phone ? <p>{ret.deliverTo.phone}</p> : null}
                    </>
                  ) : (
                    <p>{[ret.buyerCity, ret.buyerState].filter(Boolean).join(', ')}</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                <div>
                  <p className="font-medium text-foreground">{t('returns.fromBuyer')}</p>
                  {ret.pickupFrom ? (
                    <>
                      <p>{ret.pickupFrom.name}</p>
                      <p>
                        {ret.pickupFrom.line1}
                        {ret.pickupFrom.line2 ? `, ${ret.pickupFrom.line2}` : ''},{' '}
                        {ret.pickupFrom.city}
                      </p>
                      {ret.pickupFrom.phone ? <p>{ret.pickupFrom.phone}</p> : null}
                    </>
                  ) : (
                    <p>{[ret.buyerCity, ret.buyerState].filter(Boolean).join(', ')}</p>
                  )}
                </div>
                <div>
                  <p className="font-medium text-foreground">{t('returns.toSeller')}</p>
                  <p>{ret.sellerName}</p>
                  {ret.sellerAddress ? (
                    <p>
                      {ret.sellerAddress.line1}, {ret.sellerAddress.city}
                    </p>
                  ) : null}
                </div>
              </div>
            )}

            <ul className="space-y-1 text-sm">
              {ret.lines.map((l) => (
                <li key={l.id} className="flex justify-between gap-2">
                  <span>
                    {l.title} × {l.qty}
                  </span>
                  <span className="text-muted-foreground">
                    {t.has(`returns.reasons.${l.reason}`)
                      ? t(`returns.reasons.${l.reason}`)
                      : l.reason}
                  </span>
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap gap-2">
              {ret.status === 'approved' ? (
                <Button
                  type="button"
                  onClick={() => void handleTake(ret)}
                  disabled={busyId === ret.id}
                  loading={busyId === ret.id}
                  className="min-h-11"
                >
                  {t('returns.take')}
                </Button>
              ) : null}
              {ret.status === 'pickup_assigned' ? (
                <>
                  <Button
                    type="button"
                    onClick={() => {
                      setCollectTarget(ret);
                      setCodeInput('');
                      setCodeError(null);
                    }}
                    disabled={busyId === ret.id}
                    className="min-h-11"
                  >
                    {t('returns.collect')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setFailTarget(ret);
                      setFailReason('nobody_home');
                      setFailNote('');
                    }}
                    disabled={busyId === ret.id}
                    className="min-h-11"
                  >
                    {t('returns.attemptFailed')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleRelease(ret)}
                    disabled={busyId === ret.id}
                    className="min-h-11"
                  >
                    {t('returns.release')}
                  </Button>
                </>
              ) : null}
              {ret.status === 'sending_back' && view === 'pool' ? (
                <Button
                  type="button"
                  onClick={() => void handleTake(ret)}
                  disabled={busyId === ret.id}
                  loading={busyId === ret.id}
                  className="min-h-11"
                >
                  {t('returns.take')}
                </Button>
              ) : null}
              {ret.status === 'sending_back' && view === 'mine' && !ret.sendBackPickedUpAt ? (
                <>
                  <Button
                    type="button"
                    onClick={() => void handleCollectFromSeller(ret)}
                    disabled={busyId === ret.id}
                    loading={busyId === ret.id}
                    className="min-h-11"
                  >
                    {t('returns.collectFromSeller')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleRelease(ret)}
                    disabled={busyId === ret.id}
                    className="min-h-11"
                  >
                    {t('returns.release')}
                  </Button>
                </>
              ) : null}
              {ret.status === 'sending_back' && view === 'mine' && ret.sendBackPickedUpAt ? (
                <>
                  <Button
                    type="button"
                    onClick={() => {
                      setCollectTarget(ret);
                      setCodeInput('');
                      setCodeError(null);
                    }}
                    disabled={busyId === ret.id}
                    className="min-h-11"
                  >
                    {t('returns.deliverToBuyer')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setFailTarget(ret);
                      setFailReason('nobody_home');
                      setFailNote('');
                    }}
                    disabled={busyId === ret.id}
                    className="min-h-11"
                  >
                    {t('returns.attemptFailed')}
                  </Button>
                </>
              ) : null}
              {ret.status === 'in_transit' ? (
                <Button
                  type="button"
                  onClick={() => void handleHandToSeller(ret)}
                  disabled={busyId === ret.id}
                  loading={busyId === ret.id}
                  className="min-h-11"
                >
                  {t('returns.handToSeller')}
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {collectTarget ? (
        <form
          onSubmit={(e) => void handleCollect(e)}
          className="rounded-xl border bg-card p-4 space-y-3"
        >
          <p className="font-medium text-sm">
            {collectTarget.returnNumber} —{' '}
            {deliverMode ? t('returns.buyerCodeLabel') : t('returns.codeLabel')}
          </p>
          <Input
            aria-label={deliverMode ? t('returns.buyerCodeLabel') : t('returns.codeLabel')}
            inputMode="numeric"
            maxLength={6}
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="000000"
          />
          {codeError ? (
            <p role="alert" className="text-xs text-destructive">
              {codeError}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={busyId === collectTarget.id}
              loading={busyId === collectTarget.id}
              className="min-h-11"
            >
              {deliverMode ? t('returns.submitDeliver') : t('returns.submitCollect')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setCollectTarget(null)}
              className="min-h-11"
            >
              {t('returns.cancel')}
            </Button>
          </div>
        </form>
      ) : null}

      {failTarget ? (
        <form
          onSubmit={(e) => void handleAttemptFailed(e)}
          className="rounded-xl border bg-card p-4 space-y-3"
        >
          <p className="font-medium text-sm">
            {failTarget.returnNumber} — {t('returns.reasonLabel')}
          </p>
          <select
            aria-label={t('returns.reasonLabel')}
            value={failReason}
            onChange={(e) => {
              const parsed = deliveryAttemptReasonSchema.safeParse(e.target.value);
              if (parsed.success) setFailReason(parsed.data);
            }}
            className="min-h-11 w-full rounded-md border bg-background px-3 text-sm"
          >
            {deliveryAttemptReasonSchema.options.map((r) => (
              <option key={r} value={r}>
                {t(`reasons.${r}`)}
              </option>
            ))}
          </select>
          <Input
            aria-label={t('returns.noteLabel')}
            value={failNote}
            onChange={(e) => setFailNote(e.target.value)}
            placeholder={t('returns.noteLabel')}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={busyId === failTarget.id}
              loading={busyId === failTarget.id}
              className="min-h-11"
            >
              {t('returns.saveAttempt')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setFailTarget(null)}
              className="min-h-11"
            >
              {t('returns.cancel')}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
