import { AdminReturnsView } from '@/features/returns/admin-returns-view';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string }>;
};

export default async function AdminReturnsPage({ params }: PageProps) {
  const { locale } = await params;
  return <AdminReturnsView locale={locale} />;
}
