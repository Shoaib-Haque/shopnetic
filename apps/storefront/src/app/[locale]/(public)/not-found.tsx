import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { SearchX } from 'lucide-react';
import { Container } from '@/components/layout/container';

/**
 * 404 for unknown categories / products / shops — rendered inside the public
 * layout (header, search, footer stay) with a real 404 status, never a soft
 * 404 (plan/10 section 10).
 */
export default async function PublicNotFound() {
  const t = await getTranslations('common');
  const locale = await getLocale();
  return (
    <main>
      <Container className="py-12">
        <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-md bg-background p-8 text-center shadow-sm">
          <SearchX className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-xl font-semibold">{t('notFoundTitle')}</h1>
          <p className="text-sm text-muted-foreground">{t('notFoundBody')}</p>
          <div className="flex gap-4 pt-1 text-sm font-medium">
            <Link href={`/${locale}`} className="text-primary hover:underline">
              {t('notFoundHome')}
            </Link>
            <Link href={`/${locale}/search`} className="text-primary hover:underline">
              {t('notFoundBrowse')}
            </Link>
          </div>
        </div>
      </Container>
    </main>
  );
}
