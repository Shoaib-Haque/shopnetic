'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ImagePlus, Star, Trash2 } from 'lucide-react';
import {
  MAX_REVIEW_MEDIA,
  reviewEligibilitySchema,
  reviewFitVoteSchema,
  type ReviewFitVote,
  type ReviewItemDto,
  type ReviewStatus,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  cn,
  notify,
} from '@shopnetic/ui';

interface UploadedPhoto {
  storageKey: string;
  previewUrl: string;
}

interface ReviewFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  productId: string;
  variantId?: string | null | undefined;
  existingReview?: ReviewItemDto | null | undefined;
  /** The product has a size table (plan/54 SR-D16). Left out: the form asks the server itself. */
  asksFit?: boolean | undefined;
  onSaved: (review: ReviewItemDto) => void;
}

export function ReviewFormModal({
  open,
  onOpenChange,
  productId,
  variantId,
  existingReview,
  asksFit: knownAsksFit,
  onSaved,
}: ReviewFormModalProps) {
  const t = useTranslations('reviews');
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [fitVote, setFitVote] = useState<ReviewFitVote | null>(null);
  const [foundAsksFit, setFoundAsksFit] = useState(false);
  const asksFit = knownAsksFit ?? foundAsksFit;
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sending = useRef(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (existingReview) {
      setRating(existingReview.rating);
      setTitle(existingReview.title);
      setBody(existingReview.body);
      setFitVote(existingReview.fitVote);
      setPhotos(
        existingReview.media.map((m) => ({
          storageKey: m.storageKey,
          previewUrl: m.url,
        })),
      );
    } else {
      setRating(5);
      setTitle('');
      setBody('');
      setFitVote(null);
      setPhotos([]);
    }
  }, [open, existingReview]);

  useEffect(() => {
    if (!open || knownAsksFit !== undefined) return;
    let current = true;
    fetch(`/api/reviews/eligibility?productId=${encodeURIComponent(productId)}`, {
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: unknown } | null) => {
        const found = reviewEligibilitySchema.safeParse(json?.data);
        if (current && found.success) setFoundAsksFit(found.data.asksFit);
      })
      // Without an answer the optional question is left out.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [open, productId, knownAsksFit]);

  async function handleFileSelect(files: FileList | null) {
    if (!files || files.length === 0) return;
    const remaining = MAX_REVIEW_MEDIA - photos.length;
    if (remaining <= 0) return;

    const selected = Array.from(files).slice(0, remaining);
    setUploading(true);
    setError(null);

    try {
      const added: UploadedPhoto[] = [];
      for (const file of selected) {
        const res = await fetch('/api/reviews/upload-url', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name,
            contentType: file.type || 'image/jpeg',
          }),
        });
        if (!res.ok) {
          throw new Error('upload_url_failed');
        }
        const json = (await res.json()) as {
          data: { uploadUrl: string; fileKey: string; publicUrl: string };
        };
        const putRes = await fetch(json.data.uploadUrl, {
          method: 'PUT',
          headers: { 'content-type': file.type || 'image/jpeg' },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error('upload_put_failed');
        }
        added.push({
          storageKey: json.data.fileKey,
          previewUrl: json.data.publicUrl || URL.createObjectURL(file),
        });
      }
      setPhotos((prev) => [...prev, ...added].slice(0, MAX_REVIEW_MEDIA));
    } catch {
      setError(navigator.onLine ? t('errors.uploadFailed') : t('errors.offline'));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current || uploading) return;
    if (!navigator.onLine) {
      setError(t('errors.offline'));
      return;
    }

    sending.current = true;
    setSubmitting(true);
    setError(null);

    try {
      const endpoint = existingReview
        ? `/api/reviews/${encodeURIComponent(existingReview.id)}`
        : '/api/reviews';
      const method = existingReview ? 'PATCH' : 'POST';
      const payload = existingReview
        ? {
            rating,
            title: title.trim(),
            body: body.trim(),
            mediaKeys: photos.map((p) => p.storageKey),
            ...(asksFit ? { fitVote } : {}),
          }
        : {
            productId,
            ...(variantId ? { variantId } : {}),
            rating,
            title: title.trim(),
            body: body.trim(),
            mediaKeys: photos.map((p) => p.storageKey),
            ...(asksFit ? { fitVote } : {}),
          };

      const res = await fetch(endpoint, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const json = (await res.json().catch(() => null)) as {
        data?: ReviewItemDto;
        error?: {
          code?: string;
          message?: string;
          fields?: Array<{ field?: string }>;
          errors?: Array<{ field?: string }>;
        };
      } | null;

      if (!res.ok || !json?.data) {
        const fieldList = json?.error?.fields ?? json?.error?.errors;
        if (json?.error?.code === 'BUYER_BLOCKED') {
          setError(t('errors.buyerBlocked'));
        } else if (json?.error?.code === 'VERIFIED_PURCHASE_REQUIRED') {
          setError(t('errors.verifiedOnly'));
        } else if (json?.error?.code === 'VALIDATION_ERROR' && fieldList?.length) {
          const field = fieldList[0]?.field;
          if (field === 'title') setError(t('errors.fields.title'));
          else if (field === 'body') setError(t('errors.fields.body'));
          else if (field === 'rating') setError(t('errors.fields.rating'));
          else if (field === 'mediaKeys') setError(t('errors.fields.mediaKeys'));
          else setError(t('errors.submitFailed'));
        } else {
          setError(json?.error?.message || t('errors.submitFailed'));
        }
        return;
      }

      const savedStatus: ReviewStatus = json.data.status;
      notify.saved(
        savedStatus === 'under_review' ? t('modal.savedUnderReview') : t('modal.savedPublished'),
      );
      onSaved(json.data);
      onOpenChange(false);
    } catch {
      setError(navigator.onLine ? t('errors.submitFailed') : t('errors.offline'));
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="sm:max-w-lg">
        <ModalHeader>
          <ModalTitle>{existingReview ? t('modal.editTitle') : t('modal.createTitle')}</ModalTitle>
        </ModalHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <ModalBody className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-body-sm font-medium text-foreground">
                {t('modal.ratingLabel')}
              </label>
              <div
                className="flex items-center gap-1"
                role="radiogroup"
                aria-label={t('modal.ratingLabel')}
              >
                {[1, 2, 3, 4, 5].map((star) => {
                  const active = star <= rating;
                  return (
                    <button
                      key={star}
                      type="button"
                      role="radio"
                      aria-checked={rating === star}
                      aria-label={t('modal.starAria', { star })}
                      onClick={() => setRating(star)}
                      className="flex min-h-11 min-w-11 items-center justify-center rounded-control text-warning transition hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      <Star
                        className={`size-6 ${active ? 'fill-current' : 'text-muted-foreground/40'}`}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {asksFit ? (
              <fieldset className="space-y-1.5">
                <legend className="text-body-sm font-medium text-foreground">
                  {t('modal.fitLabel')}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {reviewFitVoteSchema.options.map((vote) => (
                    <button
                      key={vote}
                      type="button"
                      aria-pressed={fitVote === vote}
                      // Pressed again it is taken back: the question is optional.
                      onClick={() => setFitVote(fitVote === vote ? null : vote)}
                      className={cn(
                        'min-h-11 rounded-full border px-4 text-body-sm transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                        fitVote === vote
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border hover:bg-muted',
                      )}
                    >
                      {t(`modal.fit.${vote}`)}
                    </button>
                  ))}
                </div>
              </fieldset>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="review-title" className="text-body-sm font-medium text-foreground">
                {t('modal.titleLabel')}
              </label>
              <Input
                id="review-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('modal.titlePlaceholder')}
                minLength={3}
                maxLength={128}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="review-body" className="text-body-sm font-medium text-foreground">
                {t('modal.bodyLabel')}
              </label>
              <textarea
                id="review-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={t('modal.bodyPlaceholder')}
                minLength={10}
                maxLength={2000}
                rows={4}
                required
                className="flex w-full rounded-control border border-input bg-background px-3 py-2 text-body-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-body-sm font-medium text-foreground">
                  {t('modal.photosLabel')}
                </label>
                {photos.length < MAX_REVIEW_MEDIA ? (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="sr-only"
                      onChange={(e) => void handleFileSelect(e.target.files)}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11"
                      loading={uploading}
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <ImagePlus className="mr-1.5 size-4" aria-hidden="true" />
                      {uploading ? t('modal.uploading') : t('modal.uploadPhoto')}
                    </Button>
                  </>
                ) : null}
              </div>

              {photos.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {photos.map((photo, idx) => (
                    <div
                      key={photo.storageKey}
                      className="relative h-20 w-20 overflow-hidden rounded-control border border-border bg-muted"
                    >
                      <img src={photo.previewUrl} alt="" className="h-full w-full object-cover" />
                      <button
                        type="button"
                        aria-label={t('modal.removePhoto')}
                        onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute right-0.5 top-0.5 flex size-7 items-center justify-center rounded-full bg-background/85 text-foreground shadow-1 hover:bg-destructive hover:text-destructive-foreground"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {error ? (
              <p role="alert" className="text-body-sm text-destructive">
                {error}
              </p>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              {t('modal.cancel')}
            </Button>
            <Button
              type="submit"
              className="min-h-11"
              loading={submitting}
              disabled={submitting || uploading}
            >
              {existingReview ? t('modal.save') : t('modal.submit')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
