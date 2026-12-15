'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Search } from 'lucide-react';
import type { AdminThreadDetail, AdminThreadSummary } from '@shopnetic/contracts';
import { RESTRICTION_REASON_MAX, RESTRICTION_REASON_MIN } from '@shopnetic/contracts';
import { Button, Input, Skeleton, StatusBadge, Surface, notify } from '@shopnetic/ui';
import { LocalTime } from '@/features/deliveries/local-time';
import { messagingErrorKey, searchThreads, viewThread } from './messaging-api';
import type { MessagingErrorKey } from './messaging-api';
import { ThreadPanel } from './thread-panel';

/**
 * plan/48 MS-T20: the Messaging page. With `message:investigate` staff search any conversation and
 * give a reason before each open. Other moderators come here from a report (`?threadId=`), which
 * opens without a reason. Every open is written to the audit log by the API.
 */
export function AdminMessagingView({
  locale,
  canInvestigate,
}: {
  locale: string;
  canInvestigate: boolean;
}) {
  const t = useTranslations('adminMessaging');
  const searchParams = useSearchParams();
  const linkedThreadId = searchParams.get('threadId');

  const [q, setQ] = useState('');
  const [searched, setSearched] = useState<string | null>(null);
  const [items, setItems] = useState<AdminThreadSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchError, setSearchError] = useState<MessagingErrorKey | null>(null);
  const searchNo = useRef(0);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [askReason, setAskReason] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonShort, setReasonShort] = useState(false);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<MessagingErrorKey | null>(null);
  const [opened, setOpened] = useState<{ detail: AdminThreadDetail; reason: string | null } | null>(
    null,
  );
  const openNo = useRef(0);
  const linkedOpened = useRef<string | null>(null);

  async function runSearch(cursor?: string) {
    const needle = cursor ? (searched ?? '') : q.trim();
    if (!needle) return;
    const no = ++searchNo.current;
    if (cursor) setLoadingMore(true);
    else {
      setSearching(true);
      setSearchError(null);
      setSearched(needle);
      setItems([]);
      setNextCursor(null);
    }
    try {
      const res = await searchThreads(needle, cursor);
      if (no !== searchNo.current) return;
      setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
      setNextCursor(res.nextCursor);
    } catch (err) {
      if (no !== searchNo.current) return;
      const key = messagingErrorKey(err);
      if (cursor) notify.error(t(`errors.${key}`));
      else setSearchError(key);
    } finally {
      if (no === searchNo.current) {
        setSearching(false);
        setLoadingMore(false);
      }
    }
  }

  const open = useCallback(async (threadId: string, why: string | null) => {
    const no = ++openNo.current;
    setSelectedId(threadId);
    setOpened(null);
    setOpenError(null);
    setOpening(true);
    try {
      const detail = await viewThread(threadId, why);
      if (no !== openNo.current) return;
      setOpened({ detail, reason: why });
      setAskReason(false);
      setReason('');
    } catch (err) {
      if (no !== openNo.current) return;
      const key = messagingErrorKey(err);
      // Linked from a report that is gone by now: ask for the reason instead.
      if (key === 'validation' && why === null) setAskReason(true);
      else setOpenError(key);
    } finally {
      if (no === openNo.current) setOpening(false);
    }
  }, []);

  // A report link opens once; a second run of the effect must not write a second audit row.
  useEffect(() => {
    if (!linkedThreadId || linkedOpened.current === linkedThreadId) return;
    linkedOpened.current = linkedThreadId;
    void open(linkedThreadId, null);
  }, [linkedThreadId, open]);

  function choose(threadId: string) {
    openNo.current++;
    setSelectedId(threadId);
    setOpened(null);
    setOpening(false);
    setOpenError(null);
    setReason('');
    setReasonShort(false);
    setAskReason(true);
  }

  function submitReason(event: FormEvent) {
    event.preventDefault();
    if (!selectedId || opening) return;
    const text = reason.trim();
    if (text.length < RESTRICTION_REASON_MIN) {
      setReasonShort(true);
      return;
    }
    void open(selectedId, text);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-h1 text-foreground">{t('title')}</h1>
        <p className="text-body-sm text-muted-foreground">
          {t(canInvestigate ? 'subtitle' : 'subtitleModerator')}
        </p>
      </div>

      {canInvestigate ? (
        <Surface padding="md">
          <form
            role="search"
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (!searching) void runSearch();
            }}
          >
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchLabel')}
              maxLength={120}
              className="min-h-11 flex-1"
            />
            <Button
              type="submit"
              className="min-h-11"
              loading={searching}
              disabled={searching || !q.trim()}
            >
              <Search className="mr-1.5 size-4" aria-hidden="true" />
              {t('searchButton')}
            </Button>
          </form>
        </Surface>
      ) : null}

      <div className={canInvestigate ? 'grid gap-4 lg:grid-cols-12' : ''}>
        {canInvestigate ? (
          <Surface className="divide-y divide-border self-start p-0 lg:col-span-4">
            {searching ? (
              <div className="space-y-3 p-4" data-testid="thread-search-skeleton">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : searchError ? (
              <div className="space-y-3 p-4" role="alert">
                <p className="text-sm text-destructive">{t(`errors.${searchError}`)}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => void runSearch()}
                >
                  {t('retry')}
                </Button>
              </div>
            ) : items.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                {searched === null ? t('startSearch') : t('noResults', { q: searched })}
              </p>
            ) : (
              <>
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={selectedId === item.id}
                    onClick={() => choose(item.id)}
                    className={`flex min-h-11 w-full flex-col gap-1 px-4 py-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                      selectedId === item.id ? 'bg-muted/50' : ''
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-foreground">
                        {item.buyerName} · {item.shopName}
                      </span>
                      {item.lockedAt ? (
                        <StatusBadge tone="danger">{t('lockedBadge')}</StatusBadge>
                      ) : null}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {item.buyerEmail}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {item.orderNumber
                        ? t('orderLabel', { number: item.orderNumber })
                        : t('preSaleLabel')}
                      {item.lastMessageAt ? (
                        <>
                          {' · '}
                          <LocalTime iso={item.lastMessageAt} locale={locale} />
                        </>
                      ) : null}
                    </span>
                  </button>
                ))}
                {nextCursor ? (
                  <div className="p-3 text-center">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      loading={loadingMore}
                      disabled={loadingMore}
                      onClick={() => void runSearch(nextCursor)}
                    >
                      {t('loadMore')}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </Surface>
        ) : null}

        <div className="space-y-4 lg:col-span-8">
          {opened ? (
            <ThreadPanel
              key={opened.detail.thread.id}
              locale={locale}
              initial={opened.detail}
              reason={opened.reason}
            />
          ) : opening && !askReason ? (
            <div className="space-y-3" data-testid="thread-skeleton">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-64 w-full" />
            </div>
          ) : selectedId && askReason ? (
            <Surface padding="md" className="space-y-3">
              <h2 className="text-sm font-semibold text-foreground">{t('reasonPromptTitle')}</h2>
              <p className="text-xs text-muted-foreground">{t('reasonPromptHelp')}</p>
              <form className="flex flex-col gap-2 sm:flex-row" onSubmit={submitReason}>
                <Input
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setReasonShort(false);
                  }}
                  placeholder={t('reasonPlaceholder')}
                  aria-label={t('reasonLabel')}
                  aria-invalid={reasonShort}
                  maxLength={RESTRICTION_REASON_MAX}
                  className="min-h-11 flex-1"
                />
                <Button type="submit" className="min-h-11" loading={opening} disabled={opening}>
                  {t('openThreadButton')}
                </Button>
              </form>
              {reasonShort ? (
                <p role="alert" className="text-xs text-destructive">
                  {t('reasonTooShort', { min: RESTRICTION_REASON_MIN })}
                </p>
              ) : null}
              {openError ? (
                <p role="alert" className="text-sm text-destructive">
                  {t(`errors.${openError}`)}
                </p>
              ) : null}
            </Surface>
          ) : openError && selectedId ? (
            <Surface padding="md" className="space-y-3 text-center" role="alert">
              <p className="text-sm text-destructive">{t(`errors.${openError}`)}</p>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => void open(selectedId, null)}
              >
                {t('retry')}
              </Button>
            </Surface>
          ) : (
            <Surface padding="md">
              <p className="text-sm text-muted-foreground">
                {t(canInvestigate ? 'pickThread' : 'openFromReports')}
              </p>
            </Surface>
          )}
        </div>
      </div>
    </div>
  );
}
