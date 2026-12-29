'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  formatMoney,
  sellerReturnListItemSchema,
  sellerReturnViewSchema,
  type ReturnInspection,
  type SellerReturnListItem,
  type SellerReturnView,
  uploadUrlResponseSchema,
} from '@shopnetic/contracts';
import { Button, LoadMoreButton, notify, useLoadMore } from '@shopnetic/ui';
import { z } from 'zod';
import { ReturnCarrierPanel } from './return-carrier-panel';

const listEnvelopeSchema = z.object({
  data: z.array(sellerReturnListItemSchema),
  meta: z.object({ nextCursor: z.string().nullable() }).optional(),
});

type SellerTab = 'coming' | 'to_inspect' | 'decided' | 'all';

interface InspectDraft {
  inspection: ReturnInspection | '';
  note: string;
  photos: string[];
}

/** The API answers `{ uploadUrl, fileKey, publicUrl }` (storage service). */
const uploadResponseSchema = z.object({
  data: uploadUrlResponseSchema.pick({ uploadUrl: true, fileKey: true }),
});

export function SellerReturnsView({
  locale,
  openReturn,
}: {
  locale: string;
  /** A return number from the URL: its detail opens by itself. */
  openReturn?: string;
}) {
  const t = useTranslations('returns');
  const label = (group: 'reasons' | 'statuses' | 'inspections', key: string) =>
    t.has(`${group}.${key}`) ? t(`${group}.${key}`) : key;
  const [tab, setTab] = useState<SellerTab>('coming');
  const [items, setItems] = useState<SellerReturnListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<SellerReturnView | null>(null);
  const [drafts, setDrafts] = useState<Record<string, InspectDraft>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);
  // The seller's own file name per stored key, for the photo chips (the key carries a stored prefix).
  const [photoNames, setPhotoNames] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const saveLockRef = useRef(false);

  const fetchPage = useCallback(
    async (cursor?: string) => {
      const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const res = await fetch(`/api/seller/returns?tab=${tab}${after}`);
      if (!res.ok) throw new Error('returns list failed');
      const page = listEnvelopeSchema.parse(await res.json());
      return { rows: page.data, nextCursor: page.meta?.nextCursor ?? null };
    },
    [tab],
  );
  const pages = useLoadMore(
    async (cursor) => {
      const { rows, nextCursor } = await fetchPage(cursor);
      return { nextCursor, append: () => setItems((prev) => [...prev, ...rows]) };
    },
    () => notify.error(t(navigator.onLine ? 'loadFailed' : 'offline'), 5000),
  );
  const { begin, setCursor } = pages;

  const load = useCallback(async () => {
    const isCurrent = begin();
    setLoading(true);
    setError(null);
    try {
      const page = await fetchPage();
      if (!isCurrent()) return;
      setItems(page.rows);
      setCursor(page.nextCursor);
    } catch {
      if (!isCurrent()) return;
      setError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('offline')
          : t('loadFailed'),
      );
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [fetchPage, begin, setCursor, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const initDrafts = (view: SellerReturnView) => {
    const next: Record<string, InspectDraft> = {};
    for (const l of view.lines) {
      next[l.id] = {
        inspection: l.inspection ?? '',
        note: l.inspectionNote ?? '',
        photos: l.inspectionPhotos ?? [],
      };
    }
    setDrafts(next);
    setFieldErrors({});
    setFormError(null);
  };

  const openDetail = async (returnNumber: string) => {
    try {
      const res = await fetch(`/api/seller/returns/${encodeURIComponent(returnNumber)}`);
      if (!res.ok) {
        setError(t('loadFailed'));
        return;
      }
      const json = (await res.json()) as { data: unknown };
      const parsed = sellerReturnViewSchema.safeParse(json.data);
      if (parsed.success) {
        setDetail(parsed.data);
        initDrafts(parsed.data);
      } else {
        setError(t('loadFailed'));
      }
    } catch {
      setError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('offline')
          : t('loadFailed'),
      );
    }
  };

  // A link from Messages (`?return=RT-…`) opens that return once.
  const openDetailRef = useRef(openDetail);
  const openedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!openReturn || openedRef.current === openReturn) return;
    openedRef.current = openReturn;
    void openDetailRef.current(openReturn);
  }, [openReturn]);

  // The detail is below the list: bring it into view when another return is opened.
  const detailRef = useRef<HTMLDivElement>(null);
  const detailId = detail?.id;
  useEffect(() => {
    const box = detailRef.current;
    if (detailId && box?.scrollIntoView) box.scrollIntoView({ block: 'start' });
  }, [detailId]);

  const updateDraft = (lineId: string, patch: Partial<InspectDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [lineId]: { ...(prev[lineId] ?? { inspection: '', note: '', photos: [] }), ...patch },
    }));
  };

  const handlePhotoUpload = async (lineId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    const current = drafts[lineId] ?? { inspection: '', note: '', photos: [] };
    if (current.photos.length + files.length > 5) {
      setFieldErrors((prev) => ({
        ...prev,
        [`photos:${lineId}`]: t('inspection.errors.maxPhotos'),
      }));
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
        const res = await fetch('/api/seller/returns/upload-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name || 'inspection-photo.jpg',
            contentType: file.type || 'image/jpeg',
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
      setFieldErrors((prev) => ({
        ...prev,
        [`photos:${lineId}`]: t('inspection.errors.photoUploadFailed'),
      }));
    } finally {
      setUploadingFor(null);
    }
  };

  const handleSaveInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || saveLockRef.current) return;
    setFormError(null);
    const errs: Record<string, string> = {};

    for (const line of detail.lines) {
      const d = drafts[line.id];
      if (!d || !d.inspection) {
        errs[`decision:${line.id}`] = t('inspection.errors.decisionRequired');
        continue;
      }
      if (d.inspection === 'rejected') {
        if (!d.note.trim()) {
          errs[`note:${line.id}`] = t('inspection.errors.noteRequired');
        } else if (d.note.trim().length > 500) {
          errs[`note:${line.id}`] = t('inspection.errors.noteTooLong');
        }
        if (d.photos.length < 1) {
          errs[`photos:${line.id}`] = t('inspection.errors.photosRequired');
        }
      }
    }

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setFormError(t('inspection.errors.offline'));
      return;
    }

    saveLockRef.current = true;
    setSaving(true);
    try {
      const res = await fetch(
        `/api/seller/returns/${encodeURIComponent(detail.returnNumber)}/inspect`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedUpdatedAt: detail.updatedAt,
            lines: detail.lines.map((line) => {
              const d = drafts[line.id]!;
              return {
                returnLineId: line.id,
                inspection: d.inspection,
                note: d.inspection === 'rejected' ? d.note.trim() : null,
                photos: d.inspection === 'rejected' ? d.photos : [],
              };
            }),
          }),
        },
      );

      if (res.status === 409) {
        setFormError(t('inspection.errors.conflict'));
        return;
      }
      if (!res.ok) {
        setFormError(t('inspection.errors.generic'));
        return;
      }
      const json = (await res.json()) as { data: unknown };
      const parsed = sellerReturnViewSchema.safeParse(json.data);
      if (parsed.success) {
        const updated = parsed.data;
        setDetail(updated);
        initDrafts(updated);
        setItems((prev) =>
          tab === 'to_inspect'
            ? prev.filter((row) => row.returnNumber !== updated.returnNumber)
            : prev.map((row) =>
                row.returnNumber === updated.returnNumber
                  ? {
                      ...row,
                      status: updated.status,
                      rejectedLinesCount: updated.rejectedLinesCount,
                      updatedAt: updated.updatedAt,
                    }
                  : row,
              ),
        );
      }
    } catch {
      setFormError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('inspection.errors.offline')
          : t('inspection.errors.generic'),
      );
    } finally {
      setSaving(false);
      saveLockRef.current = false;
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="flex flex-wrap gap-2 border-b pb-2">
        {(
          [
            ['coming', t('tabs.coming')],
            ['to_inspect', t('tabs.toInspect')],
            ['decided', t('tabs.decided')],
            ['all', t('tabs.all')],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            type="button"
            variant={tab === key ? 'primary' : 'outline'}
            onClick={() => {
              setTab(key);
              setDetail(null);
            }}
            className="min-h-11"
          >
            {label}
          </Button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-2">
          <div className="h-12 animate-pulse rounded bg-muted" />
          <div className="h-12 animate-pulse rounded bg-muted" />
        </div>
      ) : error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 space-y-2">
          <p className="text-sm text-destructive">{error}</p>
          <Button type="button" variant="outline" onClick={() => void load()} className="min-h-11">
            {t('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          {t('empty')}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">{t('columns.returnNumber')}</th>
                <th className="px-4 py-3">{t('columns.orderNumber')}</th>
                <th className="px-4 py-3">{t('columns.item')}</th>
                <th className="px-4 py-3">{t('columns.reason')}</th>
                <th className="px-4 py-3">{t('columns.status')}</th>
                <th className="px-4 py-3">{t('columns.createdAt')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((row) => (
                <tr
                  key={row.id}
                  onClick={() => void openDetail(row.returnNumber)}
                  className="cursor-pointer hover:bg-muted/30"
                >
                  <td className="px-4 py-3 font-mono font-medium">{row.returnNumber}</td>
                  <td className="px-4 py-3 font-mono">{row.orderNumber}</td>
                  <td className="px-4 py-3">
                    {row.firstItemTitle} ({row.itemCount})
                  </td>
                  <td className="px-4 py-3">{label('reasons', row.firstReason)}</td>
                  <td className="px-4 py-3 space-x-1">
                    <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
                      {label('statuses', row.status)}
                    </span>
                    {row.rejectedLinesCount && row.rejectedLinesCount > 0 ? (
                      <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                        {t('partlyRejected', { count: row.rejectedLinesCount })}
                      </span>
                    ) : null}
                    {row.status === 'received' && row.sellerDeadlineAt ? (
                      <span className="block text-xs text-muted-foreground mt-1">
                        {t('inspectBy', {
                          date: new Date(row.sellerDeadlineAt).toLocaleString(locale),
                        })}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {new Date(row.createdAt).toLocaleDateString(locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {loading || error ? null : <LoadMoreButton pages={pages} label={t('loadMore')} />}

      {detail ? (
        <div ref={detailRef} className="scroll-mt-20 rounded-xl border bg-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">
                {t('detailTitle', { number: detail.returnNumber })}
              </h2>
              {detail.status === 'received' && detail.sellerDeadlineAt ? (
                <p className="text-xs text-muted-foreground">
                  {t('inspectBy', {
                    date: new Date(detail.sellerDeadlineAt).toLocaleString(locale),
                  })}
                </p>
              ) : null}
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDetail(null)}
              className="min-h-11"
            >
              {t('close')}
            </Button>
          </div>

          <ReturnCarrierPanel
            key={detail.id}
            detail={detail}
            locale={locale}
            onChanged={(next) => {
              // An answer for a return that was closed or changed meanwhile is dropped.
              setDetail((cur) => (cur?.id === next.id ? next : cur));
              setItems((prev) =>
                prev.map((row) =>
                  row.id === next.id
                    ? { ...row, status: next.status, updatedAt: next.updatedAt }
                    : row,
                ),
              );
            }}
          />

          {detail.status === 'received' ? (
            <form onSubmit={(e) => void handleSaveInspection(e)} className="space-y-4">
              <h3 className="text-sm font-semibold">{t('inspection.title')}</h3>
              {formError ? (
                <p role="alert" className="text-sm text-destructive">
                  {formError}
                </p>
              ) : null}
              <ul className="space-y-3">
                {detail.lines.map((l) => {
                  const d = drafts[l.id] ?? { inspection: '', note: '', photos: [] };
                  return (
                    <li key={l.id} className="rounded border p-4 space-y-3 text-sm">
                      <div className="flex justify-between font-medium">
                        <span>
                          {l.title} × {l.qty}
                        </span>
                        <span className="text-muted-foreground">{label('reasons', l.reason)}</span>
                      </div>
                      {l.note ? <p className="text-xs text-muted-foreground">{l.note}</p> : null}
                      {l.photos.length > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {t('photos')}: {l.photos.length}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap gap-3">
                        {(
                          [
                            ['resellable', t('inspection.resellable')],
                            ['damaged', t('inspection.damaged')],
                            ['rejected', t('inspection.rejected')],
                          ] as const
                        ).map(([val, label]) => (
                          <label
                            key={val}
                            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded border px-3 py-2 text-xs font-medium"
                          >
                            <input
                              type="radio"
                              name={`inspect-${l.id}`}
                              value={val}
                              checked={d.inspection === val}
                              onChange={() => updateDraft(l.id, { inspection: val })}
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                      {fieldErrors[`decision:${l.id}`] ? (
                        <p className="text-xs text-destructive">
                          {fieldErrors[`decision:${l.id}`]}
                        </p>
                      ) : null}

                      {d.inspection === 'rejected' ? (
                        <div className="space-y-3 border-t pt-3">
                          <div className="space-y-1">
                            <label
                              htmlFor={`reject-note-${l.id}`}
                              className="block text-xs font-medium"
                            >
                              {t('inspection.noteLabel')}
                            </label>
                            <textarea
                              id={`reject-note-${l.id}`}
                              rows={2}
                              value={d.note}
                              onChange={(e) => updateDraft(l.id, { note: e.target.value })}
                              placeholder={t('inspection.notePlaceholder')}
                              className="w-full rounded border bg-background px-3 py-2 text-xs"
                            />
                            {fieldErrors[`note:${l.id}`] ? (
                              <p className="text-xs text-destructive">
                                {fieldErrors[`note:${l.id}`]}
                              </p>
                            ) : null}
                          </div>

                          <div className="space-y-2">
                            <p className="text-xs font-medium">{t('inspection.photosLabel')}</p>
                            <div className="flex flex-wrap items-center gap-2">
                              <label className="inline-flex min-h-11 cursor-pointer items-center rounded border px-3 py-2 text-xs font-medium hover:bg-muted">
                                <span>
                                  {uploadingFor === l.id
                                    ? t('inspection.uploadingPhoto')
                                    : t('inspection.addPhoto')}
                                </span>
                                <input
                                  type="file"
                                  accept="image/jpeg,image/png,image/webp"
                                  multiple
                                  className="sr-only"
                                  disabled={uploadingFor === l.id || d.photos.length >= 5}
                                  onChange={(e) => void handlePhotoUpload(l.id, e.target.files)}
                                />
                              </label>
                              {d.photos.map((key, idx) => (
                                <span
                                  key={key}
                                  className="inline-flex items-center gap-1 rounded border bg-muted/40 px-2 py-1 text-xs"
                                >
                                  <span className="max-w-28 truncate">
                                    {photoNames[key] ?? key.split('/').pop()}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={t('inspection.removePhoto')}
                                    className="inline-flex min-h-11 min-w-11 items-center justify-center text-muted-foreground hover:text-destructive"
                                    onClick={() =>
                                      updateDraft(l.id, {
                                        photos: d.photos.filter((_, i) => i !== idx),
                                      })
                                    }
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                            {fieldErrors[`photos:${l.id}`] ? (
                              <p className="text-xs text-destructive">
                                {fieldErrors[`photos:${l.id}`]}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <div className="flex justify-end">
                <Button type="submit" disabled={saving} loading={saving} className="min-h-11">
                  {saving ? t('inspection.saving') : t('inspection.save')}
                </Button>
              </div>
            </form>
          ) : (
            <ul className="space-y-2 text-sm">
              {detail.lines.map((l) => (
                <li key={l.id} className="rounded border p-3 space-y-1">
                  <div className="flex justify-between font-medium">
                    <span>
                      {l.title} × {l.qty}
                    </span>
                    <span>
                      {l.inspection
                        ? label('inspections', l.inspection)
                        : label('reasons', l.reason)}
                    </span>
                  </div>
                  {l.note ? <p className="text-xs text-muted-foreground">{l.note}</p> : null}
                  {l.inspectionNote ? (
                    <p className="text-xs text-muted-foreground">{l.inspectionNote}</p>
                  ) : null}
                  {l.photos.length > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {t('photos')}: {l.photos.length}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {detail.refund ? (
            <p className="text-sm text-muted-foreground" data-testid="seller-return-refund">
              {t(`refundState.${detail.refund.status}`, {
                amount: formatMoney(detail.refund.amountMinor, 'USD', locale),
              })}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
