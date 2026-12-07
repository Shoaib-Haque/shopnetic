'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  payoutMethodSchema,
  sellerPayoutStatusSchema,
  type SellerPayoutView,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Surface,
  notify,
} from '@shopnetic/ui';
import { ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { listSellerPayouts, payoutErrorKind } from './api';
import { PayoutRow } from './payout-row';

type LoadError = 'offline' | 'forbidden' | 'failed';

export function PayoutListTab({
  locale,
  sellerId,
  onClearSeller,
}: {
  locale: string;
  /** From `?seller=` (the seller window's "All payouts of this seller"). */
  sellerId: string | null;
  onClearSeller: () => void;
}) {
  const t = useTranslations('payouts');
  const [status, setStatus] = useState('all');
  const [method, setMethod] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [items, setItems] = useState<SellerPayoutView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<LoadError | null>(null);
  const requestNo = useRef(0);

  const load = useCallback(
    async (cursor?: string) => {
      const no = ++requestNo.current;
      if (cursor) setLoadingMore(true);
      else {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await listSellerPayouts(
          {
            sellerId: sellerId ?? undefined,
            status: status === 'all' ? undefined : status,
            method: method === 'all' ? undefined : method,
            from: from || undefined,
            to: to || undefined,
          },
          cursor,
        );
        if (no !== requestNo.current) return;
        setItems((prev) => (cursor ? [...prev, ...res.data] : res.data));
        setNextCursor(res.meta.nextCursor);
      } catch (err: unknown) {
        if (no !== requestNo.current) return;
        const kind = payoutErrorKind(err);
        const e: LoadError = kind === 'offline' || kind === 'forbidden' ? kind : 'failed';
        if (cursor) notify.error(t(`errors.${e === 'failed' ? 'loadFailed' : e}`));
        else setError(e);
      } finally {
        if (no === requestNo.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [from, method, sellerId, status, t, to],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const filtered =
    sellerId !== null || status !== 'all' || method !== 'all' || from !== '' || to !== '';
  const sellerName = sellerId ? items[0]?.sellerName : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-44">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t('list.statusLabel')}
          </label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger aria-label={t('list.statusLabel')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('list.allStatuses')}</SelectItem>
              {sellerPayoutStatusSchema.options.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`status.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="w-44">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t('list.methodLabel')}
          </label>
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger aria-label={t('list.methodLabel')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('list.allMethods')}</SelectItem>
              {payoutMethodSchema.options.map((m) => (
                <SelectItem key={m} value={m}>
                  {t(`method.${m}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <label
            htmlFor="payouts-from"
            className="mb-1 block text-xs font-medium text-muted-foreground"
          >
            {t('list.fromLabel')}
          </label>
          <Input
            id="payouts-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="w-40"
          />
        </div>
        <div>
          <label
            htmlFor="payouts-to"
            className="mb-1 block text-xs font-medium text-muted-foreground"
          >
            {t('list.toLabel')}
          </label>
          <Input
            id="payouts-to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="w-40"
          />
        </div>
        {from || to ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setFrom('');
              setTo('');
            }}
          >
            {t('list.clearDates')}
          </Button>
        ) : null}
      </div>

      {sellerId ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full bg-muted px-3 py-1">
            {t('list.sellerFilter', { name: sellerName ?? sellerId })}
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={onClearSeller}>
            {t('list.clearSeller')}
          </Button>
        </div>
      ) : null}

      {loading ? (
        <ScrollLoadSkeleton />
      ) : error ? (
        <Surface className="space-y-3 p-6 text-center text-sm text-muted-foreground">
          <p>{t(`errors.${error === 'failed' ? 'loadFailed' : error}`)}</p>
          {error !== 'forbidden' ? (
            <Button type="button" variant="outline" onClick={() => void load()}>
              {t('errors.retry')}
            </Button>
          ) : null}
        </Surface>
      ) : items.length === 0 ? (
        <Surface className="p-8 text-center text-sm text-muted-foreground">
          {filtered ? t('list.empty') : t('list.emptyAll')}
        </Surface>
      ) : (
        <div className="space-y-2">
          {items.map((p) => (
            <PayoutRow key={p.id} payout={p} locale={locale} />
          ))}
          {nextCursor ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="outline"
                loading={loadingMore}
                disabled={loadingMore}
                onClick={() => void load(nextCursor)}
              >
                {t('errors.loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
