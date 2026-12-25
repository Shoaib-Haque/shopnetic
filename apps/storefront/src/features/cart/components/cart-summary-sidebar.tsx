'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { formatMoney } from '@shopnetic/contracts';
import { Surface, buttonVariants, cn } from '@shopnetic/ui';
import { NumberRoll } from '@shopnetic/ui/motion';
import { useSession } from '@/features/auth/session-store';

interface CartSummarySidebarProps {
  itemCount: number;
  subtotalMinor: number;
  /** Automatic savings (deals and spend tiers) already known in the cart. */
  savingsMinor?: number;
  /** To the default address; `null` for guests and buyers without one (plan/50 SH-T7). */
  shippingMinor?: number | null;
  /** Shopnetic does not deliver to the default address; checkout can still pick another. */
  notDelivered?: boolean;
  /** plan/51 DG-T35: every item is digital, so there is nothing to ship. */
  noShipping?: boolean;
  currency: 'USD';
  locale: string;
  canCheckout: boolean;
  hasUnacknowledgedAlerts?: boolean;
}

export function CartSummarySidebar({
  itemCount,
  subtotalMinor,
  savingsMinor = 0,
  shippingMinor = null,
  notDelivered = false,
  noShipping = false,
  currency,
  locale,
  canCheckout,
  hasUnacknowledgedAlerts = false,
}: CartSummarySidebarProps) {
  const t = useTranslations('cart.summary');
  const session = useSession();
  const isSignedIn = session.status === 'user';

  const money = (n: number) => formatMoney(n, currency, locale);
  const totalMinor = Math.max(0, subtotalMinor - savingsMinor) + (shippingMinor ?? 0);
  const disabled = !canCheckout || itemCount === 0;
  const cta = cn(
    buttonVariants({ size: 'lg' }),
    'h-12 w-full gap-1.5 font-semibold',
    disabled && 'pointer-events-none opacity-50',
  );

  return (
    <Surface as="aside" variant="raised" padding="md" className="aisle-bill lg:sticky lg:top-4">
      <h2 className="border-b border-border pb-3 text-h3 text-foreground">{t('heading')}</h2>

      <dl className="mt-4 space-y-3 text-body-sm">
        <div className="flex items-center justify-between">
          <dt className="text-muted-foreground">{t('subtotal', { count: itemCount })}</dt>
          <dd className="font-semibold text-foreground">
            <NumberRoll value={subtotalMinor} format={money} />
          </dd>
        </div>
        {savingsMinor > 0 && (
          <div className="flex items-center justify-between text-success">
            <dt>{t('savings')}</dt>
            <dd className="font-semibold">-{money(savingsMinor)}</dd>
          </div>
        )}
        <div className="flex items-center justify-between">
          <dt className="text-muted-foreground">{t('shipping')}</dt>
          <dd
            className={cn(
              'text-right',
              notDelivered
                ? 'text-destructive'
                : shippingMinor === null
                  ? 'text-muted-foreground'
                  : 'font-semibold text-foreground',
            )}
          >
            {noShipping
              ? t('noShipping')
              : notDelivered
                ? t('shippingNotDelivered')
                : shippingMinor === null
                  ? t('shippingNotice')
                  : shippingMinor === 0
                    ? t('shippingFree')
                    : money(shippingMinor)}
          </dd>
        </div>
        <div className="flex items-center justify-between">
          <dt className="text-muted-foreground">{t('tax')}</dt>
          <dd className="text-muted-foreground">{t('taxNotice')}</dd>
        </div>
        <div className="flex items-center justify-between border-t border-border pt-3">
          <dt className="text-body font-semibold text-foreground">{t('total')}</dt>
          <dd className="text-h3 text-foreground">
            <NumberRoll value={totalMinor} format={money} />
          </dd>
        </div>
      </dl>

      <div className="mt-6 flex flex-col gap-2">
        <Link
          href={isSignedIn ? `/${locale}/checkout` : `/${locale}/login?next=/${locale}/checkout`}
          aria-disabled={disabled || undefined}
          tabIndex={disabled ? -1 : undefined}
          className={cta}
        >
          {isSignedIn ? t('checkout') : t('checkoutGuest')}
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>

        {hasUnacknowledgedAlerts && (
          <p className="text-center text-caption text-warning">{t('resolveAlertsWarning')}</p>
        )}
      </div>
    </Surface>
  );
}
