import { getCurrencyFactor } from '@shopnetic/contracts';
import { cn } from '../lib/cn';

export interface PriceTagProps {
  /** Amount in minor units (cents). */
  amountMinor: number;
  currency: string;
  /** BCP-47 locale for number formatting (e.g. `en-US`). */
  locale?: string;
  /** Original price in minor units — rendered struck through when higher than `amountMinor`. */
  compareAtMinor?: number | null | undefined;
  /** Already-localized prefix for the struck-through price (e.g. "List:"). */
  compareAtLabel?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZES = {
  sm: { whole: 'text-body font-semibold', small: 'text-caption font-medium' },
  md: { whole: 'text-h3 font-semibold', small: 'text-body-sm font-medium' },
  lg: { whole: 'text-h1 font-bold', small: 'text-body font-semibold' },
} as const;

/**
 * One price display (plan/CODING-RULES.md section D3, plan/09 section 5 "PriceTag", plan/40 section 3.1 & 4.10).
 * Split rendering — raised currency symbol and fraction around whole amount,
 * built from `Intl.NumberFormat` parts so symbol position and separators follow the locale.
 * Full formatted value is in `sr-only`; split visual is `aria-hidden`.
 */
export function PriceTag({
  amountMinor,
  currency,
  locale = 'en-US',
  compareAtMinor,
  compareAtLabel,
  size = 'md',
  className,
}: PriceTagProps) {
  const factor = getCurrencyFactor(currency);
  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const value = amountMinor / factor;
  const full = formatter.format(value);
  const parts = formatter.formatToParts(value);
  const s = SIZES[size];

  const showCompare = compareAtMinor != null && compareAtMinor > amountMinor;
  const discountPercent = showCompare
    ? Math.round(((compareAtMinor - amountMinor) / compareAtMinor) * 100)
    : 0;

  return (
    <span className={cn('inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5', className)}>
      <span className="sr-only">{full}</span>
      <span
        aria-hidden="true"
        className="inline-flex items-start font-semibold tabular-nums text-foreground"
      >
        {parts.map((p, i) => {
          if (p.type === 'currency' || p.type === 'fraction') {
            return (
              <span key={i} className={cn('mt-[0.15em] font-medium', s.small)}>
                {p.value}
              </span>
            );
          }
          if (p.type === 'decimal' || p.type === 'literal') return null;
          return (
            <span key={i} className={cn('leading-none tracking-tight', s.whole)}>
              {p.value}
            </span>
          );
        })}
      </span>
      {showCompare && (
        <span className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
          <s>
            {compareAtLabel ? `${compareAtLabel} ` : null}
            {formatter.format(compareAtMinor / factor)}
          </s>
          {discountPercent > 0 && (
            <span className="inline-flex items-center rounded-full bg-success-muted px-1.5 py-0.5 text-caption font-semibold text-success">
              -{discountPercent}%
            </span>
          )}
        </span>
      )}
    </span>
  );
}
