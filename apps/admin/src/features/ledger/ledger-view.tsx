'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  LEDGER_JOURNAL_TYPES,
  adminLedgerResponseSchema,
  formatLedgerSigned,
  formatMoney,
  type AdminLedgerAccountSummary,
  type AdminLedgerJournal,
  type LedgerJournalTypeDto,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
} from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { useOnline } from '@/hooks/use-online';

export function LedgerView({
  locale,
  initialAccount = '',
}: {
  locale: string;
  initialAccount?: string;
}) {
  const t = useTranslations('ledger');
  const online = useOnline();
  const [typeFilter, setTypeFilter] = useState<'all' | LedgerJournalTypeDto>('all');
  const [accountCode, setAccountCode] = useState(initialAccount);
  const [accounts, setAccounts] = useState<AdminLedgerAccountSummary[]>([]);
  const [journals, setJournals] = useState<AdminLedgerJournal[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<'offline' | 'failed' | null>(null);
  const requestNo = useRef(0);

  const load = useCallback(
    async (
      nextType: 'all' | LedgerJournalTypeDto,
      nextAccount: string,
      cursor?: string,
    ): Promise<void> => {
      const isMore = cursor !== undefined;
      if (!online) {
        if (isMore) {
          setLoadMoreError('offline');
        } else {
          setError('offline');
          setLoading(false);
        }
        return;
      }
      const no = ++requestNo.current;
      if (isMore) {
        setLoadingMore(true);
        setLoadMoreError(null);
      } else {
        setLoading(true);
        setError(null);
        setLoadMoreError(null);
      }

      try {
        const qs = new URLSearchParams();
        if (nextType !== 'all') qs.set('type', nextType);
        if (nextAccount.trim()) qs.set('accountCode', nextAccount.trim());
        if (cursor) qs.set('cursor', cursor);

        const res = await fetch(`/api/admin/ledger?${qs.toString()}`, { cache: 'no-store' });
        if (no !== requestNo.current) return;
        if (!res.ok) {
          if (isMore) setLoadMoreError('failed');
          else setError('failed');
          return;
        }
        const parsed = adminLedgerResponseSchema.safeParse(await res.json());
        if (!parsed.success) {
          if (isMore) setLoadMoreError('failed');
          else setError('failed');
          return;
        }
        setAccounts(parsed.data.data.accounts);
        setNextCursor(parsed.data.meta.nextCursor);
        setJournals((prev) =>
          isMore ? [...prev, ...parsed.data.data.journals] : parsed.data.data.journals,
        );
      } catch {
        if (no !== requestNo.current) return;
        const kind = online ? 'failed' : 'offline';
        if (isMore) setLoadMoreError(kind);
        else setError(kind);
      } finally {
        if (no === requestNo.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [online],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(typeFilter, accountCode);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [accountCode, load, typeFilter]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={t('title')} description={t('intro')} />

      {accounts.length > 0 ? (
        <section aria-labelledby="ledger-accounts-heading" className="space-y-3">
          <h2 id="ledger-accounts-heading" className="text-sm font-semibold">
            {t('accountsTitle')}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {accounts.map((a) => (
              <div key={a.id} className="rounded-lg border bg-card p-3 text-sm">
                <p className="truncate text-xs font-medium text-muted-foreground">{a.label}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {formatLedgerSigned(a.balanceMinor, 'USD', locale)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                  {t('debit')}: {formatMoney(a.debitMinor, 'USD', locale)} · {t('credit')}:{' '}
                  {formatMoney(a.creditMinor, 'USD', locale)}
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="ledger-journals-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="ledger-journals-heading" className="text-sm font-semibold">
            {t('journalsTitle')}
          </h2>
          <div className="flex flex-wrap gap-2">
            <Select
              value={typeFilter}
              onValueChange={(v) => setTypeFilter(v as 'all' | LedgerJournalTypeDto)}
            >
              <SelectTrigger aria-label={t('typeLabel')} className="min-h-11 w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('allTypes')}</SelectItem>
                {LEDGER_JOURNAL_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {t(`types.${type}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label={t('accountLabel')}
              placeholder={t('accountPlaceholder')}
              value={accountCode}
              onChange={(e) => setAccountCode(e.target.value)}
              className="min-h-11 w-56"
            />
          </div>
        </div>

        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : error ? (
          <div className="space-y-3 rounded-lg border p-6 text-center text-sm text-muted-foreground">
            <p>{t(error === 'offline' ? 'offline' : 'loadError')}</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => void load(typeFilter, accountCode)}
            >
              {t('retry')}
            </Button>
          </div>
        ) : journals.length === 0 ? (
          <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
            {t('empty')}
          </p>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-3">
              {journals.map((j) => (
                <li key={j.id} className="rounded-lg border bg-card p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone="neutral">{t(`types.${j.type}`)}</StatusBadge>
                      <span className="text-xs font-medium text-muted-foreground">
                        {j.refLabel}
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {new Date(j.createdAt).toLocaleString(locale)}
                    </span>
                  </div>
                  <div className="mt-3 space-y-1 border-t pt-2 text-xs">
                    {j.entries.map((e) => (
                      <div key={e.id} className="flex items-center justify-between gap-2">
                        <span className="truncate">{e.accountLabel}</span>
                        <span className="tabular-nums">
                          {e.debitMinor > 0
                            ? `${t('debit')} ${formatMoney(e.debitMinor, j.currency, locale)}`
                            : `${t('credit')} ${formatMoney(e.creditMinor, j.currency, locale)}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            {nextCursor ? (
              <div className="space-y-2 text-center">
                {loadMoreError ? (
                  <p className="text-xs text-destructive">
                    {t(loadMoreError === 'offline' ? 'offline' : 'loadError')}
                  </p>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  loading={loadingMore}
                  disabled={loadingMore}
                  onClick={() => void load(typeFilter, accountCode, nextCursor)}
                >
                  {loadMoreError ? t('retry') : t('loadMore')}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}
