import { getLocale, getTranslations } from 'next-intl/server';
import { EmptyState, Surface } from '@shopnetic/ui';
import { Suspense } from 'react';
import { Container } from '@/components/layout/container';
import { RailSkeleton } from '@/features/reco/components/rail-skeleton';
import { SurfaceRails } from '@/features/reco/components/surface-rails';

/**
 * 404 for unknown categories / products / shops — rendered inside the public
 * layout (header, search, footer stay) with a real 404 status, never a soft
 * 404 (plan/10 section 10). EmptyState "notFound" with one action (plan/40 section 5.10),
 * then "Popular right now" (plan/52 RC-T34).
 */
export default async function PublicNotFound() {
  const [t, tReco, locale] = await Promise.all([
    getTranslations('common'),
    getTranslations('common.reco.rails'),
    getLocale(),
  ]);
  return (
    <main>
      <Container className="py-10 md:py-16">
        <Surface className="mx-auto max-w-xl py-6">
          <EmptyState
            titleAs="h1"
            illustration="notFound"
            title={t('notFoundTitle')}
            description={t('notFoundBody')}
            action={{ href: `/${locale}`, label: t('notFoundHome') }}
          />
        </Surface>
        {/* plan/52 RC-T34: "Popular right now" under the 404 message. */}
        <Suspense fallback={<RailSkeleton label={tReco('loading')} />}>
          <SurfaceRails query={{ surface: 'empty' }} locale={locale} className="mt-8" />
        </Suspense>
      </Container>
    </main>
  );
}
