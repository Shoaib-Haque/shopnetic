'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { formatMoney } from '@shopnetic/contracts';
import { AlertCircle, HelpCircle, MessageSquare, Star } from 'lucide-react';
import {
  Button,
  cn,
  Input,
  LoadMoreButton,
  Skeleton,
  StatusBadge,
  Surface,
  notify,
  useLoadMore,
} from '@shopnetic/ui';
import { useSellerCan } from '@/features/common/access/seller-access-provider';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Temporary boundary schemas until seller review/Q&A/dispute DTOs move to @shopnetic/contracts (RV-96).
const listMetaSchema = z.object({ nextCursor: z.string().nullable().optional() }).optional();

const sellerReviewRowSchema = z.object({
  id: z.string(),
  productId: z.string(),
  productTitle: z.string(),
  productDeleted: z.boolean().optional(),
  rating: z.number(),
  title: z.string(),
  body: z.string(),
  sellerResponse: z.string().nullable(),
  sellerRespondedAt: z.string().nullable(),
  createdAt: z.string(),
});
type SellerReviewRow = z.infer<typeof sellerReviewRowSchema>;

const sellerAnswerSchema = z.object({
  id: z.string(),
  authorType: z.string(),
  answerText: z.string(),
  createdAt: z.string(),
});

const sellerQuestionRowSchema = z.object({
  id: z.string(),
  productId: z.string(),
  productTitle: z.string(),
  productDeleted: z.boolean().optional(),
  questionText: z.string(),
  createdAt: z.string(),
  answers: z.array(sellerAnswerSchema),
});
type SellerQuestionRow = z.infer<typeof sellerQuestionRowSchema>;

const sellerDisputeRowSchema = z.object({
  id: z.string(),
  caseNumber: z.string(),
  subOrderId: z.string(),
  claimReason: z.string(),
  disputedAmountMinor: z.number(),
  status: z.string(),
  sellerDeadlineAt: z.string(),
  resolutionSummary: z.string().nullable(),
  createdAt: z.string(),
  messages: z.array(
    z.object({
      id: z.string(),
      senderRole: z.string(),
      body: z.string(),
      createdAt: z.string(),
    }),
  ),
});
type SellerDisputeRow = z.infer<typeof sellerDisputeRowSchema>;

const reviewListEnvelopeSchema = z.object({
  data: z.array(sellerReviewRowSchema),
  meta: listMetaSchema,
});
const questionListEnvelopeSchema = z.object({
  data: z.array(sellerQuestionRowSchema),
  meta: listMetaSchema,
});
const disputeListEnvelopeSchema = z.object({
  data: z.array(sellerDisputeRowSchema),
  meta: listMetaSchema,
});

const replyErrorEnvelopeSchema = z.object({
  error: z
    .object({
      code: z.string().optional(),
      fields: z
        .array(z.object({ field: z.string().optional(), message: z.string().optional() }))
        .optional(),
      errors: z
        .array(z.object({ field: z.string().optional(), message: z.string().optional() }))
        .optional(),
    })
    .optional(),
});

const replySuccessEnvelopeSchema = z.object({
  data: z
    .object({
      sellerResponse: z.string().nullable(),
      sellerRespondedAt: z.string().nullable(),
    })
    .optional(),
});

const answerSuccessEnvelopeSchema = z.object({
  data: sellerAnswerSchema.extend({ held: z.boolean().optional() }),
});

const LIST_URLS = {
  reviews: '/api/seller/reviews',
  questions: '/api/seller/reviews/questions',
  disputes: '/api/seller/disputes',
};

