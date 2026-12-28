'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  MessageSquare,
  Star,
  ThumbsUp,
} from 'lucide-react';
import {
  productReviewsResponseSchema,
  reviewEligibilitySchema,
  type ProductReviewsResponse,
  type ReviewEligibility,
  type ReviewItemDto,
  type ReviewSort,
} from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalContent,
  ModalTitle,
  RatingStars,
  SectionHeader,
  Skeleton,
  StatusBadge,
  Surface,
  notify,
} from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';
import { ReviewFormModal } from './review-modal';

interface PdpReviewsSectionProps {
  productId: string;
  locale: string;
}

export function PdpReviewsSection({ productId, locale }: PdpReviewsSectionProps) {
  const t = useTranslations('reviews');
  const session = useSession();

  const [data, setData] = useState<ProductReviewsResponse | null>(null);
  const [eligibility, setEligibility] = useState<ReviewEligibility | null>(null);
  const [sort, setSort] = useState<ReviewSort>('helpful');
  const [starFilter, setStarFilter] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [votingId, setVotingId] = useState<string | null>(null);

  const loadReviews = useCallback(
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
        const params = new URLSearchParams({ sort });
        if (starFilter) params.set('rating', String(starFilter));
        if (cursor) params.set('cursor', cursor);

        const res = await fetch(
          `/api/reviews/products/${encodeURIComponent(productId)}?${params.toString()}`,
          { cache: 'no-store' },
        );
        if (!res.ok) {
          setError('failed');
          return;
        }
        const body = (await res.json()) as { data?: unknown };
        const parsed = productReviewsResponseSchema.safeParse(body.data);
        if (!parsed.success) {
          setError('failed');
          return;
        }

        if (cursor) {
          setData((prev) =>
            prev
              ? {
                  ...parsed.data,
                  items: [...prev.items, ...parsed.data.items],
                }
              : parsed.data,
          );
        } else {
          setData(parsed.data);
        }
      } catch {
        setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [productId, sort, starFilter],
  );

  const loadEligibility = useCallback(async () => {
    if (session.status !== 'user') {
      setEligibility(null);
      return;
    }
    try {
      const res = await fetch(
        `/api/reviews/eligibility?productId=${encodeURIComponent(productId)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) return;
      const body = (await res.json()) as { data?: unknown };
      const parsed = reviewEligibilitySchema.safeParse(body.data);
      if (parsed.success) setEligibility(parsed.data);
    } catch {
      // Non-critical for viewing public reviews.
    }
  }, [productId, session.status]);

  useEffect(() => {
    void loadReviews();
  }, [loadReviews]);

  useEffect(() => {
    void loadEligibility();
  }, [loadEligibility]);

  async function handleHelpfulVote(review: ReviewItemDto) {
    if (session.status !== 'user') {
      notify.error(t('errors.voteFailed'));
      return;
    }
    if (votingId === review.id) return;
    setVotingId(review.id);

    const prevVote = review.viewerVote;
    const prevHelpful = review.helpfulCount;
    const nextVote = prevVote === 'helpful' ? null : ('helpful' as const);
    const optimisticHelpful = Math.max(0, prevHelpful + (nextVote === 'helpful' ? 1 : -1));

    setData((curr) =>
      curr
        ? {
            ...curr,
            items: curr.items.map((item) =>
              item.id === review.id
                ? { ...item, viewerVote: nextVote, helpfulCount: optimisticHelpful }
                : item,
            ),
          }
        : curr,
    );

    try {
      const res = await fetch(`/api/reviews/${encodeURIComponent(review.id)}/vote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ helpful: true }),
      });
      if (!res.ok) throw new Error('vote_failed');
      const body = (await res.json()) as {
        data: {
          helpfulCount: number;
          unhelpfulCount: number;
          viewerVote: 'helpful' | 'unhelpful' | null;
        };
      };
      setData((curr) =>
        curr
          ? {
              ...curr,
              items: curr.items.map((item) =>
                item.id === review.id
                  ? {
                      ...item,
                      helpfulCount: body.data.helpfulCount,
                      unhelpfulCount: body.data.unhelpfulCount,
                      viewerVote: body.data.viewerVote,
                    }
                  : item,
              ),
            }
          : curr,
      );
    } catch {
      setData((curr) =>
        curr
          ? {
              ...curr,
              items: curr.items.map((item) =>
                item.id === review.id
                  ? { ...item, viewerVote: prevVote, helpfulCount: prevHelpful }
                  : item,
              ),
            }
          : curr,
      );
      notify.error(navigator.onLine ? t('errors.voteFailed') : t('errors.offline'));
    } finally {
      setVotingId(null);
    }
  }

  function handleReviewSaved() {
    void loadReviews();
    void loadEligibility();
  }

  const formatDate = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));

  return (
    <section id="customer-reviews" className="pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeader title={t('sectionTitle')} />
        {eligibility?.eligible ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full sm:w-auto"
            onClick={() => setModalOpen(true)}
          >
            {eligibility.existingReview ? t('editReview') : t('writeReview')}
          </Button>
        ) : null}
      </div>

      {loading ? (
        <Surface padding="md" className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-4">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
          </div>
          <div className="space-y-4 lg:col-span-8">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        </Surface>
      ) : error ? (
        <Surface padding="md" className="flex flex-col items-center gap-3 py-8 text-center">
          <AlertCircle className="size-8 text-destructive" aria-hidden="true" />
          <p className="text-body-sm text-muted-foreground">
            {error === 'offline' ? t('errors.offline') : t('errors.loadFailed')}
          </p>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => void loadReviews()}
          >
            {t('errors.retry')}
          </Button>
        </Surface>
      ) : data ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Summary & distribution */}
          <Surface padding="md" className="h-fit space-y-4 lg:col-span-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <RatingStars
                  value={data.summary.ratingAvg}
                  count={data.summary.ratingCount}
                  label={t('sectionTitle')}
                />
                <span className="text-body-sm font-semibold tabular-nums">
                  {t('averageOutOf', { avg: data.summary.ratingAvg.toFixed(1) })}
                </span>
              </div>
              <p className="text-caption text-muted-foreground">
                {t('totalCount', { count: data.summary.ratingCount })}
              </p>
            </div>

            <div className="space-y-1.5">
              {([5, 4, 3, 2, 1] as const).map((star) => {
                const count = data.summary.distribution[star];
                const pct =
                  data.summary.ratingCount > 0
                    ? Math.round((count / data.summary.ratingCount) * 100)
                    : 0;
                const active = starFilter === star;
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setStarFilter((prev) => (prev === star ? null : star))}
                    className={`flex min-h-11 w-full items-center gap-2 rounded-control px-2 text-body-sm transition hover:bg-muted ${
                      active ? 'bg-muted font-semibold' : ''
                    }`}
                  >
                    <span className="w-12 shrink-0 text-left tabular-nums">
                      {t('starLabel', { star })}
                    </span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-warning"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-10 shrink-0 text-right text-caption text-muted-foreground tabular-nums">
                      {pct}%
                    </span>
                  </button>
                );
              })}
            </div>
          </Surface>

          {/* Filter bar & review list */}
          <div className="space-y-4 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {starFilter ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    onClick={() => setStarFilter(null)}
                  >
                    {t('allStars')}
                  </Button>
                ) : null}
              </div>

              <label className="flex items-center gap-2 text-body-sm">
                <span className="text-muted-foreground">{t('sortLabel')}</span>
                <select
                  aria-label={t('sortLabel')}
                  value={sort}
                  onChange={(e) => setSort(e.target.value as ReviewSort)}
                  className="min-h-11 rounded-control border border-input bg-background px-3 text-body-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="helpful">{t('sort.helpful')}</option>
                  <option value="recent">{t('sort.recent')}</option>
                  <option value="rating_high">{t('sort.rating_high')}</option>
                  <option value="rating_low">{t('sort.rating_low')}</option>
                </select>
              </label>
            </div>

            {data.items.length === 0 ? (
              <Surface padding="md" className="flex flex-col items-center gap-2 py-8 text-center">
                <Star className="size-8 text-muted-foreground" aria-hidden="true" />
                <p className="font-semibold text-foreground">{t('empty.title')}</p>
                <p className="text-body-sm text-muted-foreground">
                  {starFilter ? t('empty.filteredBody') : t('empty.body')}
                </p>
              </Surface>
            ) : (
              <div className="space-y-4">
                {data.items.map((review) => (
                  <Surface key={review.id} padding="md" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <RatingStars
                          value={review.rating}
                          label={t('starLabel', { star: review.rating })}
                        />
                        <h3 className="font-semibold text-foreground">{review.title}</h3>
                      </div>
                      {review.isVerifiedPurchase ? (
                        <StatusBadge tone="success" className="gap-1">
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          {t('verifiedPurchase')}
                        </StatusBadge>
                      ) : null}
                    </div>

                    <p className="text-caption text-muted-foreground">
                      {review.authorLabel} · {formatDate(review.createdAt)}
                      {review.editedAt ? ` · ${t('editedTag')}` : ''}
                    </p>

                    <p className="whitespace-pre-line text-body-sm text-foreground">
                      {review.body}
                    </p>

                    {review.media.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {review.media.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setLightboxUrl(m.url)}
                            aria-label={t('openPhoto')}
                            className="h-16 w-16 overflow-hidden rounded-control border border-border bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          >
                            <img src={m.url} alt="" className="h-full w-full object-cover" />
                          </button>
                        ))}
                      </div>
                    ) : null}

                    {review.sellerResponse ? (
                      <div className="rounded-control border-l-2 border-primary bg-muted/40 p-3 text-body-sm">
                        <p className="flex items-center gap-1.5 font-semibold text-foreground">
                          <MessageSquare className="size-3.5 text-primary" aria-hidden="true" />
                          {t('sellerResponse')}
                        </p>
                        <p className="mt-1 text-muted-foreground">{review.sellerResponse}</p>
                      </div>
                    ) : null}

                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        type="button"
                        variant={review.viewerVote === 'helpful' ? 'primary' : 'outline'}
                        size="sm"
                        className="min-h-11 gap-1.5"
                        disabled={votingId === review.id}
                        onClick={() => void handleHelpfulVote(review)}
                      >
                        <ThumbsUp className="size-4" aria-hidden="true" />
                        {t('helpfulButton', { count: review.helpfulCount })}
                      </Button>
                    </div>
                  </Surface>
                ))}

                {data.nextCursor ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 w-full"
                    loading={loadingMore}
                    disabled={loadingMore}
                    onClick={() => void loadReviews(data.nextCursor ?? undefined)}
                  >
                    {t('loadMore')}
                  </Button>
                ) : null}
              </div>
            )}
          </div>
        </div>
      ) : null}

      <ReviewFormModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        productId={productId}
        variantId={eligibility?.variantId}
        existingReview={eligibility?.existingReview}
        asksFit={eligibility?.asksFit ?? false}
        onSaved={handleReviewSaved}
      />

      <UnifiedReviewPhotoLightbox
        items={data?.items ?? []}
        activeUrl={lightboxUrl}
        onChangeUrl={setLightboxUrl}
      />
    </section>
  );
}

