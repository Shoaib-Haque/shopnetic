import { getTranslations } from 'next-intl/server';
import { ShieldCheck, Truck, Undo2 } from 'lucide-react';
import type { StorefrontShopPolicy } from '@shopnetic/contracts';

interface ShopPoliciesProps {
  policy: StorefrontShopPolicy;
  locale: string;
}

/**
 * Shop page "Shop policies" section (plan/53 SD-T22). Platform rules come first; the seller's
 * own text is labelled as theirs and shown as plain text (SD-T19).
 */
export async function ShopPolicies({ policy, locale }: ShopPoliciesProps) {
  const t = await getTranslations('catalog.seller.policies');
  const updated = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(policy.since),
  );
  const warranty =
    policy.warrantyKind === 'months'
      ? t('warrantyMonths', { months: policy.warrantyMonths ?? 0 })
      : t(`warranty.${policy.warrantyKind}`);

  return (
    <section
      id="policies"
      aria-labelledby="shop-policies-title"
      data-testid="shop-policies"
      className="scroll-mt-24 rounded-card bg-surface p-5 shadow-1"
    >
      <h2 id="shop-policies-title" className="text-title-sm font-semibold">
        {t('title')}
      </h2>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-body-sm">
        <dt className="flex items-center gap-1.5 text-muted-foreground">
          <Truck className="size-4" aria-hidden="true" />
          {t('handlingLabel')}
        </dt>
        <dd>{t('handling', { days: policy.handlingDays })}</dd>
        <dt className="flex items-center gap-1.5 text-muted-foreground">
          <ShieldCheck className="size-4" aria-hidden="true" />
          {t('warrantyLabel')}
        </dt>
        <dd data-testid="shop-policy-warranty">{warranty}</dd>
        <dt className="flex items-center gap-1.5 text-muted-foreground">
          <Undo2 className="size-4" aria-hidden="true" />
          {t('returnsLabel')}
        </dt>
        <dd className="space-y-1.5">
          <p>{t('platformReturns')}</p>
          {policy.returnNote ? (
            <p className="text-muted-foreground" data-testid="shop-policy-return-note">
              <span className="font-medium text-foreground">{t('sellerNote')}</span>{' '}
              <span className="whitespace-pre-line">{policy.returnNote}</span>
            </p>
          ) : null}
        </dd>
      </dl>
      {policy.ownText ? (
        <div className="mt-4 border-t border-border pt-3 text-body-sm">
          <h3 className="font-medium">{t('ownTextTitle')}</h3>
          <p
            className="mt-1 whitespace-pre-line text-muted-foreground"
            data-testid="shop-policy-text"
          >
            {policy.ownText}
          </p>
        </div>
      ) : null}
      <p className="mt-3 text-caption text-muted-foreground">{t('updated', { date: updated })}</p>
    </section>
  );
}
