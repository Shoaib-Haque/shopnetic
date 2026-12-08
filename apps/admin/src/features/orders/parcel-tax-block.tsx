'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { AdminOrderParcel } from '@shopnetic/contracts';
import { StatusBadge } from '@shopnetic/ui';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { copyToClipboard } from '@/lib/clipboard';

/** An id with a copy button; "Copied" for 2 s. */
function CopyableId({ value, label }: { value: string; label: string }) {
  const t = useTranslations('orders.parcelTax');
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1">
      <code className="min-w-0 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
        {value}
      </code>
      <button
        type="button"
        aria-label={t('copyNamed', { what: label })}
        onClick={() =>
          void copyToClipboard(value).then((ok) => {
            if (!ok) return;
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          })
        }
        className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded px-1.5 text-xs hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {copied ? (
          <Check className="size-3" aria-hidden />
        ) : (
          <Copy className="size-3" aria-hidden />
        )}
        {copied ? t('copied') : t('copy')}
      </button>
    </span>
  );
}

/**
 * plan/33 TX-T19: the parcel's Stripe Tax facts for staff. Items and shipping tax, the tax code of
 * each line, "Tax exempt" when the buyer was, the calculation id and the tax transactions in Stripe.
 */
export function ParcelTaxBlock({
  parcel: p,
  money,
}: {
  parcel: AdminOrderParcel;
  money: (minor: number) => string;
}) {
  const t = useTranslations('orders.parcelTax');
  const tax = p.tax;
  if (!tax) return null;
  const itemsTax = p.taxMinor - tax.shippingTaxMinor;
  return (
    <section
      aria-label={t('title')}
      data-testid="parcel-tax"
      className="space-y-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-foreground">{t('title')}</span>
        <span className="tabular-nums text-foreground">{money(p.taxMinor)}</span>
        {tax.exempt ? <StatusBadge tone="neutral">{t('exempt')}</StatusBadge> : null}
      </div>
      <p className="text-muted-foreground">
        {t('split', { items: money(itemsTax), shipping: money(tax.shippingTaxMinor) })}
      </p>
      <ul className="space-y-0.5 text-muted-foreground">
        {p.lines.map((l) => (
          <li key={l.id} className="flex flex-wrap justify-between gap-x-2">
            <span className="min-w-0 break-words">{l.title}</span>
            <span className="tabular-nums">
              {l.taxCode ?? t('noCode')} · {money(l.taxMinor)}
            </span>
          </li>
        ))}
      </ul>
      {tax.calculationRef ? (
        <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <span>{t('calculation')}</span>
          <CopyableId value={tax.calculationRef} label={t('calculation')} />
        </p>
      ) : null}
      {tax.transactions.length === 0 ? (
        <p className="text-muted-foreground">
          {/* Cancelling is only possible before pickup, so a cancelled parcel is never paid. */}
          {t(p.status === 'cancelled' ? 'nothingToRecord' : 'notRecorded')}
        </p>
      ) : (
        <ul className="space-y-1">
          {tax.transactions.map((tr) => (
            <li key={tr.stripeRef} className="flex flex-wrap items-center gap-1.5">
              <span className="text-foreground">
                {t(tr.kind === 'sale' ? 'sale' : 'reversal', { amount: money(tr.amountTaxMinor) })}
              </span>
              <CopyableId
                value={tr.stripeRef}
                label={t(tr.kind === 'sale' ? 'saleId' : 'reversalId')}
              />
              {tr.dashboardUrl ? (
                <a
                  href={tr.dashboardUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-8 items-center gap-1 rounded px-1.5 text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <ExternalLink className="size-3" aria-hidden />
                  {t('openStripe')}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
