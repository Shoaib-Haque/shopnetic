import { Star } from 'lucide-react';
import { cn } from '../lib/cn';

export interface RatingStarsProps {
  /** Average rating, 0–5. */
  value: number;
  /** Number of ratings — shown after the stars when provided. */
  count?: number | undefined;
  /** Already-localized accessible label, e.g. "4.5 out of 5 stars". */
  label: string;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * One rating display (plan/CODING-RULES.md section D3, plan/09 section 5 "RatingStars").
 * Five outline stars with a filled overlay clipped to the exact average, so
 * fractional ratings (4.3) read accurately. Colour is never the only signal
 * (section G6) — the numeric label is exposed to assistive tech.
 */
export function RatingStars({ value, count, label, size = 'sm', className }: RatingStarsProps) {
  const clamped = Math.max(0, Math.min(5, value));
  const icon = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';

  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <span className="relative inline-flex" role="img" aria-label={label}>
        <span className="flex text-muted-foreground/40">
          {Array.from({ length: 5 }, (_, i) => (
            <Star key={i} className={icon} aria-hidden="true" />
          ))}
        </span>
        <span
          className="absolute inset-y-0 left-0 flex overflow-hidden text-warning"
          style={{ width: `${(clamped / 5) * 100}%` }}
          aria-hidden="true"
        >
          {Array.from({ length: 5 }, (_, i) => (
            <Star key={i} className={cn(icon, 'shrink-0 fill-current')} />
          ))}
        </span>
      </span>
      {count != null && (
        <span className="text-xs text-primary" aria-hidden="true">
          {count.toLocaleString()}
        </span>
      )}
    </span>
  );
}
