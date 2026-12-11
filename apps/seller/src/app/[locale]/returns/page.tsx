import { SellerReturnsView } from '@/features/returns/seller-returns-view';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string }>;
};

export default async function SellerReturnsPage({ params }: PageProps) {
  const { locale } = await params;
  return <SellerReturnsView locale={locale} />;
}