export function SellerReviewsView({
  locale,
  openTab,
  questionId,
}: {
  locale: string;
  openTab?: string | undefined;
  /** The question a notice leads to. */
  questionId?: string | undefined;
}) {
  const t = useTranslations('sellerReviews');
  const can = useSellerCan();
  // plan/53 SD-T46: reviews and questions need messages, disputes need returns.
  const tabs = (['reviews', 'questions', 'disputes'] as const).filter((name) =>
    can(name === 'disputes' ? 'seller:returns:manage' : 'seller:messages:reply'),
  );
  const [tab, setTab] = useState(tabs.find((name) => name === openTab) ?? tabs[0] ?? 'reviews');
  const [reviews, setReviews] = useState<SellerReviewRow[]>([]);
  const [questions, setQuestions] = useState<SellerQuestionRow[]>([]);
  const [disputes, setDisputes] = useState<SellerDisputeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  /** One page of the open tab; `show` puts its rows in the list. */
  const fetchPage = useCallback(
    async (cursor?: string) => {
      const after = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      const res = await fetch(`${LIST_URLS[tab]}${after}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`${tab} list failed`);
      const body: unknown = await res.json();
      if (tab === 'reviews') {
        const parsed = reviewListEnvelopeSchema.parse(body);
        return {
          nextCursor: parsed.meta?.nextCursor ?? null,
          show: () => setReviews((prev) => (cursor ? [...prev, ...parsed.data] : parsed.data)),
        };
      }
      if (tab === 'questions') {
        const parsed = questionListEnvelopeSchema.parse(body);
        return {
          nextCursor: parsed.meta?.nextCursor ?? null,
          show: () => setQuestions((prev) => (cursor ? [...prev, ...parsed.data] : parsed.data)),
        };
      }
      const parsed = disputeListEnvelopeSchema.parse(body);
      return {
        nextCursor: parsed.meta?.nextCursor ?? null,
        show: () => setDisputes((prev) => (cursor ? [...prev, ...parsed.data] : parsed.data)),
      };
    },
    [tab],
  );
  const pages = useLoadMore(
    async (cursor) => {
      const { nextCursor, show } = await fetchPage(cursor);
      return { nextCursor, append: show };
    },
    () => notify.error(t(navigator.onLine ? 'loadError' : 'offline')),
  );
  const { begin, setCursor } = pages;

  const load = useCallback(async () => {
    const isCurrent = begin();
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('offline');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const page = await fetchPage();
      if (!isCurrent()) return;
      page.show();
      setCursor(page.nextCursor);
    } catch {
      if (!isCurrent()) return;
      setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [fetchPage, begin, setCursor]);

  useEffect(() => {
    void load();
  }, [load]);

  const targetShown = tab === 'questions' && !loading && questions.some((q) => q.id === questionId);
  useEffect(() => {
    if (targetShown) document.getElementById(`question-${questionId}`)?.scrollIntoView?.();
  }, [targetShown, questionId]);

  async function submitReply(reviewId: string) {
    const response = drafts[reviewId]?.trim() ?? '';
    if (busyId === reviewId || response.length < 3) return;
    if (!navigator.onLine) {
      notify.error(t('offline'));
      return;
    }
    setBusyId(reviewId);
    try {
      const res = await fetch(`/api/seller/reviews/${encodeURIComponent(reviewId)}/reply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ response }),
      });
      if (!res.ok) {
        const errBody: unknown = await res.json().catch(() => null);
        const parsedErr = replyErrorEnvelopeSchema.safeParse(errBody);
        const errObj = parsedErr.success ? parsedErr.data.error : undefined;
        const fieldList = errObj?.fields ?? errObj?.errors;
        const prohibited = fieldList?.some((e) => e.message === 'errors.field.prohibited_content');
        notify.error(prohibited ? t('replyProhibited') : t('replyError'));
        return;
      }
      const parsed = replySuccessEnvelopeSchema.safeParse(await res.json());
      const replyData = parsed.success ? parsed.data.data : undefined;
      setReviews((prev) =>
        prev.map((r) =>
          r.id === reviewId
            ? {
                ...r,
                sellerResponse: replyData?.sellerResponse ?? response,
                sellerRespondedAt: replyData?.sellerRespondedAt ?? new Date().toISOString(),
              }
            : r,
        ),
      );
      setDrafts((prev) => ({ ...prev, [reviewId]: '' }));
      notify.saved(t('replySaved'));
    } catch {
      notify.error(navigator.onLine ? t('replyError') : t('offline'));
    } finally {
      setBusyId(null);
    }
  }

  async function submitAnswer(questionId: string) {
    const answerText = drafts[questionId]?.trim() ?? '';
    if (busyId === questionId || answerText.length < 2) return;
    if (!navigator.onLine) {
      notify.error(t('offline'));
      return;
    }
    setBusyId(questionId);
    try {
      const res = await fetch(
        `/api/seller/reviews/questions/${encodeURIComponent(questionId)}/answer`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ answerText }),
        },
      );
      if (!res.ok) {
        notify.error(t('answerError'));
        return;
      }
      setDrafts((prev) => ({ ...prev, [questionId]: '' }));
      const parsed = answerSuccessEnvelopeSchema.safeParse(await res.json());
      if (!parsed.success) {
        notify.error(t('answerError'));
        return;
      }
      const answer = parsed.data.data;
      // Held by the text check: buyers and this list see it only once staff published it.
      if (answer.held) {
        notify.info(t('answerHeld'));
        return;
      }
      setQuestions((prev) =>
        prev.map((q) => (q.id === questionId ? { ...q, answers: [...q.answers, answer] } : q)),
      );
      notify.saved(t('answerSaved'));
    } catch {
      notify.error(navigator.onLine ? t('answerError') : t('offline'));
    } finally {
      setBusyId(null);
    }
  }

  async function submitDisputeResponse(disputeId: string) {
    const body = drafts[disputeId]?.trim() ?? '';
    if (busyId === disputeId || body.length < 2) return;
    if (!navigator.onLine) {
      notify.error(t('offline'));
      return;
    }
    setBusyId(disputeId);
    try {
      const res = await fetch(`/api/seller/disputes/${encodeURIComponent(disputeId)}/respond`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      if (!res.ok) {
        notify.error(t('disputeResponseError'));
        return;
      }
      setDisputes((prev) =>
        prev.map((d) =>
          d.id === disputeId
            ? {
                ...d,
                status: 'under_review',
                messages: [
                  ...d.messages,
                  {
                    id: `local-${Date.now()}`,
                    senderRole: 'seller',
                    body,
                    createdAt: new Date().toISOString(),
                  },
                ],
              }
            : d,
        ),
      );
      setDrafts((prev) => ({ ...prev, [disputeId]: '' }));
      notify.saved(t('disputeResponseSaved'));
    } catch {
      notify.error(navigator.onLine ? t('disputeResponseError') : t('offline'));
    } finally {
      setBusyId(null);
    }
  }

  const formatDate = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));

  const safeProductTitle = (title: string, deleted?: boolean) => {
    const trimmed = title.trim();
    if (!trimmed || UUID_RE.test(trimmed)) return t('unknownProduct');
    return deleted ? t('deletedValue', { name: title }) : title;
  };

  const labelOr = (
    group: 'authorTypes' | 'senderRoles' | 'disputeStatuses' | 'claimReasons',
    key: string,
  ) => (t.has(`${group}.${key}`) ? t(`${group}.${key}`) : key);

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      <div>
        <h1 className="text-h1 text-foreground">{t('title')}</h1>
        <p className="text-body-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
        {tabs.map((name) => (
          <Button
            key={name}
            type="button"
            variant={tab === name ? 'primary' : 'outline'}
            className="min-h-11"
            onClick={() => setTab(name)}
          >
            {t(`tabs.${name}`)}
          </Button>
        ))}
      </nav>

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : error ? (
        <Surface padding="md" className="flex flex-col items-center gap-3 py-8 text-center">
          <AlertCircle className="size-8 text-destructive" aria-hidden="true" />
          <p className="text-body-sm text-muted-foreground">
            {error === 'offline' ? t('offline') : t('loadError')}
          </p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </Surface>
      ) : tab === 'reviews' ? (
        reviews.length === 0 ? (
          <Surface padding="md" className="flex flex-col items-center gap-2 py-10 text-center">
            <MessageSquare className="size-8 text-muted-foreground" aria-hidden="true" />
            <p className="font-semibold text-foreground">{t('emptyReviewsTitle')}</p>
            <p className="text-body-sm text-muted-foreground">{t('emptyReviewsBody')}</p>
          </Surface>
        ) : (
          <div className="space-y-4">
            {reviews.map((r) => (
              <Surface key={r.id} padding="md" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 font-semibold text-warning">
                      <Star className="size-4 fill-current" aria-hidden="true" />
                      {r.rating}/5
                    </span>
                    <h2 className="font-semibold text-foreground">{r.title}</h2>
                  </div>
                  <span className="text-caption text-muted-foreground">
                    {safeProductTitle(r.productTitle, r.productDeleted)} · {formatDate(r.createdAt)}
                  </span>
                </div>
                <p className="text-body-sm text-foreground">{r.body}</p>

                {r.sellerResponse ? (
                  <div className="rounded-control border-l-2 border-primary bg-muted/40 p-3 text-body-sm">
                    <p className="font-semibold text-foreground">{t('yourReply')}</p>
                    <p className="mt-1 text-muted-foreground">{r.sellerResponse}</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                    <Input
                      value={drafts[r.id] ?? ''}
                      onChange={(e) => setDrafts((p) => ({ ...p, [r.id]: e.target.value }))}
                      placeholder={t('replyPlaceholder')}
                      className="min-h-11 flex-1"
                    />
                    <Button
                      type="button"
                      className="min-h-11"
                      loading={busyId === r.id}
                      disabled={busyId === r.id || (drafts[r.id]?.trim().length ?? 0) < 3}
                      onClick={() => void submitReply(r.id)}
                    >
                      {t('sendReply')}
                    </Button>
                  </div>
                )}
              </Surface>
            ))}
          </div>
        )
      ) : tab === 'questions' ? (
        questions.length === 0 ? (
          <Surface padding="md" className="flex flex-col items-center gap-2 py-10 text-center">
            <HelpCircle className="size-8 text-muted-foreground" aria-hidden="true" />
            <p className="font-semibold text-foreground">{t('emptyQuestionsTitle')}</p>
            <p className="text-body-sm text-muted-foreground">{t('emptyQuestionsBody')}</p>
          </Surface>
        ) : (
          <div className="space-y-4">
            {questions.map((q) => (
              <Surface
                key={q.id}
                id={`question-${q.id}`}
                padding="md"
                className={cn('scroll-mt-24 space-y-3', q.id === questionId && 'ring-2 ring-ring')}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-foreground">{q.questionText}</p>
                  <span className="text-caption text-muted-foreground">
                    {safeProductTitle(q.productTitle, q.productDeleted)} · {formatDate(q.createdAt)}
                  </span>
                </div>

                {q.answers.length > 0 ? (
                  <div className="space-y-2 border-l-2 border-border pl-3 text-body-sm">
                    {q.answers.map((a) => (
                      <div key={a.id} className="space-y-0.5">
                        <StatusBadge tone={a.authorType === 'seller' ? 'success' : 'neutral'}>
                          {labelOr('authorTypes', a.authorType)}
                        </StatusBadge>
                        <p className="text-muted-foreground">{a.answerText}</p>
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                  <Input
                    value={drafts[q.id] ?? ''}
                    onChange={(e) => setDrafts((p) => ({ ...p, [q.id]: e.target.value }))}
                    placeholder={t('answerPlaceholder')}
                    className="min-h-11 flex-1"
                  />
                  <Button
                    type="button"
                    className="min-h-11"
                    loading={busyId === q.id}
                    disabled={busyId === q.id || (drafts[q.id]?.trim().length ?? 0) < 2}
                    onClick={() => void submitAnswer(q.id)}
                  >
                    {t('sendAnswer')}
                  </Button>
                </div>
              </Surface>
            ))}
          </div>
        )
      ) : disputes.length === 0 ? (
        <Surface padding="md" className="flex flex-col items-center gap-2 py-10 text-center">
          <AlertCircle className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="font-semibold text-foreground">{t('emptyDisputesTitle')}</p>
          <p className="text-body-sm text-muted-foreground">{t('emptyDisputesBody')}</p>
        </Surface>
      ) : (
        <div className="space-y-4">
          {disputes.map((d) => (
            <Surface key={d.id} padding="md" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground">{d.caseNumber}</span>
                  <StatusBadge
                    tone={
                      d.status === 'resolved_refund'
                        ? 'danger'
                        : d.status === 'resolved_denied'
                          ? 'success'
                          : 'warning'
                    }
                  >
                    {labelOr('disputeStatuses', d.status)}
                  </StatusBadge>
                  <StatusBadge tone="neutral">{labelOr('claimReasons', d.claimReason)}</StatusBadge>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold tabular-nums text-foreground">
                    {formatMoney(d.disputedAmountMinor, 'USD', locale)}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {t('deadlineLabel', { date: formatDate(d.sellerDeadlineAt) })}
                  </span>
                </div>
              </div>

              {d.messages.length > 0 ? (
                <div className="space-y-1.5 border-l-2 border-border pl-3 text-body-sm">
                  {d.messages.map((m) => (
                    <p key={m.id} className="text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {labelOr('senderRoles', m.senderRole)}:{' '}
                      </span>
                      {m.body}
                    </p>
                  ))}
                </div>
              ) : null}

              {d.status === 'seller_response_pending' || d.status === 'opened' ? (
                <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                  <Input
                    value={drafts[d.id] ?? ''}
                    onChange={(e) => setDrafts((p) => ({ ...p, [d.id]: e.target.value }))}
                    placeholder={t('disputeResponsePlaceholder')}
                    className="min-h-11 flex-1"
                  />
                  <Button
                    type="button"
                    className="min-h-11"
                    loading={busyId === d.id}
                    disabled={busyId === d.id || (drafts[d.id]?.trim().length ?? 0) < 2}
                    onClick={() => void submitDisputeResponse(d.id)}
                  >
                    {t('sendDisputeResponse')}
                  </Button>
                </div>
              ) : null}
            </Surface>
          ))}
        </div>
      )}
      {loading || error ? null : <LoadMoreButton pages={pages} label={t('loadMore')} />}
    </main>
  );
}
