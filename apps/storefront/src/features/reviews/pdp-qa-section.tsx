'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, HelpCircle, MessageCircle } from 'lucide-react';
import type { ProductAnswerDto, ProductQuestionDto } from '@shopnetic/contracts';
import {
  Button,
  Input,
  SectionHeader,
  Skeleton,
  StatusBadge,
  Surface,
  notify,
} from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';

export function PdpQaSection({ productId, locale }: { productId: string; locale: string }) {
  const t = useTranslations('reviews.qa');
  const tErr = useTranslations('reviews.errors');
  const session = useSession();

  const [items, setItems] = useState<ProductQuestionDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [questionText, setQuestionText] = useState('');
  const [asking, setAsking] = useState(false);
  const [replyOpenId, setReplyOpenId] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState('');
  const [answering, setAnswering] = useState(false);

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
        const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
        const res = await fetch(
          `/api/reviews/products/${encodeURIComponent(productId)}/questions${qs}`,
          { cache: 'no-store' },
        );
        if (!res.ok) {
          setError('failed');
          return;
        }
        const json = (await res.json()) as {
          data?: { items?: ProductQuestionDto[]; nextCursor?: string | null };
        };
        const rows = Array.isArray(json.data?.items) ? json.data.items : [];
        if (cursor) setItems((prev) => [...prev, ...rows]);
        else setItems(rows);
        setNextCursor(json.data?.nextCursor ?? null);
      } catch {
        setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [productId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    if (asking || questionText.trim().length < 5) return;
    if (!navigator.onLine) {
      notify.error(tErr('offline'));
      return;
    }
    setAsking(true);
    try {
      const res = await fetch('/api/reviews/questions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ productId, questionText: questionText.trim() }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as {
          error?: {
            code?: string;
            fields?: Array<{ field?: string }>;
            errors?: Array<{ field?: string }>;
          };
        } | null;
        const field = (errJson?.error?.fields ?? errJson?.error?.errors)?.[0]?.field;
        notify.error(
          errJson?.error?.code === 'BUYER_BLOCKED'
            ? tErr('buyerBlocked')
            : errJson?.error?.code === 'VALIDATION_ERROR' && field === 'questionText'
              ? t('questionTooShort')
              : t('submitError'),
        );
        return;
      }
      const json = (await res.json()) as { data?: ProductQuestionDto };
      setQuestionText('');
      if (json.data?.held) {
        notify.info(t('questionHeld'), 6000);
        return;
      }
      if (json.data) {
        setItems((prev) => [json.data!, ...prev]);
      }
      notify.saved(t('questionSaved'));
    } catch {
      notify.error(navigator.onLine ? t('submitError') : tErr('offline'));
    } finally {
      setAsking(false);
    }
  }

  async function handleAnswer(questionId: string) {
    if (answering || answerText.trim().length < 2) return;
    if (!navigator.onLine) {
      notify.error(tErr('offline'));
      return;
    }
    setAnswering(true);
    try {
      const res = await fetch(`/api/reviews/questions/${encodeURIComponent(questionId)}/answers`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ answerText: answerText.trim() }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as {
          error?: {
            code?: string;
            fields?: Array<{ field?: string }>;
            errors?: Array<{ field?: string }>;
          };
        } | null;
        const field = (errJson?.error?.fields ?? errJson?.error?.errors)?.[0]?.field;
        notify.error(
          errJson?.error?.code === 'BUYER_BLOCKED'
            ? tErr('buyerBlocked')
            : errJson?.error?.code === 'VALIDATION_ERROR' && field === 'answerText'
              ? t('answerTooShort')
              : t('submitError'),
        );
        return;
      }
      const json = (await res.json().catch(() => null)) as { data?: ProductAnswerDto } | null;
      setReplyOpenId(null);
      setAnswerText('');
      if (json?.data?.held) {
        notify.info(t('answerHeld'), 6000);
        return;
      }
      notify.saved(t('answerSaved'));
      void load();
    } catch {
      notify.error(navigator.onLine ? t('submitError') : tErr('offline'));
    } finally {
      setAnswering(false);
    }
  }

  const formatDate = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));

  return (
    <section id="customer-qa" className="pt-4">
      <SectionHeader title={t('sectionTitle')} />

      {session.status === 'user' ? (
        <form onSubmit={handleAsk} className="mb-4 flex flex-col gap-2 sm:flex-row">
          <Input
            value={questionText}
            onChange={(e) => setQuestionText(e.target.value)}
            placeholder={t('askPlaceholder')}
            minLength={5}
            maxLength={1000}
            className="min-h-11 flex-1"
            required
          />
          <Button type="submit" className="min-h-11 sm:w-auto" loading={asking} disabled={asking}>
            {t('askButton')}
          </Button>
        </form>
      ) : null}

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : error ? (
        <Surface padding="md" className="flex flex-col items-center gap-3 py-6 text-center">
          <AlertCircle className="size-7 text-destructive" aria-hidden="true" />
          <p className="text-body-sm text-muted-foreground">
            {error === 'offline' ? tErr('offline') : t('loadError')}
          </p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
            {tErr('retry')}
          </Button>
        </Surface>
      ) : items.length === 0 ? (
        <Surface padding="md" className="flex flex-col items-center gap-2 py-6 text-center">
          <HelpCircle className="size-7 text-muted-foreground" aria-hidden="true" />
          <p className="font-semibold text-foreground">{t('emptyTitle')}</p>
          <p className="text-body-sm text-muted-foreground">{t('emptyBody')}</p>
        </Surface>
      ) : (
        <div className="space-y-3">
          {items.map((q) => (
            <Surface key={q.id} padding="md" className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-foreground">{q.questionText}</p>
                  <p className="text-caption text-muted-foreground">
                    {q.authorLabel} · {formatDate(q.createdAt)}
                  </p>
                </div>
                {session.status === 'user' ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    onClick={() => {
                      setReplyOpenId((prev) => (prev === q.id ? null : q.id));
                      setAnswerText('');
                    }}
                  >
                    <MessageCircle className="mr-1.5 size-4" aria-hidden="true" />
                    {t('answerButton')}
                  </Button>
                ) : null}
              </div>

              {q.answers.length === 0 ? (
                <p className="text-caption text-muted-foreground">{t('noAnswersYet')}</p>
              ) : (
                <div className="space-y-2 border-l-2 border-border pl-3">
                  {q.answers.map((a) => (
                    <div key={a.id} className="space-y-1 text-body-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{a.authorLabel}</span>
                        {a.authorType === 'seller' ? (
                          <StatusBadge tone="success">{t('sellerBadge')}</StatusBadge>
                        ) : a.authorType === 'staff' ? (
                          <StatusBadge tone="warning">{t('staffBadge')}</StatusBadge>
                        ) : a.isVerifiedPurchase ? (
                          <StatusBadge tone="success">{t('verifiedBuyerBadge')}</StatusBadge>
                        ) : null}
                        <span className="text-caption text-muted-foreground">
                          {formatDate(a.createdAt)}
                        </span>
                      </div>
                      <p className="text-muted-foreground">{a.answerText}</p>
                    </div>
                  ))}
                </div>
              )}

              {replyOpenId === q.id ? (
                <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                  <Input
                    value={answerText}
                    onChange={(e) => setAnswerText(e.target.value)}
                    placeholder={t('answerPlaceholder')}
                    className="min-h-11 flex-1"
                  />
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      className="min-h-11"
                      loading={answering}
                      disabled={answering || answerText.trim().length < 2}
                      onClick={() => void handleAnswer(q.id)}
                    >
                      {t('submitAnswer')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      onClick={() => setReplyOpenId(null)}
                    >
                      {t('cancel')}
                    </Button>
                  </div>
                </div>
              ) : null}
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
              {t('loadMore')}
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}
