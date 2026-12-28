import { cn } from '../lib/cn';

export interface MonogramProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** Hide from assistive tech when a visible caption already names it. */
  decorative?: boolean;
}

const SIZES = {
  sm: 'size-8 text-caption',
  md: 'size-12 text-body',
  lg: 'size-16 text-h2',
} as const;

const TINTS = [
  'bg-primary/10 text-primary border border-primary/20',
  'bg-strip/10 text-strip dark:text-primary border border-strip/20',
  'bg-band text-primary border border-band',
  'bg-surface-sunken text-foreground border border-border',
  'bg-muted text-muted-foreground border border-border',
  'bg-primary/15 text-primary border border-primary/30',
] as const;

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

/**
 * Monogram primitive (plan/40 section 4.8 & D6).
 * Renders 1–2 initials on a deterministic tint derived from brand/category name.
 */
export function Monogram({ name, size = 'md', className, decorative = false }: MonogramProps) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials =
    words.length > 0
      ? words
          .slice(0, 2)
          // By character, not by code unit: `w[0]` cuts an emoji in half.
          .map((w) => Array.from(w)[0]?.toUpperCase() ?? '')
          .join('')
      : '?';

  const tintIndex = hashString(name) % TINTS.length;
  const tint = TINTS[tintIndex] ?? TINTS[0];

  return (
    <span
      className={cn(
        'inline-flex items-center justify-center rounded-card font-semibold select-none',
        SIZES[size],
        tint,
        className,
      )}
      {...(decorative ? { 'aria-hidden': true } : { 'aria-label': name, role: 'img' })}
    >
      {initials}
    </span>
  );
}
