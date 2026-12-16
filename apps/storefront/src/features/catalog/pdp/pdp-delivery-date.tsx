'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  deliverByDate,
  deliveryEstimateSchema,
  formatDeliverBy,
  type DeliveryEstimate,
} from '@shopnetic/contracts';
import { Skeleton } from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';

/**
 * "Get it by Thu, Dec 24" for the buyer's default address (plan/50 SH-T11). Loaded after the first
 * paint, so the product page itself stays cacheable. A failed load shows nothing extra: the
 * handling days next to it are always there.
 */
export function PdpDeliveryDate({
  handlingDays,
  locale,
}: {
  handlingDays: number;
  locale: string;
}) {
  const t = useTranslations('catalog.pdp');
  const pathname = usePathname();
  const { status } = useSession();
  const [estimate, setEstimate] = useState<DeliveryEstimate | 'loading' | 'failed'>('loading');

  useEffect(() => {
    if (status !== 'user') return;
    const abort = new AbortController();
    void (async () => {
      try {
        const res = await fetch('/api/shipping/estimate', { signal: abort.signal });
        const body: unknown = await res.json();
        const parsed = deliveryEstimateSchema.safeParse(
          res.ok && typeof body === 'object' && body !== null && 'data' in body
            ? body.data
            : undefined,
        );
        setEstimate(parsed.success ? parsed.data : 'failed');
      } catch {
        if (!abort.signal.aborted) setEstimate('failed');
      }
    })();
    return () => abort.abort();
  }, [status]);

  if (status === 'anon') {
    return (
      <Link
        href={`/${locale}/login?next=${encodeURIComponent(pathname)}`}
        className="block text-primary hover:underline"
      >
        {t('signInForDate')}
      </Link>
    );
  }
  // Addresses are added at checkout; there is no address page to link to.
  if (estimate === null) return <span className="block">{t('addressForDate')}</span>;
  if (estimate === 'failed') return null;
  if (estimate === 'loading') return <Skeleton className="mt-1 h-4 w-32" />;
  if (!estimate.delivers) {
    return <span className="block text-destructive">{t('notDelivered')}</span>;
  }
  return (
    <span className="block font-semibold">
      {t('deliverBy', {
        date: formatDeliverBy(deliverByDate(new Date(), handlingDays, estimate.daysMax), locale),
      })}
    </span>
  );
}
