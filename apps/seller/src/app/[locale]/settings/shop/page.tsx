import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { canOpenArea, sellerCan } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { ShopSettingsForm } from '@/features/shop/shop-settings-form';
import { BusinessAddressCard } from '@/features/business-address/business-address-card';
import { BlockedBuyersPanel } from '@/features/messaging/blocked-buyers-panel';
import { shopPolicyResponseSchema, type ShopPolicy } from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { callSellerApi } from '@/features/seller-api/bridge';
import { ShopPolicyCard } from '@/features/shop-policy/shop-policy-card';
import { pageTitle } from '@/config/page-title';

interface ShopSettingsPageProps {
  params: Promise<{ locale: string }>;
}

export const generateMetadata = pageTitle('common.nav.shop');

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
  if (!canOpenArea(seller.access, 'shop')) redirect(`/${locale}/dashboard`);

  // plan/53 SD-T46: every card needs its own permission.
  const canManageShop = sellerCan(seller.access, 'shop:manage');
  const canManagePolicies = sellerCan(seller.access, 'seller:policies:manage');
  const canReply = sellerCan(seller.access, 'seller:messages:reply');
  const t = await getTranslations('shop');

  // plan/53 SD2: the policy in force; a failed load shows "Try again" in the card.
  let policy: ShopPolicy | null = null;
  let policyFailed = true;
  const token = (await cookies()).get(ACCESS_COOKIE)?.value ?? '';
  if (token && canManagePolicies) {
    const res = await callSellerApi('/me/policy', { method: 'GET', accessToken: token });
    const body: unknown = res.body;
    const parsed = shopPolicyResponseSchema.safeParse(
      res.status === 200 && typeof body === 'object' && body !== null && 'data' in body
        ? body.data
        : null,
    );
    if (parsed.success) {
      policy = parsed.data.policy;
      policyFailed = false;
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      {canManageShop ? (
        <>
          <ShopSettingsForm initialShop={seller.shop} locale={locale} />
          <div id="business-address" className="mx-auto mt-2 max-w-2xl scroll-mt-20">
            <BusinessAddressCard seller={seller} />
          </div>
        </>
      ) : (
        <h1 className="mx-auto max-w-2xl text-2xl font-bold tracking-tight text-foreground">
          {t('shopSettingsTitle')}
        </h1>
      )}
      {canManagePolicies ? (
        <div id="shop-policies" className="mx-auto mt-6 max-w-2xl scroll-mt-20">
          <ShopPolicyCard initial={policy} loadFailed={policyFailed} />
        </div>
      ) : null}
      {canReply ? (
        <div id="blocked-buyers" className="mx-auto mt-6 max-w-2xl scroll-mt-20">
          <BlockedBuyersPanel />
        </div>
      ) : null}
    </div>
  );
}
