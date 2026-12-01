import { getTranslations } from 'next-intl/server';
import { Layers } from 'lucide-react';
import type { PublicVolumePrice } from '@shopnetic/contracts';
import { bpsToPercent } from '@/features/cart/volume-percent';

/**
 * C5 (plan/34 VP9): "Buy more, save more: 3+ · 5% off, 5+ · 10% off" for the buy-box seller.
 * Server component: indexable text, no client JS.
 */
export async function VolumePriceTable({ rule }: { rule: PublicVolumePrice | null }) {
  if (!rule || rule.steps.length === 0) return null;
  const t = await getTranslations('cart.volume');
  return (
    <section
      aria-label={t('tableTitle')}
      className="rounded-control border border-border bg-muted/40 px-3 py-2"
    >
      <p className="flex items-center gap-2 text-caption font-semibold text-foreground">
        <Layers className="size-4 shrink-0 text-primary" aria-hidden />
        {t('tableTitle')}
      </p>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground">
        {rule.steps.map((s) => (
          <li key={s.minQty}>
            {t('tableStep', { qty: s.minQty, percent: bpsToPercent(s.percentBps) })}
          </li>
        ))}
      </ul>
    </section>
  );
}
