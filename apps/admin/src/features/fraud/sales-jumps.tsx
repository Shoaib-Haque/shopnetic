'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  FRAUD_JUMP_FACTOR,
  FRAUD_JUMP_MIN_MINOR,
  formatMoney,
  type AdminFraudSalesJump,
} from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';
import { getSalesJumps } from './api';

/** plan/55 FR-Q1: a note only. Nothing is stopped; payouts are held by hand on the seller page. */
export function SalesJumps({ locale, root }: { locale: string; root: string }) {
  const t = useTranslations('fraud');
  const [shops, setShops] = useState<AdminFraudSalesJump[]>([]);
  const [hasFailed, setHasFailed] = useState(false);
  const load = useCallback(async () => {
    setHasFailed(false);
    try {
      setShops((await getSalesJumps()).shops);
    } catch {
      setHasFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (hasFailed) {
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {t('jumps.failed')}
        <Button size="sm" variant="outline" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </p>
    );
  }
  if (shops.length === 0) return null;
  return (
    <section aria-labelledby="sales-jumps" className="space-y-2 rounded-xl border bg-card p-4">
      <h2 id="sales-jumps" className="text-sm font-semibold">
        {t('jumps.title')}
      </h2>
      <p className="text-xs text-muted-foreground">
        {t('jumps.intro', {
          factor: FRAUD_JUMP_FACTOR,
          min: formatMoney(FRAUD_JUMP_MIN_MINOR, 'USD', locale),
        })}
      </p>
      <ul className="space-y-1 text-sm">
        {shops.map((s) => (
          <li key={s.sellerId}>
            <Link
              href={`${root}/sellers?target=${s.sellerId}`}
              className="font-medium hover:underline"
            >
              {s.name}
            </Link>{' '}
            <span className="text-muted-foreground">
              {t('jumps.numbers', {
                week: formatMoney(s.weekMinor, 'USD', locale),
                average: formatMoney(s.averageWeekMinor, 'USD', locale),
              })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
