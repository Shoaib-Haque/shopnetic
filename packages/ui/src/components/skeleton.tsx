import type { CSSProperties } from 'react';
import { cn } from '../lib/cn';

export interface SkeletonProps {
  className?: string;
  style?: CSSProperties;
  /**
   * `pulse` (default, admin/seller) or `shimmer` — the storefront's gradient
   * sweep (plan/40 section 4.4). Shimmer is static with reduced motion.
   */
  variant?: 'pulse' | 'shimmer';
}

/** A placeholder block for content that's still loading. */
export function Skeleton({ className, style, variant = 'pulse' }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      data-variant={variant}
      className={cn(
        variant === 'shimmer' ? 'sn-shimmer rounded-md' : 'animate-pulse rounded-md bg-muted',
        className,
      )}
      style={style}
    />
  );
}
