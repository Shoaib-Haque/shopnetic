'use client';

import { forwardRef, useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '../lib/cn';

/**
 * Password field with a show/hide toggle (plan/CODING-RULES.md section D1/section D3). The
 * toggle's `aria-label` is passed in already-translated (like `Button`'s
 * `loadingText`) so the shared library stays framework-agnostic.
 */
export interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  invalid?: boolean;
  showLabel?: string;
  hideLabel?: string;
}

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput(
    { className, invalid, showLabel = 'Show password', hideLabel = 'Hide password', ...props },
    ref,
  ) {
    const [visible, setVisible] = useState(false);
    return (
      <div className="relative">
        <input
          ref={ref}
          type={visible ? 'text' : 'password'}
          aria-invalid={invalid ?? undefined}
          className={cn(
            // Same control variables as Input (plan/40 section 4.10): admin/seller
            // keep their 40px / rounded-md defaults, the storefront gets 44px.
            'flex h-[var(--control-height,2.5rem)] w-full rounded-[var(--control-radius,0.625rem)] border border-input bg-[var(--control-bg,hsl(var(--background)))] px-3 py-2 pr-[var(--control-height,2.5rem)] text-sm',
            'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-[length:var(--control-ring-offset,0px)] focus-visible:ring-offset-background focus-visible:shadow-[0_0_0_4px_hsl(var(--ring)/0.15)]',
            'disabled:cursor-not-allowed disabled:opacity-75 disabled:bg-muted/40',
            invalid && 'border-destructive focus-visible:ring-destructive',
            className,
          )}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          aria-label={visible ? hideLabel : showLabel}
          className="absolute inset-y-0 right-0 z-10 flex w-[var(--control-height,2.5rem)] cursor-pointer items-center justify-center rounded-r-[var(--control-radius,0.625rem)] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-[0_0_0_4px_hsl(var(--ring)/0.15)]"
        >
          {visible ? (
            <EyeOff className="size-4" aria-hidden />
          ) : (
            <Eye className="size-4" aria-hidden />
          )}
        </button>
      </div>
    );
  },
);
