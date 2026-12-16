'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { formatMoney, type AdminCampaign } from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge, notify } from '@shopnetic/ui';
import { ConfirmDialog } from '@/components/crud/confirm-dialog';
import { PageHeader } from '@/components/crud/page-header';
import { cancelCampaign, getCampaign, openCampaign } from './api';
import { CAMPAIGN_TONE, campaignErrorKey, dateTime, percentOf } from './campaign-display';
import { CampaignEntries } from './campaign-entries';
import { CampaignFormModal } from './campaign-form-modal';
import { CampaignInviteModal } from './campaign-invite-modal';
import { CampaignResults } from './campaign-results';
import { ReasonModal } from './reason-modal';

type Dialog = 'edit' | 'open' | 'cancel' | 'invite' | null;

/** One campaign: its terms, the actions its status allows, and its offers (plan/49 CM-T13). */
export function CampaignDetailView({
  campaignId,
  locale,
  listPath,
}: {
  campaignId: string;
  locale: string;
  listPath: string;
}) {
  const t = useTranslations('campaigns');
  const [campaign, setCampaign] = useState<AdminCampaign | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [opening, setOpening] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const requestNo = useRef(0);

  const load = useCallback(
    async (background: boolean): Promise<void> => {
      const no = ++requestNo.current;
      if (!background) {
        setError(null);
        setCampaign(null);
      }
      try {
        const next = await getCampaign(campaignId);
        if (no === requestNo.current) setCampaign(next);
      } catch (err) {
        if (no !== requestNo.current || background) return;
        const key = campaignErrorKey(err);
        setError(key === 'offline' ? t('errors.offline') : t('loadFailed'));
      }
    },
    [campaignId, t],
  );
  useEffect(() => {
    void load(false);
  }, [load]);

  const back = (
    <Link href={listPath} className="text-sm text-muted-foreground hover:underline">
      ← {t('back')}
    </Link>
  );
  if (error) {
    return (
      <div className="space-y-4">
        {back}
        <div role="alert" className="space-y-3 rounded-xl border p-6 text-center">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" className="min-h-11" onClick={() => void load(false)}>
            {t('retry')}
          </Button>
        </div>
      </div>
    );
  }
  if (!campaign) {
    return (
      <div className="space-y-4" data-testid="campaign-loading">
        {back}
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const c = campaign;
  const name = c.name.en ?? c.slug;
  const over = c.status === 'ended' || c.status === 'cancelled';
  const canInvite = c.status === 'open' || c.status === 'scheduled';
  const changed = (next: AdminCampaign, message: string): void => {
    requestNo.current += 1; // a slower background refresh must not bring the old one back
    setCampaign(next);
    setDialog(null);
    notify.saved(message);
  };

  async function confirmOpen(): Promise<void> {
    if (opening) return;
    setOpening(true);
    try {
      changed(await openCampaign(c), t('opened'));
    } catch (err) {
      setDialog(null);
      const key = campaignErrorKey(err);
      notify.error(
        key === 'failed' && c.applicationsCloseAt <= new Date().toISOString()
          ? t('form.errors.applicationsCloseAt_in_past')
          : t(`errors.${key}`),
      );
    } finally {
      setOpening(false);
    }
  }

  const term = (label: string, value: ReactNode) => (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm">{value}</dd>
    </div>
  );
  const used =
    c.budgetMinor === null ? 0 : Math.min(100, Math.round((c.spentMinor / c.budgetMinor) * 100));
  const budgetText =
    c.budgetMinor === null
      ? t('terms.noBudget')
      : t('terms.budgetValue', {
          spent: formatMoney(c.spentMinor, 'USD', locale),
          budget: formatMoney(c.budgetMinor, 'USD', locale),
        });

  return (
    <div className="space-y-6">
      {back}
      <PageHeader
        title={name}
        badge={
          <span className="flex flex-wrap gap-2">
            <StatusBadge tone={CAMPAIGN_TONE[c.status]}>{t(`status.${c.status}`)}</StatusBadge>
            <StatusBadge>{t(`types.${c.type}`)}</StatusBadge>
          </span>
        }
        {...(c.description?.en ? { description: c.description.en } : {})}
        actions={
          over ? null : (
            <div className="flex flex-wrap gap-2">
              {c.status === 'draft' && (
                <Button className="min-h-11" onClick={() => setDialog('open')}>
                  {t('open')}
                </Button>
              )}
              {canInvite && (
                <Button className="min-h-11" onClick={() => setDialog('invite')}>
                  {t('invite')}
                </Button>
              )}
              <Button variant="outline" className="min-h-11" onClick={() => setDialog('edit')}>
                {t('edit')}
              </Button>
              <Button
                variant="outline"
                className="min-h-11 text-destructive"
                onClick={() => setDialog('cancel')}
              >
                {t('cancel')}
              </Button>
            </div>
          )
        }
      />

      <dl className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-3">
        {term(t('terms.dates'), `${dateTime(c.startsAt, locale)} – ${dateTime(c.endsAt, locale)}`)}
        {term(t('terms.close'), dateTime(c.applicationsCloseAt, locale))}
        {term(
          t('terms.discount'),
          t('terms.discountValue', { percent: percentOf(c.minDiscountBps) }),
        )}
        {term(
          t('terms.share'),
          c.platformShareBps === 0
            ? t('terms.shareSeller')
            : t('terms.shareValue', {
                platform: percentOf(c.platformShareBps),
                seller: percentOf(10_000 - c.platformShareBps),
              }),
        )}
        {term(
          t('terms.budget'),
          <>
            {budgetText}
            {c.budgetMinor !== null && (
              <span
                role="progressbar"
                aria-label={t('terms.budget')}
                aria-valuenow={used}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-1 block h-2 overflow-hidden rounded-full bg-muted"
              >
                <span className="block h-full bg-primary" style={{ width: `${used}%` }} />
              </span>
            )}
          </>,
        )}
        {term(
          t('terms.scope'),
          c.categories.length === 0
            ? t('terms.allCategories')
            : c.categories.map((k) => k.name.en).join(', '),
        )}
        {term(t('terms.link'), `/campaigns/${c.slug}`)}
        {c.platformShareBps > 0 &&
          term(t('terms.continue'), t(c.allowSellerContinue ? 'terms.yes' : 'terms.no'))}
      </dl>

      {c.status !== 'draft' && (
        <CampaignEntries
          campaign={c}
          locale={locale}
          reloadKey={reloadKey}
          onChanged={() => void load(true)}
        />
      )}

      {(c.status === 'live' || c.status === 'ended' || c.status === 'cancelled') && (
        <CampaignResults campaign={c} locale={locale} />
      )}

      {dialog === 'edit' && (
        <CampaignFormModal
          campaign={c}
          onClose={() => setDialog(null)}
          onSaved={(next) => changed(next, t('saved'))}
        />
      )}
      {dialog === 'invite' && (
        <CampaignInviteModal
          campaign={c}
          locale={locale}
          onClose={() => setDialog(null)}
          onSent={(count) => {
            setDialog(null);
            notify.saved(t('inviteForm.sent', { count }));
            setReloadKey((k) => k + 1);
            void load(true);
          }}
        />
      )}
      {dialog === 'cancel' && (
        <ReasonModal
          title={t('cancelTitle', { name })}
          message={t('cancelMessage')}
          submitLabel={t('cancel')}
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => {
            changed(await cancelCampaign(c.id, reason), t('cancelled'));
            setReloadKey((k) => k + 1);
          }}
        />
      )}
      <ConfirmDialog
        open={dialog === 'open'}
        onOpenChange={(open) => (open ? undefined : setDialog(null))}
        title={t('openTitle', { name })}
        message={t('openMessage', { close: dateTime(c.applicationsCloseAt, locale) })}
        confirmLabel={t('open')}
        cancelLabel={t('keep')}
        tone="primary"
        loading={opening}
        onConfirm={() => void confirmOpen()}
      />
    </div>
  );
}
