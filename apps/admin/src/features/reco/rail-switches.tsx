'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { AdminRecoRailSetting, RecoRail } from '@shopnetic/contracts';
import { Spinner, Switch, notify } from '@shopnetic/ui';
import { ScrollLoadError, ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { dateTime } from '@/features/campaigns/campaign-display';
import { useOnline } from '@/hooks/use-online';
import { getRecoSettings, setRecoRail } from './api';
import { recoErrorKey } from './errors';

/**
 * plan/52 RC-T38: one switch per rail. A switch sends the version it was read with; someone else's
 * change since → "changed by someone else" and the list reloads (E4). Read-only without
 * `reco:manage`; off while offline.
 */
export function RailSwitches({ locale, canManage }: { locale: string; canManage: boolean }) {
  const t = useTranslations('suggestions');
  const online = useOnline();
  const [rows, setRows] = useState<AdminRecoRailSetting[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<RecoRail | null>(null);
  const working = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setRows((await getRecoSettings()).rails);
    } catch (err) {
      setLoadError(recoErrorKey(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (row: AdminRecoRailSetting, enabled: boolean): Promise<void> => {
    if (working.current) return;
    working.current = true;
    setSaving(row.rail);
    try {
      const saved = await setRecoRail(row.rail, { enabled, expectedUpdatedAt: row.updatedAt });
      setRows((prev) => prev?.map((r) => (r.rail === saved.rail ? saved : r)) ?? null);
      notify.saved(
        t(enabled ? 'rails.turnedOn' : 'rails.turnedOff', { name: t(`rail.${row.rail}.name`) }),
      );
    } catch (err) {
      const key = recoErrorKey(err);
      notify.error(t(`errors.${key}`));
      if (key === 'stale') void load();
    } finally {
      working.current = false;
      setSaving(null);
    }
  };

  return (
    <section aria-labelledby="reco-rails-title" className="space-y-3">
      <div>
        <h2 id="reco-rails-title" className="text-lg font-semibold">
          {t('rails.title')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {canManage ? t('rails.intro') : t('rails.readOnly')}
        </p>
      </div>
      {!online && canManage && (
        <p role="status" className="text-sm text-destructive">
          {t('errors.offline')}
        </p>
      )}
      {rows === null && loadError === null ? (
        <ScrollLoadSkeleton />
      ) : rows === null ? (
        <ScrollLoadError
          onRetry={() => void load()}
          message={loadError === 'offline' ? t('errors.offline') : undefined}
        />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {rows.map((row) => {
            const id = `reco-rail-${row.rail}`;
            return (
              <li key={row.rail} className="flex items-start justify-between gap-4 p-3">
                <div className="min-w-0">
                  <label htmlFor={id} className="text-sm font-medium">
                    {t(`rail.${row.rail}.name`)}
                  </label>
                  <p className="text-xs text-muted-foreground">{t(`rail.${row.rail}.where`)}</p>
                  {row.updatedByName && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {t('rails.changedBy', {
                        name: row.updatedByName,
                        when: dateTime(row.updatedAt, locale),
                      })}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {saving === row.rail && <Spinner className="h-3.5 w-3.5" />}
                  <Switch
                    id={id}
                    aria-label={t(`rail.${row.rail}.name`)}
                    checked={row.enabled}
                    disabled={!canManage || !online || saving !== null}
                    onCheckedChange={(v) => void toggle(row, v)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
