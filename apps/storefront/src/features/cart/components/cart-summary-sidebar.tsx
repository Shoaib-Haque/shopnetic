'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ShieldCheck, ArrowRight } from 'lucide-react';
import { formatMoney } from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';

interface CartSummarySidebarProps {
  itemCount: number;
  subtotalMinor: number;
  currency: 'USD';
  locale: string;
  canCheckout: boolean;
  hasUnacknowledgedAlerts?: boolean;
}

export function CartSummarySidebar({
  itemCount,
  subtotalMinor,
  currency,
  locale,
  canCheckout,
  hasUnacknowledgedAlerts = false,
}: CartSummarySidebarProps) {
  const t = useTranslations('cart.summary');
  const session = useSession();
  const isSignedIn = session.status === 'user';

  const checkoutPath = `/${locale}/login?next=/${locale}/cart`;

  return (
    <div className="rounded-lg border border-border bg-card p-5 shadow-xs sticky top-20">
      <h2 className="text-base font-bold text-foreground border-b border-border pb-3">
        {t('heading')}
      </h2>

      <div className="mt-4 space-y-2.5 text-sm">
        {/* Subtotal */}
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t('subtotal', { count: itemCount })}</span>
          <span className="font-semibold text-foreground">
            {formatMoney(subtotalMinor, currency, locale)}
          </span>
        </div>

        {/* Shipping */}
        <div className="flex items-center justify-between text-xs sm:text-sm">
          <span className="text-muted-foreground">{t('shipping')}</span>
          <span className="text-muted-foreground italic">{t('shippingNotice')}</span>
        </div>

        {/* Tax */}
        <div className="flex items-center justify-between text-xs sm:text-sm">
          <span className="text-muted-foreground">{t('tax')}</span>
          <span className="text-muted-foreground italic">{t('taxNotice')}</span>
        </div>

        {/* Estimated Total */}
        <div className="border-t border-border pt-3 flex items-center justify-between text-base font-bold">
          <span className="text-foreground">{t('total')}</span>
          <span className="text-primary text-lg">
            {formatMoney(subtotalMinor, currency, locale)}
          </span>
        </div>
      </div>

      {/* CTA Button */}
      <div className="mt-6 flex flex-col gap-2">
        {isSignedIn ? (
          <Button
            disabled
            className="w-full h-11 rounded-full font-semibold opacity-60 cursor-not-allowed"
            title={t('checkoutOpensSoon')}
          >
            {t('checkoutOpensSoon')}
          </Button>
        ) : (
          <Link
            href={checkoutPath}
            className={`inline-flex w-full h-11 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors ${
              !canCheckout || itemCount === 0 ? 'pointer-events-none opacity-50' : ''
            }`}
          >
            {t('checkoutGuest')}
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}

        {hasUnacknowledgedAlerts && (
          <p className="text-center text-xs text-amber-600 dark:text-amber-400">
            {t('resolveAlertsWarning')}
          </p>
        )}
      </div>

      <div className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="h-4 w-4 text-primary" />
        <span>Shopnetic Buyer Protection</span>
      </div>
    </div>
  );
}
