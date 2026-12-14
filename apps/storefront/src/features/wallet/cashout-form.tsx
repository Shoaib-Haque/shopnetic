'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { apiErrorSchema, buyerWalletViewSchema, type BuyerWalletView } from '@shopnetic/contracts';
import { Button, Field, Input, notify } from '@shopnetic/ui';

const viewEnvelope = z.object({ data: buyerWalletViewSchema });

type Mode = 'all' | 'part';

/** "12.5" / "12.50" → 1250; null when it is not a dollar amount with at most two decimals. */
export function dollarsToMinor(text: string): number | null {
  const v = text.trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) return null;
  const [whole = '0', frac = ''] = v.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

const offlineNow = () => typeof navigator !== 'undefined' && !navigator.onLine;

/**
 * plan/47 RT4 (RT-P4): "Cash out" the whole balance or a part of it (at least $1.00). No bank
 * details here: Shopnetic emails the buyer to arrange the payment.
 */
export function CashoutForm({
  balanceMinor,
  minMinor,
  money,
  onRequested,
}: {
  balanceMinor: number;
  minMinor: number;
  money: (minor: number) => string;
  onRequested: (view: BuyerWalletView) => void;
}) {
  const t = useTranslations('common.wallet.cashout');
  const amountId = useId();
  const [mode, setMode] = useState<Mode>('all');
  const [amount, setAmount] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const validate = (): number | null | 'invalid' => {
    if (mode === 'all') return null;
    const minor = dollarsToMinor(amount);
    if (minor === null) {
      setFieldError(t('errors.amountInvalid'));
      return 'invalid';
    }
    if (minor < minMinor) {
      setFieldError(t('errors.tooSmall', { min: money(minMinor) }));
      return 'invalid';
    }
    if (minor > balanceMinor) {
      setFieldError(t('errors.overBalance', { balance: money(balanceMinor) }));
      return 'invalid';
    }
    return minor;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busyRef.current) return;
    setError(null);
    setFieldError(null);
    const minor = validate();
    if (minor === 'invalid') return;
    if (offlineNow()) {
      setError(t('errors.offline'));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/wallet/cashouts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(minor === null ? {} : { amountMinor: minor }),
      });
      const raw: unknown = await res.json().catch(() => null);
      if (res.ok) {
        const parsed = viewEnvelope.safeParse(raw);
        notify.saved(t('requested'));
        if (parsed.success) onRequested(parsed.data.data);
        return;
      }
      const code = apiErrorSchema.safeParse(raw);
      const key = code.success ? code.data.error.code : '';
      setError(
        key === 'WALLET_CASHOUT_OPEN'
          ? t('errors.open')
          : key === 'WALLET_CASHOUT_TOO_SMALL'
            ? t('errors.tooSmall', { min: money(minMinor) })
            : key === 'WALLET_CASHOUT_OVER_BALANCE'
              ? t('errors.overBalance', { balance: money(balanceMinor) })
              : key === 'BUYER_BLOCKED'
                ? t('errors.buyerBlocked')
                : res.status === 429
                  ? t('errors.rateLimited')
                  : res.status >= 500
                    ? t('errors.server')
                    : t('errors.generic'),
      );
    } catch {
      setError(offlineNow() ? t('errors.offline') : t('errors.server'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (balanceMinor < minMinor) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="cashout-too-low">
        {t('belowMin', { min: money(minMinor) })}
      </p>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3" aria-label={t('title')}>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('howMuch')}</legend>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="radio"
            name="cashout-mode"
            value="all"
            checked={mode === 'all'}
            onChange={() => {
              setMode('all');
              setFieldError(null);
            }}
            className="h-4 w-4 focus-visible:ring-1 focus-visible:ring-ring"
          />
          {t('all', { balance: money(balanceMinor) })}
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="radio"
            name="cashout-mode"
            value="part"
            checked={mode === 'part'}
            onChange={() => setMode('part')}
            className="h-4 w-4 focus-visible:ring-1 focus-visible:ring-ring"
          />
          {t('part')}
        </label>
      </fieldset>
      {mode === 'part' ? (
        <Field
          label={t('amount')}
          htmlFor={amountId}
          hint={t('amountHint', { min: money(minMinor), balance: money(balanceMinor) })}
          error={fieldError ?? undefined}
        >
          <Input
            id={amountId}
            inputMode="decimal"
            autoComplete="off"
            maxLength={10}
            value={amount}
            invalid={fieldError !== null}
            onChange={(e) => {
              setAmount(e.target.value);
              setFieldError(null);
            }}
          />
        </Field>
      ) : null}
      <p className="text-caption text-muted-foreground">{t('how')}</p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="min-h-11" loading={busy} disabled={busy}>
        {busy ? t('submitting') : t('submit')}
      </Button>
    </form>
  );
}
