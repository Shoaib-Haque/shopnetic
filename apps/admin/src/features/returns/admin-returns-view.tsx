'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  adminReturnListItemSchema,
  adminReturnViewSchema,
  returnStatusSchema,
  type AdminReturnListItem,
  type AdminReturnView,
} from '@shopnetic/contracts';
import { Button, Input } from '@shopnetic/ui';
import { adminApi, AdminApiError } from '@/features/admin-api/client';
import { z } from 'zod';

const listEnvelopeSchema = z.object({
  data: z.array(adminReturnListItemSchema),
  meta: z.object({ nextCursor: z.string().nullable() }).optional(),
});

export function AdminReturnsView({ locale }: { locale: string }) {
  const t = useTranslations('orders.returns');
  const label = (group: 'reasons' | 'statuses' | 'inspections' | 'attemptReasons', key: string) =>
    t.has(`${group}.${key}`) ? t(`${group}.${key}`) : key;
  const [status, setStatus] = useState<string>('');
  const [reasonKind, setReasonKind] = useState<string>('');
  const [sellerId, setSellerId] = useState<string>('');
  const [items, setItems] = useState<AdminReturnListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminReturnView | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (reasonKind) params.set('reasonKind', reasonKind);
      if (sellerId.trim()) params.set('sellerId', sellerId.trim());
      const raw = await adminApi<unknown>(`/returns?${params}`, { raw: true });
      const parsed = listEnvelopeSchema.safeParse(raw);
      if (!parsed.success) {
        setError(t('loadFailed'));
        return;
      }
      setItems(parsed.data.data);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 0) {
        setError(t('offline'));
      } else {
        setError(t('loadFailed'));
      }
    } finally {
      setLoading(false);
    }
  }, [status, reasonKind, sellerId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (returnNumber: string) => {
    try {
      const raw = await adminApi<unknown>(`/returns/${encodeURIComponent(returnNumber)}`);
      const parsed = adminReturnViewSchema.safeParse(raw);
      if (parsed.success) {
        setDetail(parsed.data);
      } else {
        setError(t('loadFailed'));
      }
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 0) {
        setError(t('offline'));
      } else {
        setError(t('loadFailed'));
      }
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="flex flex-wrap gap-3">
        <select
          aria-label={t('filters.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-10 rounded-md border bg-background px-3 text-sm"
        >
          <option value="">{t('filters.allStatuses')}</option>
          {returnStatusSchema.options.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          aria-label={t('filters.reasonKind')}
          value={reasonKind}
          onChange={(e) => setReasonKind(e.target.value)}
          className="h-10 rounded-md border bg-background px-3 text-sm"
        >
          <option value="">{t('filters.allReasons')}</option>
          <option value="seller_fault">{t('filters.sellerFault')}</option>
          <option value="changed_mind">{t('filters.changedMind')}</option>
        </select>

        <Input
          aria-label={t('filters.sellerId')}
          value={sellerId}
          onChange={(e) => setSellerId(e.target.value)}
          placeholder={t('filters.sellerIdPlaceholder')}
          className="w-64"
        />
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
                <th className="px-4 py-3">{t('columns.seller')}</th>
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
                  <td className="px-4 py-3">{row.sellerName}</td>
                  <td className="px-4 py-3">
                    {row.firstItemTitle} ({row.itemCount})
                  </td>
                  <td className="px-4 py-3">{label('reasons', row.firstReason)}</td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
                      {label('statuses', row.status)}
                    </span>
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

      {detail ? (
        <div className="rounded-xl border bg-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">
              {t('detailTitle', { number: detail.returnNumber })}
            </h2>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDetail(null)}
              className="min-h-11"
            >
              {t('close')}
            </Button>
          </div>
          <ul className="space-y-2 text-sm">
            {detail.lines.map((l) => (
              <li key={l.id} className="rounded border p-3 space-y-1">
                <div className="flex justify-between font-medium">
                  <span>
                    {l.title} × {l.qty}
                  </span>
                  <span>{label('reasons', l.reason)}</span>
                </div>
                {l.note ? <p className="text-xs text-muted-foreground">{l.note}</p> : null}
                {l.photos.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t('photos')}: {l.photos.length}
                  </p>
                ) : null}
                {l.inspection ? (
                  <div className="rounded bg-muted/40 p-2 text-xs space-y-0.5">
                    <p className="font-medium">
                      {t('inspectionResult', { result: label('inspections', l.inspection) })}
                    </p>
                    {l.inspectionNote ? (
                      <p className="text-muted-foreground">{l.inspectionNote}</p>
                    ) : null}
                    {l.inspectionPhotos.length > 0 ? (
                      <p className="text-muted-foreground">
                        {t('inspectionPhotos')}: {l.inspectionPhotos.length}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {detail.attempts && detail.attempts.length > 0 ? (
            <div className="space-y-1 text-xs">
              <h3 className="font-semibold">{t('attempts')}</h3>
              <ul className="space-y-1 text-muted-foreground">
                {detail.attempts.map((a) => (
                  <li key={a.id}>
                    #{a.attemptNo} — {label('attemptReasons', a.reason)}
                    {a.note ? ` (${a.note})` : ''} ({new Date(a.createdAt).toLocaleString(locale)})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
