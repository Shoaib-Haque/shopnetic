import type { Metadata } from 'next';
import Link from 'next/link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ on?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'common.deletionScheduled' });
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/** `YYYY-MM-DD` only; anything else shows the text without a date. */
function dayOf(raw: string | string[] | undefined): Date | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** plan/43 BM3b: shown once after "Delete my account"; the buyer is signed out by then. */
export default async function DeletionScheduledPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('common.deletionScheduled');
  const format = await getFormatter();
  const day = dayOf((await searchParams).on);

  return (
    <main className="py-6 sm:py-10">
      <Container className="max-w-xl space-y-4">
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p>
          {day
            ? t('body', { date: format.dateTime(day, { dateStyle: 'long', timeZone: 'UTC' }) })
            : t('bodyNoDate')}
        </p>
        <p className="text-sm text-muted-foreground">{t('keep')}</p>
        <Link
          href={`/${locale}`}
          className="inline-flex min-h-11 items-center rounded-control border border-input px-4 text-sm font-medium hover:bg-muted"
        >
          {t('home')}
        </Link>
      </Container>
    </main>
  );
}
