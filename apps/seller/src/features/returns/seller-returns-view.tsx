'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  sellerReturnListItemSchema,
  sellerReturnViewSchema,
  type SellerReturnListItem,
  type SellerReturnView,
} from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';
import { z } from 'zod';

const listEnvelopeSchema = z.object({
  data: z.array(sellerReturnListItemSchema),
  meta: z.object({ nextCursor: z.string().nullable() }).optional(),
});

export function SellerReturnsView({ locale }: { locale: string }) {
  const t = useTranslations('returns');
  const [tab, setTab] = useState<'coming' | 'all'>('coming');
  const [items, setItems] = useState<SellerReturnListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<SellerReturnView | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/seller/v1/returns?tab=${tab}`);
      if (!res.ok) {
        setError(t('loadFailed'));
        return;
      }
      const json: unknown = await res.json();
      const parsed = listEnvelopeSchema.safeParse(json);
      if (!parsed.success) {
        setError(t('loadFailed'));
        return;
      }
      setItems(parsed.data.data);
    } catch {
      setError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('offline')
          : t('loadFailed'),
      );
    } finally {
      setLoading(false);
    }
  }, [tab, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (returnNumber: string) => {
    try {
      const res = await fetch(`/api/seller/v1/returns/${encodeURIComponent(returnNumber)}`);
      if (!res.ok) {
        setError(t('loadFailed'));
        return;
      }
      const json = (await res.json()) as { data: unknown };
      const parsed = sellerReturnViewSchema.safeParse(json.data);
      if (parsed.success) {
        setDetail(parsed.data);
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="flex gap-2 border-b pb-2">
        <Button
          type="button"
          variant={tab === 'coming' ? 'primary' : 'outline'}
          onClick={() => setTab('coming')}
          className="min-h-11"
        >
          {t('tabs.coming')}
        </Button>
        <Button
          type="button"
          variant={tab === 'all' ? 'primary' : 'outline'}
          onClick={() => setTab('all')}
          className="min-h-11"
        >
          {t('tabs.all')}
        </Button>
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
                  <td className="px-4 py-3">{row.firstReason}</td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
                      {row.status}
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
                  <span>{l.reason}</span>
                </div>
                {l.note ? <p className="text-xs text-muted-foreground">{l.note}</p> : null}
                {l.photos.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t('photos')}: {l.photos.length}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
