import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { MessagesView } from '@/features/messaging/messages-view';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ threadId?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'orders.messages' });
  return {
    title: t('title'),
  };
}

export default async function AccountMessagesPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const { threadId } = await searchParams;
  return (
    <main>
      <MessagesView locale={locale} initialThreadId={threadId} />
    </main>
  );
}
