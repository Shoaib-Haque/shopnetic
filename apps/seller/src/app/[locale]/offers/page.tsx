import { isStorefrontRedesignOn } from '@/config/redesign';
import { serverEnv } from '@/config/server-env';
import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { shopPolicyResponseSchema, type Offer, type Warehouse } from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canOpenArea, sellerCan } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { callSellerApi } from '@/features/seller-api/bridge';
import { OfferList } from '@/features/offers/offer-list';
import { pageTitle } from '@/config/page-title';

interface OffersPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ digital?: string | string[] }>;
}

export const generateMetadata = pageTitle('common.nav.offers');

export default async function OffersPage({ params, searchParams }: OffersPageProps) {
  const { locale } = await params;
  const { digital } = await searchParams;
  const openDigitalOfferId =
    typeof digital === 'string' && /^[0-9a-f-]{36}$/i.test(digital) ? digital : undefined;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();

  if (!actor) {
    redirect(`/${locale}/login?returnTo=/${locale}/offers`);
  }

  if (!seller || !seller.shop) {
    redirect(`/${locale}/onboarding`);
  }

  if (seller.status !== 'approved') {
    redirect(`/${locale}/onboarding/status`);
  }
  if (!canOpenArea(seller.access, 'offers')) redirect(`/${locale}/dashboard`);

  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value ?? '';
  let initialOffers: Offer[] = [];
  let warehouses: Warehouse[] = [];
  let initialFailed = true;
  let initialNextCursor: string | undefined;
  let defaultHandlingDays: number | undefined;

  if (token) {
    const [offersRes, warehousesRes, policyRes] = await Promise.all([
      // Same list as the "All Offers" tab (the API default is active only), so ?digital= finds an offer under review.
      callSellerApi('/offers?status=all', { method: 'GET', accessToken: token }),
      callSellerApi('/warehouses', { method: 'GET', accessToken: token }),
      // Only the offer form needs it, and that is for catalog people.
      sellerCan(seller.access, 'seller:catalog:manage')
        ? callSellerApi('/me/policy', { method: 'GET', accessToken: token })
        : null,
    ]);
    // plan/53 SD-T21: new offers start at the policy's handling time.
    const policyBody: unknown = policyRes?.body;
    const policy = shopPolicyResponseSchema.safeParse(
      policyRes?.status === 200 &&
        typeof policyBody === 'object' &&
        policyBody !== null &&
        'data' in policyBody
        ? policyBody.data
        : null,
    );
    if (policy.success && policy.data.policy) {
      defaultHandlingDays = policy.data.policy.handlingDays;
    }

    if (
      offersRes.status === 200 &&
      offersRes.body &&
      typeof offersRes.body === 'object' &&
      'data' in offersRes.body
    ) {
      initialFailed = false;
      initialOffers = offersRes.body.data as Offer[];
      const meta: unknown = 'meta' in offersRes.body ? offersRes.body.meta : undefined;
      if (meta && typeof meta === 'object' && 'nextCursor' in meta) {
        const cursor: unknown = meta.nextCursor;
        if (typeof cursor === 'string' && cursor) initialNextCursor = cursor;
      }
    }

    if (
      warehousesRes.status === 200 &&
      warehousesRes.body &&
      typeof warehousesRes.body === 'object' &&
      'data' in warehousesRes.body
    ) {
      warehouses = warehousesRes.body.data as Warehouse[];
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <OfferList
        initialOffers={initialOffers}
        initialNextCursor={initialNextCursor}
        initialFailed={initialFailed}
        warehouses={warehouses}
        locale={locale}
        digitalAllowed={Boolean(seller.digitalAllowedAt)}
        tilePreview={await isStorefrontRedesignOn()}
        removesBackground={serverEnv.PHOTO_BACKGROUND_REMOVAL === 'true'}
        openDigitalOfferId={openDigitalOfferId}
        defaultHandlingDays={defaultHandlingDays}
      />
    </div>
  );
}
