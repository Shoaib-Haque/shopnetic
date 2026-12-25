import { useTranslations } from 'next-intl';
import { cn } from '@shopnetic/ui';

interface AislePriceProps {
  amountMinor: number;
  currency?: string;
  compareAtMinor?: number | null;
  locale?: string;
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

function currencySymbol(currency: string): string {
  switch (currency.toUpperCase()) {
    case 'USD':
      return '$';
    case 'EUR':
      return '€';
    case 'GBP':
      return '£';
    case 'BDT':
      return '৳';
    case 'JPY':
      return '¥';
    default:
      return `${currency.toUpperCase()} `;
  }
}

function formatParts(
  amountMinor: number,
  currency: string,
): { symbol: string; whole: string; cents: string } {
  const safe = Number.isFinite(amountMinor) ? Math.max(0, Math.round(amountMinor)) : 0;
  const isZeroDecimal = currency.toUpperCase() === 'JPY';
  if (isZeroDecimal) {
    return {
      symbol: currencySymbol(currency),
      whole: safe.toLocaleString('en-US'),
      cents: '',
    };
  }
  const whole = Math.floor(safe / 100);
  const cents = String(safe % 100).padStart(2, '0');
  return {
    symbol: currencySymbol(currency),
    whole: whole.toLocaleString('en-US'),
    cents,
  };
}

const SIZE_CLASSES: Record<NonNullable<AislePriceProps['size']>, string> = {
  sm: 'text-[1.6rem]',
  md: 'text-[2.4rem]',
  lg: 'text-[3.2rem]',
  xl: 'text-[clamp(3.2rem,6vw,5.6rem)]',
};

/**
 * Graphic condensed price display with raised superscript cents (plan/54 section 1.3).
 * Uses `tabular-nums` and `opacity: 0.82` for old prices so WCAG AA contrast passes
 * across every aisle colour in both light and dark modes (SR-T9).
 */
export function AislePrice({
  amountMinor,
  currency = 'USD',
  compareAtMinor,
  className,
  size = 'md',
}: AislePriceProps) {
  const t = useTranslations('catalog.redesign.price');
  const { symbol, whole, cents } = formatParts(amountMinor, currency);
  const hasCompare =
    compareAtMinor !== null && compareAtMinor !== undefined && compareAtMinor > amountMinor;
  const oldFormatted = hasCompare
    ? (() => {
        const old = formatParts(compareAtMinor, currency);
        return old.cents ? `${old.symbol}${old.whole}.${old.cents}` : `${old.symbol}${old.whole}`;
      })()
    : null;

  return (
    <span className={cn('inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5', className)}>
      <span className={cn('aisle-price', SIZE_CLASSES[size])}>
        <span className="sr-only">
          {cents ? `${symbol}${whole}.${cents}` : `${symbol}${whole}`}
        </span>
        <span aria-hidden="true">
          {symbol}
          {whole}
          {cents ? <sup>{cents}</sup> : null}
        </span>
      </span>
      {oldFormatted ? (
        <span className="aisle-was">
          <span className="sr-only">{t('was')} </span>
          {oldFormatted}
        </span>
      ) : null}
    </span>
  );
}
