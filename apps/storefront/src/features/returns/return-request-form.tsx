'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AlertCircle, ArrowLeft, Camera, Minus, Plus, Trash2 } from 'lucide-react';
import {
  changedMindReasonSchema,
  formatMoney,
  reasonKindFor,
  refundBreakdownSchema,
  returnNotAllowedErrorSchema,
  returnReasonSchema,
  sellerFaultReasonSchema,
  type OrderLineView,
  type RefundBreakdown,
  type ReturnReason,
  type ReturnResolution,
  uploadUrlResponseSchema,
} from '@shopnetic/contracts';
import { z } from 'zod';
import { Button, Surface } from '@shopnetic/ui';
import { arrivedLines } from '@/features/orders/arrived-lines';
import { fetchOrder } from '@/features/orders/order-api';

interface LineDraft {
  selected: boolean;
  qty: number;
  reason: ReturnReason | '';
  note: string;
  photos: string[];
}

export interface ReturnRequestFormProps {
  locale: string;
  orderNumber: string;
  subOrderId: string;
  currency: string;
  lines: OrderLineView[];
}

const SELLER_FAULT_REASONS = sellerFaultReasonSchema.options;
const CHANGED_MIND_REASONS = changedMindReasonSchema.options;

/** The API answers `{ uploadUrl, fileKey, publicUrl }` (storage service). */
const uploadResponseSchema = z.object({
  data: uploadUrlResponseSchema.pick({ uploadUrl: true, fileKey: true }),
});

