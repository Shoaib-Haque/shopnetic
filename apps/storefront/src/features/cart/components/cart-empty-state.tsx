'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ShoppingBag, ArrowRight } from 'lucide-react';

interface CartEmptyStateProps {
  locale: string;
}

export function CartEmptyState({ locale }: CartEmptyStateProps) {
  const t = useTranslations('cart.empty');

  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card/60 p-8 text-center sm:p-12">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
        <ShoppingBag className="h-8 w-8" />
      </div>

      <h2 className="mt-4 text-lg font-bold text-foreground sm:text-xl">{t('title')}</h2>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t('description')}</p>

      <div className="mt-6">
        <Link
          href={`/${locale}/search`}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
        >
          {t('continueShopping')}
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
