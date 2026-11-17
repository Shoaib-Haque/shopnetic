import type { ReactNode } from 'react';
import { cn } from '@shopnetic/ui';

/**
 * Page-width container (plan/09 section 6 — layout primitives, not ad-hoc widths).
 * The public layout no longer constrains width, so full-bleed bands (home hero,
 * header, footer) can span the viewport; content sections opt in here.
 */
export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('mx-auto w-full max-w-screen-2xl px-3 sm:px-4', className)}>{children}</div>
  );
}
