import type { ElementType, HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface SurfaceProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'aside' | 'header' | 'footer';
  variant?: 'flat' | 'raised' | 'interactive';
  padding?: 'none' | 'sm' | 'md';
  children?: ReactNode;
}

const PADDING_STYLES = {
  none: '',
  sm: 'p-3',
  md: 'p-4 md:p-6',
} as const;

const VARIANT_STYLES = {
  flat: 'bg-surface rounded-card',
  raised: 'bg-surface rounded-card shadow-1',
  interactive:
    'bg-surface rounded-card shadow-1 transition-[box-shadow,transform] duration-fast ease-out-soft pointer-fine:hover:shadow-2 motion-safe:pointer-fine:hover:-translate-y-0.5 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background',
} as const;

/**
 * Surface primitive (plan/40 section 4.1).
 * Content sits on white rounded surfaces over a light grey canvas.
 */
export function Surface({
  as: Component = 'div',
  variant = 'flat',
  padding = 'none',
  className,
  children,
  ...props
}: SurfaceProps) {
  const Comp = Component as ElementType;
  return (
    <Comp className={cn(VARIANT_STYLES[variant], PADDING_STYLES[padding], className)} {...props}>
      {children}
    </Comp>
  );
}
