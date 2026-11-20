'use client';

import { forwardRef, type ButtonHTMLAttributes } from 'react';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '../lib/cn';
import { Spinner } from './spinner';
import { buttonVariants } from './button-variants';

/**
 * Project button wrapper. App code imports THIS, never a raw shadcn/Radix button
 * (plan/CODING-RULES.md section D1). It owns:
 *  - the `'use client'` boundary, so pages/layouts stay Server Components (section C1)
 *  - loading state: spinner + disabled + aria-busy (section E1)
 */
export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** When true: shows a spinner, disables the button, sets aria-busy. */
  loading?: boolean;
  loadingText?: string;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, loading = false, loadingText, disabled, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled ?? loading}
      aria-busy={loading}
      {...props}
    >
      {loading ? (
        <>
          <Spinner />
          {loadingText ?? children}
        </>
      ) : (
        children
      )}
    </button>
  );
});
