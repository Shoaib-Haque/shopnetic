import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { ShopSettingsForm } from '@/features/shop/shop-settings-form';
import { BusinessAddressCard } from '@/features/business-address/business-address-card';
import { BlockedBuyersPanel } from '@/features/messaging/blocked-buyers-panel';

interface ShopSettingsPageProps {
  params: Promise<{ locale: string }>;
}

export default async function ShopSettingsPage({ params }: ShopSettingsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();

  if (!actor) {
    redirect(`/${locale}/login?returnTo=/${locale}/settings/shop`);
  }

  if (!seller || !seller.shop) {
    redirect(`/${locale}/onboarding`);
  }

  if (seller.status !== 'approved') {
    redirect(`/${locale}/onboarding/status`);
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <ShopSettingsForm initialShop={seller.shop} locale={locale} />
      <div id="business-address" className="mx-auto mt-2 max-w-2xl scroll-mt-20">
        <BusinessAddressCard seller={seller} />
      </div>
      <div id="blocked-buyers" className="mx-auto mt-6 max-w-2xl scroll-mt-20">
        <BlockedBuyersPanel />
      </div>
    </div>
  );
}
