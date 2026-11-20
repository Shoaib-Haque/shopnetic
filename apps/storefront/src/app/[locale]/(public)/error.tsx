'use client';

import { useTranslations } from 'next-intl';
import { EmptyState, Surface } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';

/** Route error boundary (plan/40 section 5.10): EmptyState "error" with one action. */
export default function PublicError({ reset }: { error: Error; reset: () => void }) {
  const t = useTranslations('common');
  return (
    <main>
      <Container className="py-10 md:py-16">
        <Surface role="alert" className="mx-auto max-w-xl py-6">
          <EmptyState
            titleAs="h1"
            illustration="error"
            title={t('errorTitle')}
            description={t('errorBody')}
            action={{ label: t('retry'), onClick: reset }}
          />
        </Surface>
      </Container>
    </main>
  );
}
