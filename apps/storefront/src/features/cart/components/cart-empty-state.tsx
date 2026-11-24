'use client';

import { useTranslations } from 'next-intl';
import { EmptyState, Surface } from '@shopnetic/ui';

interface CartEmptyStateProps {
  locale: string;
}

/** Empty cart (plan/40 section 5.5): the shared EmptyState with the cart illustration. */
export function CartEmptyState({ locale }: CartEmptyStateProps) {
  const t = useTranslations('cart.empty');

  return (
    <Surface className="py-6">
      <EmptyState
        illustration="cart"
        titleAs="h2"
        title={t('title')}
        description={t('description')}
        action={{ href: `/${locale}/search`, label: t('continueShopping') }}
      />
    </Surface>
  );
}
