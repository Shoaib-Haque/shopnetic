'use client';

import { useTranslations } from 'next-intl';
import { formatMoney, type CheckoutWalletView } from '@shopnetic/contracts';
import { Switch } from '@shopnetic/ui';

export interface CheckoutWalletProps {
  wallet: CheckoutWalletView;
  currency: string;
  locale: string;
  busy: boolean;
  isOffline: boolean;
  error: string | null;
  onSetWallet: (use: boolean) => Promise<void>;
}

/**
 * plan/47 RT4 (RT-P5): "Use wallet balance ($X)". The wallet pays first (after points), up to the
 * order total; the card or cash pays the rest.
 */
export function CheckoutWallet({
  wallet,
  currency,
  locale,
  busy,
  isOffline,
  error,
  onSetWallet,
}: CheckoutWalletProps) {
  const t = useTranslations('checkout.wallet');
  const money = (n: number) => formatMoney(n, currency, locale);

  return (
    <div className="space-y-2 border-b border-border pb-4" data-testid="checkout-wallet">
      <label className="flex min-h-11 items-center justify-between gap-3 text-caption">
        <span className="font-semibold text-foreground">
          {t('use', { balance: money(wallet.balanceMinor) })}
        </span>
        <Switch
          checked={wallet.use}
          disabled={busy || isOffline || wallet.balanceMinor === 0}
          onCheckedChange={(on) => void onSetWallet(on)}
          aria-label={t('use', { balance: money(wallet.balanceMinor) })}
        />
      </label>
      {wallet.use && wallet.appliedMinor > 0 ? (
        <p className="text-caption text-muted-foreground">
          {t('applied', { amount: money(wallet.appliedMinor) })}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-caption font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
