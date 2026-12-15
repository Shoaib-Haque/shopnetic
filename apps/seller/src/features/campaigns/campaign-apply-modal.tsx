'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  campaignEntryRuleSchema,
  maxCampaignPriceMinor,
  type CampaignEntryDetail,
  type SellerCampaign,
} from '@shopnetic/contracts';
import {
  Button,
  CampaignOfferPicker,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  readCampaignLines,
  type CampaignLineErrors,
  type CampaignOfferLine,
  type CampaignOfferPickerLabels,
} from '@shopnetic/ui';
import { applyToCampaign, campaignErrorKey, listOffers, SellerCampaignError } from './api';
import { percentOf } from './campaign-display';

/** An entry as an editable line: to change an application, or to apply again. */
function lineOf(entry: CampaignEntryDetail, campaign: SellerCampaign): CampaignOfferLine {
  return {
    offer: {
      ...entry,
      maxCampaignPriceMinor: Number(
        maxCampaignPriceMinor(BigInt(entry.referencePriceMinor), campaign.minDiscountBps),
      ),
    },
    price: (entry.campaignPriceMinor / 100).toFixed(2),
    dealQty: entry.dealQty === null ? '' : String(entry.dealQty),
    perBuyerLimit: entry.perBuyerLimit === null ? '' : String(entry.perBuyerLimit),
    sellerContinue: entry.sellerContinue,
  };
}

export function CampaignApplyModal({
  campaign,
  entry,
  locale,
  onClose,
  onSent,
}: {
  campaign: SellerCampaign;
  /** Set to edit this one entry instead of choosing offers. */
  entry: CampaignEntryDetail | null;
  locale: string;
  onClose: () => void;
  onSent: (count: number) => void;
}) {
  const t = useTranslations('campaigns');
  const tp = useTranslations('campaigns.picker');
  const [lines, setLines] = useState<CampaignOfferLine[]>(() =>
    entry ? [lineOf(entry, campaign)] : [],
  );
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
      await applyToCampaign(campaign.id, { entries: read.entries });
      onSent(read.entries.length);
    } catch (err) {
      const next: CampaignLineErrors = {};
      for (const issue of err instanceof SellerCampaignError ? err.issues : []) {
        const line = lines[Number(issue.field.split('.')[1])];
        const rule = campaignEntryRuleSchema.safeParse(issue.rule);
        if (!line || !rule.success) continue;
        const field =
          rule.data === 'price_too_high'
            ? 'price'
            : rule.data === 'deal_qty_required'
              ? 'dealQty'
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
    <Modal open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <ModalContent size="lg" closeLabel={t('cancel')}>
        <ModalHeader>
          <ModalTitle>{t(entry ? 'applyForm.changeTitle' : 'applyForm.title')}</ModalTitle>
          <ModalDescription>{t('applyForm.description')}</ModalDescription>
        </ModalHeader>
        <form onSubmit={(e) => void submit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
          <ModalBody className="space-y-4">
            {formError && (
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {formError}
              </p>
            )}
            <fieldset disabled={busy} className="min-w-0">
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
                {...(entry
                  ? {}
                  : { load: (q: string, offset: number) => listOffers(campaign.id, q, offset) })}
                allowSellerContinue={campaign.allowSellerContinue && campaign.platformShareBps > 0}
              />
            </fieldset>
          </ModalBody>
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={onClose}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" className="min-h-11" loading={busy}>
              {t('applyForm.submit')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
