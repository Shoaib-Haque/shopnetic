'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, CheckCircle2, EyeOff, MessageSquareWarning, Star } from 'lucide-react';
import type { ReviewMediaDto, ReviewStatus } from '@shopnetic/contracts';
import { Button, Input, Skeleton, StatusBadge, Surface, notify } from '@shopnetic/ui';

import { HeldQaPanel } from './held-qa-panel';

interface AdminReviewRow {
  id: string;
  productId: string;
  productTitle: string;
  productDeleted?: boolean;
  productSlug: string;
  accountId: string;
  authorLabel: string;
  authorDeleted?: boolean;
  rating: number;
  title: string;
  body: string;
  status: ReviewStatus;
  flagReason: string | null;
  moderationNote: string | null;
  media: ReviewMediaDto[];
  createdAt: string;
}

const TABS = ['under_review', 'published', 'hidden', 'held_qa'] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeLabel(value: string, fallback: string): string {
  return !value.trim() || UUID_RE.test(value.trim()) ? fallback : value;
}

export function ReviewsModerationView({ locale }: { locale: string }) {
  const t = useTranslations('adminReviews');
  const [status, setStatus] = useState<(typeof TABS)[number]>('under_review');
  const [items, setItems] = useState<AdminReviewRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    async (cursor?: string) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setError('offline');
        setLoading(false);
        return;
      }
      if (cursor) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams({ status });
        if (cursor) params.set('cursor', cursor);
        const res = await fetch(`/api/admin/reviews?${params.toString()}`, { cache: 'no-store' });
        if (!res.ok) {
          setError('failed');
          return;
        }
        const json = (await res.json()) as {
          data?: AdminReviewRow[];
          meta?: { nextCursor?: string | null };
        };
        const rows = Array.isArray(json.data) ? json.data : [];
        if (cursor) {
          setItems((prev) => [...prev, ...rows]);
        } else {
          setItems(rows);
        }
        setNextCursor(json.meta?.nextCursor ?? null);
      } catch {
        setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [status],
  );

  useEffect(() => {
    if (status !== 'held_qa') void load();
  }, [load, status]);

  async function moderate(id: string, action: 'publish' | 'hide') {
    if (busyId === id) return;
    if (!navigator.onLine) {
      notify.error(t('errors.offline'));
      return;
    }
    setBusyId(id);
    try {
      const note = notes[id]?.trim();
      const res = await fetch(`/api/admin/reviews/${encodeURIComponent(id)}/moderate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...(note ? { note } : {}) }),
      });
      if (!res.ok) {
        notify.error(t('errors.moderateFailed'));
        return;
      }
      setItems((prev) => prev.filter((r) => r.id !== id));
      notify.saved(action === 'publish' ? t('toast.published') : t('toast.hidden'));
    } catch {
      notify.error(navigator.onLine ? t('errors.moderateFailed') : t('errors.offline'));
    } finally {
      setBusyId(null);
    }
  }

  const formatDate = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-h1 text-foreground">{t('title')}</h1>
        <p className="text-body-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
        {TABS.map((tab) => (
          <Button
            key={tab}
            type="button"
            variant={status === tab ? 'primary' : 'outline'}
            className="min-h-11"
            onClick={() => setStatus(tab)}
          >
            {t(`tabs.${tab}`)}
          </Button>
        ))}
      </nav>

      {status === 'held_qa' ? (
        <HeldQaPanel locale={locale} />
      ) : loading ? (
        <div className="space-y-4">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : error ? (
        <Surface padding="md" className="flex flex-col items-center gap-3 py-8 text-center">
          <AlertCircle className="size-8 text-destructive" aria-hidden="true" />
          <p className="text-body-sm text-muted-foreground">
            {error === 'offline' ? t('errors.offline') : t('errors.loadFailed')}
          </p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
            {t('errors.retry')}
          </Button>
        </Surface>
      ) : items.length === 0 ? (
        <Surface padding="md" className="flex flex-col items-center gap-2 py-10 text-center">
          <MessageSquareWarning className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="font-semibold text-foreground">{t('empty.title')}</p>
          <p className="text-body-sm text-muted-foreground">{t('empty.body')}</p>
        </Surface>
      ) : (
        <div className="space-y-4">
          {items.map((review) => (
            <Surface key={review.id} padding="md" className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 font-semibold text-warning">
                      <Star className="size-4 fill-current" aria-hidden="true" />
                      {review.rating}/5
                    </span>
                    <h2 className="font-semibold text-foreground">{review.title}</h2>
                    {review.flagReason ? (
                      <StatusBadge tone="danger">
                        {t(`flagReasons.${review.flagReason}`)}
                      </StatusBadge>
                    ) : null}
                  </div>
                  <p className="text-caption text-muted-foreground">
                    {(() => {
                      const productText = safeLabel(review.productTitle, t('unknownProduct'));
                      const authorText = safeLabel(review.authorLabel, t('unknownBuyer'));
                      const productDisplay =
                        review.productDeleted && productText !== t('unknownProduct')
                          ? t('deletedValue', { name: productText })
                          : productText;
                      const authorDisplay =
                        review.authorDeleted && authorText !== t('unknownBuyer')
                          ? t('deletedValue', { name: authorText })
                          : authorText;
                      return (
                        <>
                          {productDisplay} · {authorDisplay} · {formatDate(review.createdAt)}
                        </>
                      );
                    })()}
                  </p>
                </div>
              </div>

              <p className="whitespace-pre-line text-body-sm text-foreground">{review.body}</p>

              {review.media.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {review.media.map((m) => (
                    <img
                      key={m.id}
                      src={m.url}
                      alt=""
                      className="h-16 w-16 rounded-control border border-border object-cover"
                    />
                  ))}
                </div>
              ) : null}

              <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-center">
                <Input
                  value={notes[review.id] ?? ''}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [review.id]: e.target.value }))}
                  placeholder={t('notePlaceholder')}
                  className="min-h-11 flex-1"
                />
                <div className="flex items-center gap-2">
                  {review.status !== 'published' ? (
                    <Button
                      type="button"
                      className="min-h-11 gap-1.5"
                      loading={busyId === review.id}
                      disabled={busyId === review.id}
                      onClick={() => void moderate(review.id, 'publish')}
                    >
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                      {t('actions.publish')}
                    </Button>
                  ) : null}
                  {review.status !== 'hidden' ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 gap-1.5"
                      loading={busyId === review.id}
                      disabled={busyId === review.id}
                      onClick={() => void moderate(review.id, 'hide')}
                    >
                      <EyeOff className="size-4" aria-hidden="true" />
                      {t('actions.hide')}
                    </Button>
                  ) : null}
                </div>
              </div>
            </Surface>
          ))}

          {nextCursor ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 w-full"
              loading={loadingMore}
              disabled={loadingMore}
              onClick={() => void load(nextCursor)}
            >
              {t('actions.loadMore')}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
