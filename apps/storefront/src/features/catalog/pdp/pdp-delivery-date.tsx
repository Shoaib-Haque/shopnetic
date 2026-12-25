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
import { useZipEstimate } from '@/features/redesign/use-zip-estimate';

interface PdpDeliveryDateProps {
  handlingDays: number;
  locale: string;
}

/**
 * "Get it by Thu, Dec 24" for the buyer's default address (plan/50 SH-T11), or a visitor's ZIP code. Loaded after the first
 * paint, so the product page itself stays cacheable. A failed load shows nothing extra: the
 * handling days next to it are always there.
 */
export function PdpDeliveryDate({ handlingDays, locale }: PdpDeliveryDateProps) {
  const t = useTranslations('catalog.pdp');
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

  if (status === 'anon') return <VisitorDeliveryDate handlingDays={handlingDays} locale={locale} />;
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

/** Without an account: the day for the ZIP code on this device, else the way to sign in. */
function VisitorDeliveryDate({ handlingDays, locale }: PdpDeliveryDateProps) {
  const t = useTranslations('catalog.pdp');
  const tZip = useTranslations('catalog.redesign.zip');
  const pathname = usePathname();
  const { zip, estimate } = useZipEstimate();

  if (estimate && !estimate.delivers) {
    return <span className="block text-destructive">{tZip('notDelivered', { zip })}</span>;
  }
  if (estimate) {
    return (
      <span className="block font-semibold">
        {t('deliverBy', {
          date: formatDeliverBy(deliverByDate(new Date(), handlingDays, estimate.daysMax), locale),
        })}
      </span>
    );
  }
  return (
    <Link
      href={`/${locale}/login?next=${encodeURIComponent(pathname)}`}
      className="block text-primary hover:underline"
    >
      {t('signInForDate')}
    </Link>
  );
}
