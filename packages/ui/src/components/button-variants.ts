import { cva } from 'class-variance-authority';

/**
 * Button class recipe, kept out of `button.tsx` (a `'use client'` module) so
 * Server Components can style a link as a button — e.g. `EmptyState`'s action
 * link. Calling a client module's export from the server throws.
 */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--button-radius,var(--control-radius,0.625rem))] text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-[0_0_0_4px_hsl(var(--ring)/0.15)] disabled:pointer-events-none disabled:opacity-50 motion-safe:active:scale-[var(--control-active-scale,1)] duration-fast ease-out-soft',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
        outline: 'border border-input bg-background hover:bg-muted',
        ghost: 'hover:bg-muted',
        destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
      },
      size: {
        sm: 'h-[var(--control-height-sm,2rem)] px-3',
        md: 'h-[var(--control-height,2.5rem)] px-4',
        lg: 'h-11 px-6',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);
