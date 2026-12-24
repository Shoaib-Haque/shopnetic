'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  SHOP_POLICY_HIDE_REASON_MAX,
  SHOP_POLICY_HIDE_REASON_MIN,
  type ShopPolicy,
} from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge, notify } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { ReasonDialog } from '@/features/seller-health/reason-dialog';
import { getSellerShopPolicy, setSellerShopPolicyText } from './api';

type LoadError = 'offline' | 'failed';

const offline = (err: unknown) =>
  (typeof navigator !== 'undefined' && navigator.onLine === false) || err instanceof TypeError;

/** plan/53 SD2 (SD-T20): "Shop policies" card in the admin seller window, hide and show text. */
export function SellerShopPolicySection({
  sellerId,
  sellerName,
}: {
  sellerId: string;
  sellerName: string;
}) {
  const t = useTranslations('sellers.shopPolicy');
  const format = useFormatter();
  const [policy, setPolicy] = useState<ShopPolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const [hideOpen, setHideOpen] = useState(false);
  const [showing, setShowing] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const p = await getSellerShopPolicy(sellerId);
      if (mine === seq.current) setPolicy(p);
    } catch (err) {
      if (mine === seq.current) setError(offline(err) ? 'offline' : 'failed');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [sellerId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Message for a failed hide or show; a stale version reloads the card. */
  const failureOf = (err: unknown): string => {
    if (offline(err)) return t('offline');
    if (err instanceof AdminApiError && err.status === 409) {
      void load();
      return t('stale');
    }
    if (err instanceof AdminApiError && err.status === 403) return t('forbidden');
    return t('actionFailed');
  };

  const hide = async (reason: string): Promise<string | null> => {
    if (!policy) return null;
    try {
      setPolicy(
        await setSellerShopPolicyText(sellerId, true, { expectedVersion: policy.version, reason }),
      );
      setHideOpen(false);
      notify.saved(t('hiddenToast', { name: sellerName }));
      return null;
    } catch (err) {
      return failureOf(err);
    }
  };

  const show = async () => {
    if (!policy || showing) return;
    setShowing(true);
    try {
      setPolicy(
        await setSellerShopPolicyText(sellerId, false, { expectedVersion: policy.version }),
      );
      notify.saved(t('shownToast', { name: sellerName }));
    } catch (err) {
      notify.error(failureOf(err));
    } finally {
      setShowing(false);
    }
  };

  const warranty = (p: ShopPolicy) =>
    p.warrantyKind === 'months'
      ? t('warrantyMonths', { months: p.warrantyMonths ?? 0 })
      : t(`warranty.${p.warrantyKind}`);

  return (
    <section
      aria-labelledby="seller-shop-policy-title"
      data-testid="seller-shop-policy"
      className="rounded-lg border border-border p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 id="seller-shop-policy-title" className="text-sm font-semibold text-foreground">
          {t('title')}
        </h3>
        {policy?.textHidden ? <StatusBadge tone="warning">{t('hiddenBadge')}</StatusBadge> : null}
      </div>

      {loading ? (
        <div className="mt-3 space-y-2" aria-busy="true">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : error ? (
        <div role="alert" className="mt-3 flex items-center justify-between gap-3 text-sm">
          <span>{error === 'offline' ? t('offline') : t('loadFailed')}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </div>
      ) : !policy ? (
        <p className="mt-2 text-sm text-muted-foreground">{t('none')}</p>
      ) : (
        <div className="mt-2 space-y-2 text-sm">
          <p className="text-xs text-muted-foreground">
            {t('version', {
              version: policy.version,
              date: format.dateTime(new Date(policy.since), {
                dateStyle: 'medium',
                timeZone: 'UTC',
              }),
            })}
          </p>
          <p>
            {t('handling', { days: policy.handlingDays })} · {warranty(policy)}
          </p>
          <div>
            <p className="text-xs font-medium text-muted-foreground">{t('returnNote')}</p>
            <p className="whitespace-pre-line" data-testid="admin-policy-return-note">
              {policy.returnNote ?? t('empty')}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">{t('ownText')}</p>
            <p className="whitespace-pre-line" data-testid="admin-policy-own-text">
              {policy.ownText ?? t('empty')}
            </p>
          </div>
          {policy.textHidden ? (
            <p className="text-xs text-muted-foreground" data-testid="admin-policy-hidden">
              {t('hiddenReason', { reason: policy.textHidden.reason })}
            </p>
          ) : null}
          {policy.returnNote || policy.ownText ? (
            <div className="flex justify-end">
              {policy.textHidden ? (
                <Button
                  size="sm"
                  variant="outline"
                  loading={showing}
                  disabled={showing}
                  onClick={() => void show()}
                >
                  {t('show')}
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setHideOpen(true)}>
                  {t('hide')}
                </Button>
              )}
            </div>
          ) : null}
        </div>
      )}

      <ReasonDialog
        open={hideOpen}
        title={t('hideTitle', { name: sellerName })}
        description={t('hideDescription')}
        label={t('reasonLabel')}
        confirmLabel={t('hide')}
        min={SHOP_POLICY_HIDE_REASON_MIN}
        max={SHOP_POLICY_HIDE_REASON_MAX}
        onClose={() => setHideOpen(false)}
        onConfirm={hide}
      />
    </section>
  );
}
