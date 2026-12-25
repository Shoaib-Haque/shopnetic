'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { SellerTeamActivity } from '@shopnetic/contracts';
import { Button, Skeleton } from '@shopnetic/ui';
import { LocalTime } from '@/features/orders/local-time';
import { fetchTeamActivity, teamErrorKey, type TeamErrorKey } from './team-api';
import { actionLabelKey } from './team-labels';

/** What the owner and the members did in the shop (SD-T43). `version` changes = read again. */
export function TeamActivity({ locale, version }: { locale: string; version: number }) {
  const t = useTranslations('team');
  const [items, setItems] = useState<SellerTeamActivity[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<TeamErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const requestNo = useRef(0);

  const load = useCallback(async (from: string | null) => {
    const no = ++requestNo.current;
    setBusy(true);
    setError(null);
    try {
      const page = await fetchTeamActivity(from);
      if (no !== requestNo.current) return;
      setItems((prev) => (from && prev ? [...prev, ...page.items] : page.items));
      setCursor(page.nextCursor);
    } catch (err: unknown) {
      if (no === requestNo.current) setError(teamErrorKey(err));
    } finally {
      if (no === requestNo.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load(null);
  }, [load, version]);

  return (
    <section aria-labelledby="team-activity" className="space-y-3">
      <div>
        <h2 id="team-activity" className="text-lg font-semibold">
          {t('activity.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('activity.hint')}</p>
      </div>

      {items === null && !error ? (
        <div role="status" aria-label={t('loading')} className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 w-full rounded-lg" />
          ))}
        </div>
      ) : null}

      {items !== null && items.length === 0 && cursor === null && !error ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {t('activity.empty')}
        </p>
      ) : null}

      {items !== null && items.length > 0 ? (
        <ul
          className="divide-y divide-border rounded-lg border border-border bg-card"
          data-testid="team-activity-list"
        >
          {items.map((row) => {
            const label = actionLabelKey(row.action);
            return (
              <li
                key={row.id}
                className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    {t.has(label) ? t(label) : t('activity.other')}
                    {row.targetType === 'sub_order' && row.targetId ? (
                      <>
                        {' · '}
                        <Link
                          href={`/${locale}/orders/${row.targetId}`}
                          className="font-normal text-primary underline underline-offset-2"
                        >
                          {t('activity.viewOrder')}
                        </Link>
                      </>
                    ) : null}
                  </p>
                  <p className="break-all text-xs text-muted-foreground">
                    {row.isOwner
                      ? t('activity.byOwner', { email: row.actorEmail })
                      : row.actorEmail}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  <LocalTime iso={row.createdAt} locale={locale} />
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="space-y-3 rounded-lg border border-border p-4 text-center text-sm"
        >
          <p className="text-destructive">{t(`errors.${error}`)}</p>
          <Button
            variant="outline"
            className="min-h-11"
            loading={busy}
            disabled={busy}
            onClick={() => void load(items === null ? null : cursor)}
          >
            {t('retry')}
          </Button>
        </div>
      ) : cursor !== null && items !== null ? (
        <div className="text-center">
          <Button
            variant="outline"
            className="min-h-11"
            loading={busy}
            disabled={busy}
            onClick={() => void load(cursor)}
          >
            {t('activity.loadMore')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
