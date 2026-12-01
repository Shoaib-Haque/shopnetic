import { BogoDealsView } from '@/features/bogo-deals/bogo-deals-view';

export default async function AdminBogoDealsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <BogoDealsView locale={locale} />;
}