/**
 * Unified buyer review photo viewer across all loaded reviews (plan/54 SR-D15, SR-T21).
 * Supports Prev/Next buttons, photo index counter, and keyboard ArrowLeft/ArrowRight.
 */
function UnifiedReviewPhotoLightbox({
  items,
  activeUrl,
  onChangeUrl,
}: {
  items: ReviewItemDto[];
  activeUrl: string | null;
  onChangeUrl: (url: string | null) => void;
}) {
  const t = useTranslations('reviews');
  const allPhotos = useMemo(
    () =>
      items.flatMap((r) =>
        r.media
          .filter((m) => m.mediaType === 'image')
          .map((m) => ({
            id: m.id,
            url: m.url,
            author: r.authorLabel || t('verifiedBuyer'),
            rating: r.rating,
          })),
      ),
    [items, t],
  );

  const activeIdx = activeUrl ? allPhotos.findIndex((p) => p.url === activeUrl) : -1;
  const active = activeIdx >= 0 ? allPhotos[activeIdx] : undefined;

  const go = useCallback(
    (delta: number) => {
      if (allPhotos.length === 0 || activeIdx < 0) return;
      const next = (activeIdx + delta + allPhotos.length) % allPhotos.length;
      const target = allPhotos[next];
      if (target) onChangeUrl(target.url);
    },
    [activeIdx, allPhotos, onChangeUrl],
  );

  useEffect(() => {
    if (!activeUrl || allPhotos.length <= 1) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        go(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        go(-1);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeUrl, allPhotos.length, go]);

  return (
    <Modal open={Boolean(activeUrl)} onOpenChange={(v: boolean) => !v && onChangeUrl(null)}>
      <ModalContent className="max-w-3xl p-4" aria-describedby={undefined}>
        <ModalTitle className="sr-only">{t('photoViewer')}</ModalTitle>
        {activeUrl ? (
          <div className="flex flex-col gap-3">
            <div className="relative flex items-center justify-center">
              {allPhotos.length > 1 ? (
                <button
                  type="button"
                  onClick={() => go(-1)}
                  aria-label={t('previousPhoto')}
                  className="absolute left-2 z-10 grid size-10 place-items-center rounded-full bg-background/90 text-foreground shadow hover:bg-background"
                >
                  <ChevronLeft className="size-5" aria-hidden="true" />
                </button>
              ) : null}
              <img
                src={activeUrl}
                alt=""
                className="max-h-[70vh] w-full rounded-lg object-contain"
              />
              {allPhotos.length > 1 ? (
                <button
                  type="button"
                  onClick={() => go(1)}
                  aria-label={t('nextPhoto')}
                  className="absolute right-2 z-10 grid size-10 place-items-center rounded-full bg-background/90 text-foreground shadow hover:bg-background"
                >
                  <ChevronRight className="size-5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {active ? (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {active.author} · &#9733; {active.rating}/5
                </span>
                <span className="tabular-nums font-medium">
                  {activeIdx + 1} / {allPhotos.length}
                </span>
              </div>
            ) : null}
          </div>
        ) : null}
      </ModalContent>
    </Modal>
  );
}
