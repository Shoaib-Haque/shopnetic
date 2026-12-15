'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { BlockedBuyerItem } from '@shopnetic/contracts';
import { Button, Spinner, Surface, notify } from '@shopnetic/ui';
import { listBlockedBuyers, unblockBuyer } from './messaging-api';

export function BlockedBuyersPanel() {
  const t = useTranslations('messaging.blocks');
  const [items, setItems] = useState<BlockedBuyerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await listBlockedBuyers();
      setItems(res.items);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleUnblock(buyerAccountId: string) {
    if (unblockingId) return;
    setUnblockingId(buyerAccountId);
    try {
      await unblockBuyer(buyerAccountId);
      setItems((prev) => prev.filter((item) => item.buyerAccountId !== buyerAccountId));
      notify.saved(t('unblocked'));
    } catch {
      notify.error(t('unblockError'));
    } finally {
      setUnblockingId(null);
    }
  }

  return (
    <Surface variant="raised" className="space-y-3 p-5" data-testid="blocked-buyers-panel">
      <div>
        <h2 className="text-base font-semibold text-foreground">{t('title')}</h2>
        <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
      </div>

      {loading ? (
        <div className="h-12 animate-pulse rounded bg-muted" />
      ) : error ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-destructive">{t('loadError')}</p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-border rounded border border-border">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 p-3">
              <span className="text-sm font-medium text-foreground">{item.buyerName}</span>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={unblockingId !== null}
                onClick={() => void handleUnblock(item.buyerAccountId)}
              >
                {unblockingId === item.buyerAccountId ? (
                  <Spinner className="mr-1.5 h-4 w-4" />
                ) : null}
                {t('unblock')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Surface>
  );
}
