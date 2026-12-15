'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { campaignEntryRuleSchema, type AdminCampaign } from '@shopnetic/contracts';
import {
  CampaignOfferPicker,
  readCampaignLines,
  type CampaignLineErrors,
  type CampaignOfferLine,
  type CampaignOfferPickerLabels,
} from '@shopnetic/ui';
import { FormModal } from '@/components/crud/form-modal';
import { AdminApiError } from '@/features/admin-api/client';
import { inviteOffers, listOffers } from './api';
import { campaignErrorKey, percentOf } from './campaign-display';

/** Invite offers of any shop at a suggested campaign price (CM-D1). */
export function CampaignInviteModal({
  campaign,
  locale,
  onClose,
  onSent,
}: {
  campaign: AdminCampaign;
  locale: string;
  onClose: () => void;
  onSent: (count: number) => void;
}) {
  const t = useTranslations('campaigns');
  const tp = useTranslations('campaigns.picker');
  const [lines, setLines] = useState<CampaignOfferLine[]>([]);
  const [errors, setErrors] = useState<CampaignLineErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const labels = useMemo<CampaignOfferPickerLabels>(
    () => ({
      search: tp('search'),
      searchPlaceholder: tp('searchPlaceholder'),
      clear: tp('clear'),
      loadError: tp('loadError'),
      retry: tp('retry'),
      empty: tp('empty'),
      loadMore: tp('loadMore'),
      chosen: tp('chosen'),
      noneChosen: tp('noneChosen'),
      price: tp('price'),
      dealQty: tp('dealQty'),
      perBuyerLimit: tp('perBuyerLimit'),
      optional: tp('optional'),
      sellerContinue: tp('sellerContinue'),
      blocked: {
        already_in_campaign: tp('blocked.already_in_campaign'),
        other_campaign: tp('blocked.other_campaign'),
      },
      maxPrice: (max) => tp('maxPrice', { max, percent: percentOf(campaign.minDiscountBps) }),
      facts: (price, stock) => tp('facts', { price, stock }),
      remove: (title) => tp('remove', { title }),
      errors: {
        price: tp('errors.price'),
        dealQty: tp('errors.dealQty'),
        perBuyerLimit: tp('errors.perBuyerLimit'),
      },
    }),
    [tp, campaign.minDiscountBps],
  );

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (busy) return;
    if (lines.length === 0) return setFormError(tp('noneChosen'));
    const read = readCampaignLines(lines, campaign.type, locale, labels);
    if (read.errors) {
      setErrors(read.errors);
      return setFormError(t('errors.fix'));
    }
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      onSent((await inviteOffers(campaign.id, { entries: read.entries })).count);
    } catch (err) {
      const issues = err instanceof AdminApiError ? (err.details?.errors ?? []) : [];
      const next: CampaignLineErrors = {};
      for (const issue of issues) {
        const line = lines[Number(issue.field.split('.')[1])];
        const rule = campaignEntryRuleSchema.safeParse(issue.rule);
        if (!line || !rule.success) continue;
        const field =
          rule.data === 'deal_qty_required'
            ? 'dealQty'
            : rule.data === 'price_too_high'
              ? 'price'
              : 'offer';
        next[line.offer.offerId] = { [field]: t(`rules.${rule.data}`) };
      }
      setErrors(next);
      setFormError(
        t(Object.keys(next).length > 0 ? 'errors.fix' : `errors.${campaignErrorKey(err)}`),
      );
      setBusy(false);
    }
  }

  return (
    <FormModal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('inviteForm.title')}
      description={t('inviteForm.description')}
      onSubmit={(e) => void submit(e)}
      submitting={busy}
      submitLabel={t('inviteForm.submit')}
      dirty={lines.length > 0}
      size="lg"
    >
      {formError && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {formError}
        </p>
      )}
      <CampaignOfferPicker
        type={campaign.type}
        locale={locale}
        lines={lines}
        onChange={(next) => {
          setLines(next);
          setErrors({});
          setFormError(null);
        }}
        errors={errors}
        labels={labels}
        load={(q, offset) => listOffers(campaign.id, q, offset)}
        showShop
        allowSellerContinue={false}
      />
    </FormModal>
  );
}
