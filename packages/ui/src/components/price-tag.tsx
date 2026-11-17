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
  sm: { whole: 'text-lg', small: 'text-[0.6rem] leading-none' },
  md: { whole: 'text-2xl', small: 'text-xs leading-none' },
  lg: { whole: 'text-3xl', small: 'text-sm leading-none' },
} as const;

/**
 * One price display (plan/CODING-RULES.md section D3, plan/09 section 5 "PriceTag").
 * Marketplace-style split rendering — small raised currency symbol and
 * fraction around a large whole amount — built from `Intl.NumberFormat`
 * parts so symbol position and separators follow the locale. The full
 * formatted value is exposed once to assistive tech; the split visual is
 * `aria-hidden`.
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

  return (
    <span className={cn('inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5', className)}>
      <span className="sr-only">{full}</span>
      <span aria-hidden="true" className="inline-flex items-start font-semibold text-foreground">
        {parts.map((p, i) => {
          if (p.type === 'currency' || p.type === 'fraction') {
            return (
              <span key={i} className={cn('mt-[0.2em] font-medium', s.small)}>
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
        <span className="text-xs text-muted-foreground">
          {compareAtLabel ? `${compareAtLabel} ` : null}
          <s>{formatter.format(compareAtMinor / factor)}</s>
        </span>
      )}
    </span>
  );
}
