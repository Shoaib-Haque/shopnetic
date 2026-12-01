'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  BUYER_SEARCH_MAX,
  buyerStatusSchema,
  type AdminBuyerPage,
  type BuyerStatus,
} from '@shopnetic/contracts';
import {
  Button,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
  notify,
} from '@shopnetic/ui';
import { RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/crud/page-header';
import { LocalTime } from '@/features/deliveries/local-time';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useOnline } from '@/hooks/use-online';
import { fetchBuyers } from './api';
import { buyerErrorKey, type BuyerErrorKey } from './error-copy';

const ALL = 'all';

export function buyerTone(status: BuyerStatus): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'active') return 'success';
  if (status === 'suspended' || status === 'deletion_scheduled') return 'warning';
  if (status === 'banned') return 'danger';
  return 'neutral';
}

/** Every buyer, newest first; search by email, address name or order number (plan/43 BM2). */
export function BuyersView({
  locale,
  buyersPath,
  initialQ,
  initialStatus,
}: {
  locale: string;
  buyersPath: string;
  initialQ: string;
  initialStatus: BuyerStatus | null;
}) {
  const t = useTranslations('buyers');
  const id = useId();
  const online = useOnline();
  const [q, setQ] = useState(initialQ);
  const [status, setStatus] = useState<BuyerStatus | null>(initialStatus);
  const search = useDebouncedSearch(q, 300);
  const [page, setPage] = useState<AdminBuyerPage | null>(null);
  const [loadError, setLoadError] = useState<BuyerErrorKey | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest request may write; older answers are dropped.
  const requestNo = useRef(0);

  const load = useCallback(async (filter: { q: string; status: BuyerStatus | null }) => {
    const no = ++requestNo.current;
    setLoadError(null);
    setLoadingMore(false);
    setPage(null);
    try {
      const result = await fetchBuyers(filter);
      if (no === requestNo.current) setPage(result);
    } catch (err: unknown) {
      if (no === requestNo.current) setLoadError(buyerErrorKey(err));
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (search) params.set('q', search);
    if (status) params.set('status', status);
    const query = params.toString();
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
    void load({ q: search, status });
  }, [search, status, load]);

  async function loadMore(cursor: string): Promise<void> {
    if (loadingMore) return;
    const no = requestNo.current;
    setLoadingMore(true);
    try {
      const more = await fetchBuyers({ q: search, status, cursor });
      if (no !== requestNo.current) return;
      setPage((p) => {
        if (!p) return p;
        const known = new Set(p.data.map((b) => b.id));
        return {
          data: [...p.data, ...more.data.filter((b) => !known.has(b.id))],
          nextCursor: more.nextCursor,
        };
      });
    } catch (err: unknown) {
      if (no === requestNo.current) notify.error(t(`errors.${buyerErrorKey(err)}`), 5000);
    } finally {
      if (no === requestNo.current) setLoadingMore(false);
    }
  }

  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          <Button
            variant="outline"
            onClick={() => void load({ q: search, status })}
            disabled={(!page && !loadError) || !online}
            aria-label={t('refresh')}
            title={t('refresh')}
            className="min-h-11 min-w-11 px-3"
          >
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        }
      />
      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_14rem]">
        <SearchInput
          value={q}
          onValueChange={setQ}
          onClear={() => setQ('')}
          clearLabel={t('clearSearch')}
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchLabel')}
          maxLength={BUYER_SEARCH_MAX}
          inputClassName="min-h-11"
        />
        <Select
          value={status ?? ALL}
          onValueChange={(v) => setStatus(v === ALL ? null : buyerStatusSchema.parse(v))}
        >
          <SelectTrigger id={`${id}-status`} aria-label={t('statusLabel')} className="min-h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('allStatuses')}</SelectItem>
            {buyerStatusSchema.options.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`status.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {!online ? (
        <p role="status" className="mb-4 rounded-lg border bg-muted/50 p-3 text-sm">
          {t('errors.offline')}
        </p>
      ) : null}

      {loadError ? (
        <div
          role="alert"
          className="space-y-4 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
        >
          <p className="text-sm text-destructive">{t(`errors.${loadError}`)}</p>
          <Button
            variant="outline"
            onClick={() => void load({ q: search, status })}
            className="min-h-11"
          >
            {t('retry')}
          </Button>
        </div>
      ) : !page ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : page.data.length === 0 ? (
        <p className="rounded-xl border border-dashed py-16 text-center font-medium">
          {search || status ? t('emptyFiltered') : t('empty')}
        </p>
      ) : (
        <ul className="space-y-3">
          {page.data.map((b) => (
            <li key={b.id}>
              <Link
                href={`${buyersPath}/${b.id}`}
                className="block space-y-1 rounded-xl border bg-card p-4 text-sm shadow-sm transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="break-all font-semibold">{b.email}</span>
                  <StatusBadge tone={buyerTone(b.status)}>{t(`status.${b.status}`)}</StatusBadge>
                  {b.sellerName ? (
                    <StatusBadge tone="neutral">{t('seller', { shop: b.sellerName })}</StatusBadge>
                  ) : null}
                </div>
                <p className="break-words">{b.name ?? t('noName')}</p>
                <p className="break-words text-muted-foreground">
                  {t('row', { orders: b.orderCount, points: b.points })}
                  {' · '}
                  {t('joined')} <LocalTime iso={b.joinedAt} locale={locale} />
                  {b.lastOrderAt ? (
                    <>
                      {' · '}
                      {t('lastOrder')} <LocalTime iso={b.lastOrderAt} locale={locale} />
                    </>
                  ) : null}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {page?.nextCursor ? (
        <div className="mt-4 text-center">
          <Button
            variant="outline"
            onClick={() => page.nextCursor && void loadMore(page.nextCursor)}
            loading={loadingMore}
            disabled={loadingMore || !online}
            className="min-h-11"
          >
            {t('loadMore')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
