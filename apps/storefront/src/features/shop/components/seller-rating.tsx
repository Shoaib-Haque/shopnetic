import { Star } from 'lucide-react';
import { hasSellerRating } from '@shopnetic/contracts';
import { cn } from '@shopnetic/ui';

/** "4.6" in the page locale: one decimal, like the review summary. */
export function formatSellerRatingAvg(avg: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(avg);
}

interface SellerRatingProps {
  count: number;
  /** Visible average, already formatted ("4.6"). */
  avgText: string;
  /** Optional visible count after the star ("(128 ratings)"). */
  countText?: string;
  /** Whole rating for screen readers ("Seller rating 4.6 out of 5 from 128 ratings"). */
  label: string;
  /** Shown instead under `SELLER_RATING_MIN_COUNT` ratings. */
  newSellerText: string;
  className?: string;
}

/**
 * Seller rating line (plan/43 BM-D6) for the shop header and the PDP "Sold by" row.
 * No hooks, so server and client components can both use it with their own translations.
 */
export function SellerRating({
  count,
  avgText,
  countText,
  label,
  newSellerText,
  className,
}: SellerRatingProps) {
  if (!hasSellerRating(count)) {
    return <span className={cn('text-muted-foreground', className)}>{newSellerText}</span>;
  }
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="font-medium text-foreground">
        {avgText}
      </span>
      <Star className="size-3.5 fill-current text-warning" aria-hidden="true" />
      {countText && <span aria-hidden="true">{countText}</span>}
    </span>
  );
}
