'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, CheckCircle2, EyeOff, MessageSquareWarning } from 'lucide-react';
import {
  heldQaListResponseSchema,
  type HeldQaItem,
  type ModerateReviewInput,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  LoadMoreButton,
  Skeleton,
  StatusBadge,
  Surface,
  notify,
  useLoadMore,
} from '@shopnetic/ui';

async function fetchHeld(cursor?: string) {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const res = await fetch(`/api/admin/reviews/held-qa${query}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`held questions ${res.status}`);
  const page = heldQaListResponseSchema.parse(await res.json());
  return { rows: page.data, nextCursor: page.meta.nextCursor };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatRefLabel(
  value: string,
  deleted: boolean | undefined,
  fallback: string,
  formatDeleted: (name: string) => string,
): string {
  const trimmed = value.trim();
  if (!trimmed || UUID_RE.test(trimmed)) return fallback;
  return deleted ? formatDeleted(value) : value;
}

/** Questions and answers the text check held back: staff publish or hide each one (RV-26). */
export function HeldQaPanel({ locale }: { locale: string }) {
  const t = useTranslations('adminHeldQa');
  const tFlags = useTranslations('adminReviews.flagReasons');
  const noteId = useId();
  const [items, setItems] = useState<HeldQaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'offline' | 'loadFailed' | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<{ id: string; action: ModerateReviewInput['action'] } | null>(
    null,
  );
  const running = useRef(false);

  const pages = useLoadMore(
    async (cursor) => {
      const { rows, nextCursor } = await fetchHeld(cursor);
      return { nextCursor, append: () => setItems((prev) => [...prev, ...rows]) };
    },
    () => notify.error(t(navigator.onLine ? 'errors.loadFailed' : 'errors.offline'), 5000),
  );
  const { begin, setCursor } = pages;

  const load = useCallback(async () => {
    const isCurrent = begin();
    setLoading(true);
    setError(null);
    try {
      const page = await fetchHeld();
      if (!isCurrent()) return;
      setItems(page.rows);
      setCursor(page.nextCursor);
    } catch {
      if (isCurrent()) setError(navigator.onLine ? 'loadFailed' : 'offline');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [begin, setCursor]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(item: HeldQaItem, action: ModerateReviewInput['action']): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusy({ id: item.id, action });
    try {
      const note = notes[item.id]?.trim();
      const res = await fetch(`/api/admin/reviews/held-qa/${item.kind}s/${item.id}/moderate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...(note ? { note } : {}) }),
      });
      if (!res.ok && res.status !== 409 && res.status !== 404) {
        notify.error(t('errors.saveFailed'), 5000);
        return;
      }
      const left = items.filter((i) => i.id !== item.id);
      setItems(left);
      if (res.ok) notify.saved(t(action === 'publish' ? 'toast.published' : 'toast.hidden'));
      else notify.error(t('errors.decided'), 5000);
      // The page shown is done, but others may still wait behind it.
      if (left.length === 0 && pages.hasMore) void load();
    } catch {
      notify.error(t(navigator.onLine ? 'errors.saveFailed' : 'errors.offline'), 5000);
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4" data-testid="held-qa-loading">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (error) {
    return (
      <Surface
        padding="md"
        role="alert"
        className="flex flex-col items-center gap-3 py-8 text-center"
      >
        <AlertCircle className="size-8 text-destructive" aria-hidden="true" />
        <p className="text-body-sm text-muted-foreground">{t(`errors.${error}`)}</p>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </Surface>
    );
  }
  if (items.length === 0) {
    return (
      <Surface padding="md" className="flex flex-col items-center gap-2 py-10 text-center">
        <MessageSquareWarning className="size-8 text-muted-foreground" aria-hidden="true" />
        <p className="font-semibold text-foreground">{t('emptyTitle')}</p>
        <p className="text-body-sm text-muted-foreground">{t('emptyBody')}</p>
      </Surface>
    );
  }

  const formatDate = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );

  return (
    <div className="space-y-4">
      <p className="text-body-sm text-muted-foreground">{t('intro')}</p>
      {items.map((item) => (
        <Surface key={item.id} padding="md" className="space-y-3" data-testid={`held-${item.id}`}>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="neutral">{t(`kinds.${item.kind}`)}</StatusBadge>
            {item.flagReason ? (
              <StatusBadge tone="danger">{tFlags(item.flagReason)}</StatusBadge>
            ) : null}
            <span className="text-caption text-muted-foreground">
              {formatRefLabel(item.productTitle, item.productDeleted, t('unknownProduct'), (name) =>
                t('deletedValue', { name }),
              )}{' '}
              · {t(`authors.${item.authorType}`)}{' '}
              {formatRefLabel(item.authorLabel, item.authorDeleted, t('unknownBuyer'), (name) =>
                t('deletedValue', { name }),
              )}{' '}
              · {formatDate(item.createdAt)}
            </span>
          </div>
          {item.questionText ? (
            <p className="break-words text-body-sm text-muted-foreground">
              {t('answerTo', { question: item.questionText })}
            </p>
          ) : null}
          <p className="whitespace-pre-line break-words text-body-sm text-foreground">
            {item.text}
          </p>
          <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1">
              <label htmlFor={`${noteId}-${item.id}`} className="text-caption font-medium">
                {t('noteLabel')}
              </label>
              <Input
                id={`${noteId}-${item.id}`}
                value={notes[item.id] ?? ''}
                maxLength={500}
                onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                className="min-h-11"
              />
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                className="min-h-11 gap-1.5"
                loading={busy?.id === item.id && busy.action === 'publish'}
                disabled={busy !== null}
                onClick={() => void decide(item, 'publish')}
              >
                <CheckCircle2 className="size-4" aria-hidden="true" />
                {t('publish')}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 gap-1.5"
                loading={busy?.id === item.id && busy.action === 'hide'}
                disabled={busy !== null}
                onClick={() => void decide(item, 'hide')}
              >
                <EyeOff className="size-4" aria-hidden="true" />
                {t('hide')}
              </Button>
            </div>
          </div>
        </Surface>
      ))}
      <LoadMoreButton pages={pages} label={t('loadMore')} />
    </div>
  );
}
