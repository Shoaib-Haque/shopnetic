import { getLocale, getTranslations } from 'next-intl/server';
import { EmptyState, Surface } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';

/**
 * 404 for unknown categories / products / shops — rendered inside the public
 * layout (header, search, footer stay) with a real 404 status, never a soft
 * 404 (plan/10 section 10). EmptyState "notFound" with one action (plan/40 section 5.10).
 */
export default async function PublicNotFound() {
  const t = await getTranslations('common');
  const locale = await getLocale();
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
      </Container>
    </main>
  );
}
