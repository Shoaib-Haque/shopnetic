'use client';

import { forwardRef, type InputHTMLAttributes } from 'react';
import { cn } from '../lib/cn';

/**
 * Project text input wrapper (plan/CODING-RULES.md section D1). Owns the `'use client'`
 * boundary and the token-based styling; `invalid` wires `aria-invalid` + the
 * error ring so forms stay consistent.
 */
export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, invalid, 'aria-invalid': ariaInvalid, ...props },
  ref,
) {
  // Either one marks the field, so it never says "wrong" to a screen reader only.
  const isInvalid = invalid ?? (ariaInvalid === true || ariaInvalid === 'true');
  return (
    <input
      ref={ref}
      aria-invalid={invalid ?? ariaInvalid}
      className={cn(
        'flex h-[var(--control-height,2.5rem)] w-full rounded-[var(--control-radius,0.625rem)] border border-input bg-[var(--control-bg,hsl(var(--background)))] px-3 py-2 text-sm',
        'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-[length:var(--control-ring-offset,0px)] focus-visible:ring-offset-background focus-visible:shadow-[0_0_0_4px_hsl(var(--ring)/0.15)]',
        'disabled:cursor-not-allowed disabled:opacity-75 disabled:bg-muted/40',
        isInvalid && 'border-destructive focus-visible:ring-destructive',
        className,
      )}
      {...props}
    />
  );
});
