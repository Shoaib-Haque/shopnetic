'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  POINTS_ADJUST_MAX,
  POINTS_REASON_MAX,
  formatMoney,
  type AdminPointsBuyerView,
  type PointsEntryView,
  type PointsLiabilityView,
} from '@shopnetic/contracts';
import { Button, Input, Skeleton, notify } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { AdminApiError } from '@/features/admin-api/client';
import { adjustBuyerPoints, findPointsBuyer, getPointsLiability, listPointsEntries } from './api';

type LoadError = 'offline' | 'failed' | 'notFound' | 'forbidden';
type FieldErrors = { points?: string | undefined; reason?: string | undefined };

function errorKind(err: unknown): LoadError {
  if (err instanceof AdminApiError) {
    if (err.code === 'OFFLINE') return 'offline';
    if (err.status === 404) return 'notFound';
    if (err.status === 403) return 'forbidden';
  }
  return 'failed';
}

/**
 * C6a admin "Buyer points" (plan/34 LP8, CP-D50): find a buyer by email, see balance and history,
 * add or remove points with a reason (audited, `points:adjust`). Shows the points owed in total.
 */
export function BuyerPointsView({ locale }: { locale: string }) {
  const t = useTranslations('admin.points');
  const [email, setEmail] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<LoadError | null>(null);
  const [buyer, setBuyer] = useState<AdminPointsBuyerView | null>(null);
  const [entries, setEntries] = useState<PointsEntryView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [entriesError, setEntriesError] = useState<LoadError | null>(null);
  const [liability, setLiability] = useState<PointsLiabilityView | null>(null);

  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const reqNo = useRef(0);

  useEffect(() => {
    getPointsLiability()
      .then(setLiability)
      .catch(() => setLiability(null));
  }, []);

  const loadEntries = useCallback(async (accountId: string, cursor?: string) => {
    const no = ++reqNo.current;
    setEntriesLoading(true);
    setEntriesError(null);
    try {
      const res = await listPointsEntries(accountId, cursor);
      if (no !== reqNo.current) return;
      setEntries((cur) => (cursor ? [...cur, ...res.data] : res.data));
      setNextCursor(res.meta.nextCursor);
    } catch (err) {
      if (no === reqNo.current) setEntriesError(errorKind(err));
    } finally {
      if (no === reqNo.current) setEntriesLoading(false);
    }
  }, []);

  const search = async (e: FormEvent) => {
    e.preventDefault();
    if (searching || !email.trim()) return;
    setSearching(true);
    setSearchError(null);
    setBuyer(null);
    setEntries([]);
    try {
      const found = await findPointsBuyer(email);
      setBuyer(found);
      setPoints('');
      setReason('');
      setFieldErrors({});
      setAdjustError(null);
      void loadEntries(found.accountId);
    } catch (err) {
      setSearchError(errorKind(err));
    } finally {
      setSearching(false);
    }
  };

  const adjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!buyer || saving) return;
    const n = Number(points.trim());
    const errs: FieldErrors = {};
    if (!Number.isInteger(n) || n === 0 || Math.abs(n) > POINTS_ADJUST_MAX) {
      errs.points = t('errors.points', { max: POINTS_ADJUST_MAX });
    } else if (n < 0 && -n > buyer.balance) {
      errs.points = t('errors.tooMany', { balance: buyer.balance });
    }
    if (reason.trim().length < 3) errs.reason = t('errors.reason');
    setFieldErrors(errs);
    setAdjustError(null);
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    try {
      const updated = await adjustBuyerPoints(buyer.accountId, {
        points: n,
        reason: reason.trim(),
      });
      setBuyer(updated);
      setPoints('');
      setReason('');
      notify.saved(t('saved', { points: n, balance: updated.balance }));
      void loadEntries(updated.accountId);
      getPointsLiability()
        .then(setLiability)
        .catch(() => undefined);
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'POINTS_INSUFFICIENT') {
        setFieldErrors({ points: t('errors.tooMany', { balance: buyer.balance }) });
      } else {
        const kind = errorKind(err);
        setAdjustError(
          kind === 'offline'
            ? t('errors.offline')
            : kind === 'forbidden'
              ? t('errors.forbidden')
              : t('errors.save'),
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const money = (minor: number) => formatMoney(minor, 'USD', locale);
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title={t('title')} description={t('intro')} />

      {liability ? (
        <p className="rounded-lg border bg-card p-3 text-sm" data-testid="points-owed">
          {t('owed', { points: liability.owedPoints, value: money(liability.owedPoints) })}
        </p>
      ) : null}

      <form onSubmit={(e) => void search(e)} className="flex flex-wrap gap-2">
        <label htmlFor="points-buyer-email" className="sr-only">
          {t('emailLabel')}
        </label>
        <Input
          id="points-buyer-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t('emailPlaceholder')}
          className="h-11 flex-1 sm:max-w-sm"
        />
        <Button
          type="submit"
          className="min-h-11"
          loading={searching}
          disabled={searching || !email.trim()}
        >
          {t('find')}
        </Button>
      </form>

      {searchError ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${searchError === 'notFound' ? 'notFound' : searchError}`)}
        </p>
      ) : null}

      {buyer ? (
        <>
          <section className="rounded-lg border bg-card p-4">
            <p className="text-sm text-muted-foreground">{buyer.email}</p>
            <p className="text-2xl font-semibold tabular-nums" data-testid="buyer-points-balance">
              {t('balance', { points: buyer.balance, value: money(buyer.balance) })}
            </p>
          </section>

          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="text-sm font-semibold">{t('adjustTitle')}</h2>
            <p className="text-xs text-muted-foreground">{t('adjustHint')}</p>
            {adjustError ? (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {adjustError}
              </div>
            ) : null}
            <form onSubmit={(e) => void adjust(e)} className="grid gap-3 sm:grid-cols-3" noValidate>
              <div className="space-y-1">
                <label className="text-xs text-muted-foreground" htmlFor="points-adjust">
                  {t('pointsLabel')}
                </label>
                <Input
                  id="points-adjust"
                  inputMode="numeric"
                  value={points}
                  onChange={(e) => {
                    setPoints(e.target.value);
                    setFieldErrors((cur) => ({ ...cur, points: undefined }));
                  }}
                  placeholder="+500 / -200"
                  aria-invalid={Boolean(fieldErrors.points)}
                  className="h-11"
                />
                {fieldErrors.points ? (
                  <p className="text-xs text-destructive" role="alert">
                    {fieldErrors.points}
                  </p>
                ) : null}
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-xs text-muted-foreground" htmlFor="points-reason">
                  {t('reasonLabel')}
                </label>
                <Input
                  id="points-reason"
                  value={reason}
                  maxLength={POINTS_REASON_MAX}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setFieldErrors((cur) => ({ ...cur, reason: undefined }));
                  }}
                  aria-invalid={Boolean(fieldErrors.reason)}
                  className="h-11"
                />
                {fieldErrors.reason ? (
                  <p className="text-xs text-destructive" role="alert">
                    {fieldErrors.reason}
                  </p>
                ) : null}
              </div>
              <div className="sm:col-span-3 flex justify-end">
                <Button type="submit" className="min-h-11" loading={saving} disabled={saving}>
                  {t('save')}
                </Button>
              </div>
            </form>
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-semibold">{t('historyTitle')}</h2>
            {entriesLoading && entries.length === 0 ? (
              <div className="space-y-2" role="status" aria-label={t('loading')}>
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : entriesError && entries.length === 0 ? (
              <div role="alert" className="space-y-2 rounded-lg border p-4 text-center">
                <p className="text-sm text-destructive">
                  {t(entriesError === 'offline' ? 'errors.offline' : 'errors.load')}
                </p>
                <Button
                  variant="outline"
                  className="min-h-11"
                  onClick={() => void loadEntries(buyer.accountId)}
                >
                  {t('retry')}
                </Button>
              </div>
            ) : entries.length === 0 ? (
              <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
                {t('empty')}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {entries.map((e) => (
                  <li key={e.id} className="flex items-start justify-between gap-4 p-3 text-sm">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium">{t(`kind.${e.kind}`)}</p>
                      <p className="text-xs text-muted-foreground">
                        {date(e.createdAt)}
                        {e.orderNumber ? ` · ${t('order', { number: e.orderNumber })}` : ''}
                      </p>
                      {e.reason ? (
                        <p className="text-xs text-muted-foreground">{e.reason}</p>
                      ) : null}
                      {e.expiresAt && e.remaining ? (
                        <p className="text-xs text-muted-foreground">
                          {t('expires', { points: e.remaining, date: date(e.expiresAt) })}
                        </p>
                      ) : null}
                    </div>
                    <span
                      className={`shrink-0 font-semibold tabular-nums ${
                        e.points > 0 ? 'text-success' : ''
                      }`}
                    >
                      {e.points > 0 ? `+${e.points}` : e.points}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {entriesError && entries.length > 0 ? (
              <p role="alert" className="text-center text-sm text-destructive">
                {t(entriesError === 'offline' ? 'errors.offline' : 'errors.load')}
              </p>
            ) : null}
            {nextCursor ? (
              <div className="flex justify-center">
                <Button
                  variant="outline"
                  className="min-h-11"
                  loading={entriesLoading}
                  disabled={entriesLoading}
                  onClick={() => void loadEntries(buyer.accountId, nextCursor)}
                >
                  {t('loadMore')}
                </Button>
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