export function ReturnRequestForm({
  locale,
  orderNumber,
  subOrderId,
  currency,
  lines,
}: ReturnRequestFormProps) {
  const t = useTranslations('orders.returns');
  const router = useRouter();

  const [drafts, setDrafts] = useState<Record<string, LineDraft>>(() => {
    const init: Record<string, LineDraft> = {};
    for (const l of lines) {
      init[l.id] = {
        selected: lines.length === 1,
        qty: 1,
        reason: '',
        note: '',
        photos: [],
      };
    }
    return init;
  });

  const [resolution, setResolution] = useState<ReturnResolution>('refund');
  const [preview, setPreview] = useState<RefundBreakdown | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);
  // The buyer's own file name per stored key, for the photo chips (the key carries a stored prefix).
  const [photoNames, setPhotoNames] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const selectedEntries = useMemo(
    () =>
      lines
        .map((l) => ({ line: l, draft: drafts[l.id]! }))
        .filter((e) => e.draft && e.draft.selected),
    [lines, drafts],
  );

  const allSelectedSellerFault = useMemo(
    () =>
      selectedEntries.length > 0 &&
      selectedEntries.every(
        (e) => e.draft.reason !== '' && reasonKindFor(e.draft.reason) === 'seller_fault',
      ),
    [selectedEntries],
  );

  // If reasons no longer qualify for replace, force resolution back to refund.
  useEffect(() => {
    if (!allSelectedSellerFault && resolution === 'replace') {
      setResolution('refund');
    }
  }, [allSelectedSellerFault, resolution]);

  const activeReasonKind = useMemo(() => {
    if (selectedEntries.length === 0) return null;
    const kinds = new Set(
      selectedEntries.map((e) => (e.draft.reason ? reasonKindFor(e.draft.reason) : null)),
    );
    if (kinds.has(null) || kinds.size !== 1) return null;
    return kinds.values().next().value ?? null;
  }, [selectedEntries]);

  // Live refund preview from API when lines + uniform reasonKind are selected.
  useEffect(() => {
    if (resolution !== 'refund' || !activeReasonKind || selectedEntries.length === 0) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    void fetch(
      `/api/orders/${encodeURIComponent(orderNumber)}/parcels/${encodeURIComponent(subOrderId)}/returns/preview`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reasonKind: activeReasonKind,
          lines: selectedEntries.map((e) => ({
            orderLineId: e.line.id,
            qty: e.draft.qty,
          })),
        }),
      },
    )
      .then(async (res) => {
        if (!res.ok) return null;
        const json: unknown = await res.json();
        const data =
          json && typeof json === 'object' && 'data' in json
            ? (json as { data: unknown }).data
            : null;
        const parsed = refundBreakdownSchema.safeParse(data);
        return parsed.success ? parsed.data : null;
      })
      .then((bd) => {
        if (!cancelled) setPreview(bd);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [orderNumber, subOrderId, resolution, activeReasonKind, selectedEntries]);

  const updateDraft = useCallback((lineId: string, patch: Partial<LineDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [lineId]: { ...prev[lineId]!, ...patch },
    }));
  }, []);

  const handlePhotoUpload = async (lineId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    const current = drafts[lineId];
    if (!current) return;
    if (current.photos.length + files.length > 5) {
      setFieldErrors((prev) => ({ ...prev, [`photos:${lineId}`]: t('errors.maxPhotos') }));
      return;
    }
    setUploadingFor(lineId);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[`photos:${lineId}`];
      return next;
    });

    try {
      const added: string[] = [];
      const names: Record<string, string> = {};
      for (const file of Array.from(files)) {
        const res = await fetch('/api/reviews/upload-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name || 'return-photo.jpg',
            contentType: file.type || 'image/jpeg',
            purpose: 'return',
          }),
        });
        if (!res.ok) throw new Error('upload-url failed');
        const json = uploadResponseSchema.parse(await res.json());
        const put = await fetch(json.data.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'image/jpeg' },
          body: file,
        });
        if (!put.ok) throw new Error('upload put failed');
        added.push(json.data.fileKey);
        if (file.name) names[json.data.fileKey] = file.name;
      }
      updateDraft(lineId, { photos: [...current.photos, ...added] });
      setPhotoNames((prev) => ({ ...prev, ...names }));
    } catch {
      setFieldErrors((prev) => ({ ...prev, [`photos:${lineId}`]: t('errors.photoUploadFailed') }));
    } finally {
      setUploadingFor(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;

    setFormError(null);
    const errs: Record<string, string> = {};

    if (selectedEntries.length === 0) {
      setFormError(t('errors.selectAtLeastOne'));
      return;
    }

    for (const { line, draft } of selectedEntries) {
      if (!draft.reason) {
        errs[`reason:${line.id}`] = t('errors.reasonRequired');
      } else {
        if (reasonKindFor(draft.reason) === 'seller_fault' && draft.photos.length < 1) {
          errs[`photos:${line.id}`] = t('errors.photosRequired');
        }
      }
      if (draft.note.trim().length > 500) {
        errs[`note:${line.id}`] = t('errors.noteTooLong');
      }
    }

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setFormError(t('errors.offline'));
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(orderNumber)}/parcels/${encodeURIComponent(subOrderId)}/returns`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            resolution,
            lines: selectedEntries.map(({ line, draft }) => ({
              orderLineId: line.id,
              qty: draft.qty,
              reason: draft.reason,
              note: draft.note.trim() || null,
              photos: draft.photos,
            })),
          }),
        },
      );

      const json: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const errObj =
          json && typeof json === 'object' && 'error' in json
            ? (
                json as {
                  error: {
                    code?: string;
                    extra?: unknown;
                    fields?: { field: string; message?: string }[];
                  };
                }
              ).error
            : null;
        const notAllowed = returnNotAllowedErrorSchema.safeParse(
          errObj?.extra && typeof errObj.extra === 'object'
            ? { code: errObj.code, ...(errObj.extra as Record<string, unknown>) }
            : null,
        );
        if (notAllowed.success) {
          setFormError(t(`errors.${notAllowed.data.reason}`));
          return;
        }
        const outOfStock = errObj?.fields?.some(
          (f) => f.message === 'errors.return.replace_out_of_stock',
        );
        if (outOfStock) {
          setFormError(t('errors.replace_out_of_stock'));
          return;
        }
        setFormError(t('errors.generic'));
        return;
      }

      const retNumber =
        json &&
        typeof json === 'object' &&
        'data' in json &&
        json.data &&
        typeof json.data === 'object' &&
        'returnNumber' in json.data
          ? String((json.data as { returnNumber: string }).returnNumber)
          : '';
      if (retNumber) {
        router.push(`/${locale}/account/returns/${encodeURIComponent(retNumber)}`);
      } else {
        router.push(`/${locale}/account/orders/${encodeURIComponent(orderNumber)}`);
      }
    } catch {
      setFormError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('errors.offline')
          : t('errors.generic'),
      );
    } finally {
      setSubmitting(false);
      submitLockRef.current = false;
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-h2 font-bold text-foreground">{t('formTitle')}</h1>
          <p className="text-body-sm text-muted-foreground">{t('formSubtitle', { orderNumber })}</p>
        </div>
        <Link
          href={`/${locale}/account/orders/${encodeURIComponent(orderNumber)}`}
          className="inline-flex min-h-11 items-center justify-center rounded-control border border-border bg-surface px-4 text-body-sm font-medium text-foreground hover:bg-muted"
        >
          <ArrowLeft className="mr-1.5 size-4" aria-hidden="true" />
          {t('backToOrder')}
        </Link>
      </div>

      {formError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-card border border-destructive/40 bg-destructive/10 p-4 text-body-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      ) : null}

      <div className="space-y-4">
        <h2 className="text-body font-semibold text-foreground">{t('selectItems')}</h2>
        {lines.map((line) => {
          const draft = drafts[line.id]!;
          const allowChangedMind = line.changedMindReturnable !== false;
          const isSellerFault =
            draft.reason !== '' && reasonKindFor(draft.reason) === 'seller_fault';

          return (
            <Surface key={line.id} variant="raised" className="p-4 sm:p-5 space-y-4">
              <div className="flex items-start gap-3">
                <input
                  id={`select-${line.id}`}
                  type="checkbox"
                  checked={draft.selected}
                  onChange={(e) => updateDraft(line.id, { selected: e.target.checked })}
                  className="mt-1 size-5 rounded border-border accent-primary"
                />
                <label htmlFor={`select-${line.id}`} className="flex-1 cursor-pointer space-y-0.5">
                  <span className="block text-body-sm font-semibold text-foreground">
                    {line.title}
                  </span>
                  <span className="block text-caption text-muted-foreground">
                    {formatMoney(line.unitPriceMinor, currency, locale)} · × {line.qty}
                  </span>
                  {!allowChangedMind ? (
                    <span className="block text-caption text-muted-foreground">
                      {t('nonReturnableHint')}
                    </span>
                  ) : null}
                </label>
              </div>

              {draft.selected ? (
                <div className="space-y-4 border-t border-border pt-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-body-sm font-medium text-foreground">
                      {t('qtyLabel')}
                    </span>
                    <div className="inline-flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 min-w-11 p-0"
                        aria-label={t('decreaseQty')}
                        disabled={draft.qty <= 1}
                        onClick={() => updateDraft(line.id, { qty: Math.max(1, draft.qty - 1) })}
                      >
                        <Minus className="size-4" aria-hidden="true" />
                      </Button>
                      <span className="min-w-8 text-center text-body-sm font-semibold tabular-nums">
                        {draft.qty}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 min-w-11 p-0"
                        aria-label={t('increaseQty')}
                        disabled={draft.qty >= line.qty}
                        onClick={() =>
                          updateDraft(line.id, { qty: Math.min(line.qty, draft.qty + 1) })
                        }
                      >
                        <Plus className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`reason-${line.id}`}
                      className="block text-body-sm font-medium text-foreground"
                    >
                      {t('reasonLabel')}
                    </label>
                    <select
                      id={`reason-${line.id}`}
                      value={draft.reason}
                      onChange={(e) => {
                        const parsed = returnReasonSchema.safeParse(e.target.value);
                        updateDraft(line.id, { reason: parsed.success ? parsed.data : '' });
                      }}
                      className="min-h-11 w-full rounded-control border border-border bg-surface px-3 text-body-sm text-foreground"
                    >
                      <option value="">{t('selectReason')}</option>
                      {SELLER_FAULT_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {t(`reasons.${r}`)}
                        </option>
                      ))}
                      {allowChangedMind
                        ? CHANGED_MIND_REASONS.map((r) => (
                            <option key={r} value={r}>
                              {t(`reasons.${r}`)}
                            </option>
                          ))
                        : null}
                    </select>
                    {fieldErrors[`reason:${line.id}`] ? (
                      <p className="text-caption text-destructive">
                        {fieldErrors[`reason:${line.id}`]}
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`note-${line.id}`}
                      className="block text-body-sm font-medium text-foreground"
                    >
                      {t('noteLabel')}
                    </label>
                    <textarea
                      id={`note-${line.id}`}
                      rows={2}
                      value={draft.note}
                      onChange={(e) => updateDraft(line.id, { note: e.target.value })}
                      placeholder={t('notePlaceholder')}
                      className="w-full rounded-control border border-border bg-surface px-3 py-2 text-body-sm text-foreground"
                    />
                    {fieldErrors[`note:${line.id}`] ? (
                      <p className="text-caption text-destructive">
                        {fieldErrors[`note:${line.id}`]}
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-body-sm font-medium text-foreground">
                        {t('photosLabel')}
                      </span>
                      <span className="text-caption text-muted-foreground">
                        {isSellerFault ? t('photosRequired') : t('photosOptional')}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border bg-surface px-3 py-2 text-body-sm font-medium text-foreground hover:bg-muted">
                        <Camera className="size-4" aria-hidden="true" />
                        <span>
                          {uploadingFor === line.id ? t('uploadingPhoto') : t('addPhoto')}
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          multiple
                          className="sr-only"
                          disabled={uploadingFor === line.id || draft.photos.length >= 5}
                          onChange={(e) => void handlePhotoUpload(line.id, e.target.files)}
                        />
                      </label>
                      {draft.photos.map((key, idx) => (
                        <div
                          key={key}
                          className="inline-flex items-center gap-1.5 rounded-control border border-border bg-muted/40 px-2.5 py-1 text-caption"
                        >
                          <span className="max-w-32 truncate">
                            {photoNames[key] ?? key.split('/').pop()}
                          </span>
                          <button
                            type="button"
                            aria-label={t('removePhoto')}
                            className="inline-flex min-h-11 min-w-11 items-center justify-center text-muted-foreground hover:text-destructive"
                            onClick={() =>
                              updateDraft(line.id, {
                                photos: draft.photos.filter((_, i) => i !== idx),
                              })
                            }
                          >
                            <Trash2 className="size-4" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                    {fieldErrors[`photos:${line.id}`] ? (
                      <p className="text-caption text-destructive">
                        {fieldErrors[`photos:${line.id}`]}
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </Surface>
          );
        })}
      </div>

      {allSelectedSellerFault ? (
        <Surface variant="raised" className="p-4 sm:p-5 space-y-3">
          <h2 className="text-body-sm font-semibold text-foreground">{t('resolutionLabel')}</h2>
          <div className="flex flex-wrap gap-3">
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border px-3 py-2 text-body-sm">
              <input
                type="radio"
                name="resolution"
                value="refund"
                checked={resolution === 'refund'}
                onChange={() => setResolution('refund')}
              />
              <span>{t('resolutionRefund')}</span>
            </label>
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border px-3 py-2 text-body-sm">
              <input
                type="radio"
                name="resolution"
                value="replace"
                checked={resolution === 'replace'}
                onChange={() => setResolution('replace')}
              />
              <span>{t('resolutionReplace')}</span>
            </label>
          </div>
        </Surface>
      ) : null}

      {resolution === 'refund' && (previewLoading || preview) ? (
        <Surface variant="raised" className="p-4 sm:p-5 space-y-2">
          <h2 className="text-body-sm font-semibold text-foreground">{t('previewTitle')}</h2>
          {previewLoading ? (
            <p className="text-caption text-muted-foreground">{t('previewLoading')}</p>
          ) : preview ? (
            <dl className="space-y-1.5 text-body-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">{t('previewItems')}</dt>
                <dd className="tabular-nums">
                  {formatMoney(preview.itemsMinor, currency, locale)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">{t('previewItemTax')}</dt>
                <dd className="tabular-nums">
                  {formatMoney(preview.itemTaxMinor, currency, locale)}
                </dd>
              </div>
              {preview.shippingMinor > 0 ? (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{t('previewShipping')}</dt>
                  <dd className="tabular-nums">
                    {formatMoney(preview.shippingMinor, currency, locale)}
                  </dd>
                </div>
              ) : null}
              {preview.shippingTaxMinor > 0 ? (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{t('previewShippingTax')}</dt>
                  <dd className="tabular-nums">
                    {formatMoney(preview.shippingTaxMinor, currency, locale)}
                  </dd>
                </div>
              ) : null}
              {preview.pickupFeeMinor > 0 ? (
                <div className="flex justify-between text-destructive">
                  <dt>{t('previewPickupFee')}</dt>
                  <dd className="tabular-nums">
                    -{formatMoney(preview.pickupFeeMinor, currency, locale)}
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between border-t border-border pt-2 font-semibold">
                <dt>{t('previewTotal')}</dt>
                <dd className="tabular-nums">
                  {formatMoney(preview.totalMinor, currency, locale)}
                </dd>
              </div>
            </dl>
          ) : null}
        </Surface>
      ) : null}

      <div className="flex justify-end">
        <Button type="submit" disabled={submitting} loading={submitting} className="min-h-11 px-6">
          {submitting ? t('submitting') : t('submit')}
        </Button>
      </div>
    </form>
  );
}

export function ReturnRequestLoader({
  locale,
  orderNumber,
  subOrderId,
}: {
  locale: string;
  orderNumber: string;
  subOrderId: string;
}) {
  const t = useTranslations('orders.returns');
  const [order, setOrder] = useState<{
    orderNumber: string;
    currency: string;
    lines: OrderLineView[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchOrder(orderNumber);
      const sub = data?.subOrders.find((s) => s.id === subOrderId);
      if (!data || !sub) {
        setError(t('errors.notFound'));
        return;
      }
      const lines = arrivedLines(sub);
      if (lines.length === 0) {
        setError(t('errors.not_delivered'));
        return;
      }
      setOrder({
        orderNumber: data.orderNumber,
        currency: data.currency,
        lines,
      });
    } catch {
      setError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('errors.offline')
          : t('errors.loadFailed'),
      );
    } finally {
      setLoading(false);
    }
  }, [orderNumber, subOrderId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-56 animate-pulse rounded bg-muted" />
        <div className="h-44 animate-pulse rounded-card bg-muted" />
      </div>
    );
  }

  if (error || !order) {
    return (
      <Surface variant="raised" className="p-6 space-y-3">
        <p className="text-body-sm text-destructive">{error ?? t('errors.notFound')}</p>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </Surface>
    );
  }

  return (
    <ReturnRequestForm
      locale={locale}
      orderNumber={order.orderNumber}
      subOrderId={subOrderId}
      currency={order.currency}
      lines={order.lines}
    />
  );
}
