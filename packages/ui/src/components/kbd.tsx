'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface KbdProps {
  children: ReactNode;
  className?: string;
}

/**
 * Kbd key hint primitive (plan/40 section 4.9).
 * Renders small keyboard hint with automatic Mac (⌘) vs Windows/Linux (Ctrl) adaptation after client mount.
 */
export function Kbd({ children, className }: KbdProps) {
  const [mounted, setMounted] = useState(false);
  const [isApple, setIsApple] = useState(true);

  useEffect(() => {
    setMounted(true);
    if (typeof navigator !== 'undefined') {
      const ua = navigator.userAgent.toLowerCase();
      const isMacOrIos = /macintosh|mac os x|iphone|ipad|ipod/.test(ua);
      setIsApple(isMacOrIos);
    }
  }, []);

  let content = children;
  if (mounted && !isApple && typeof children === 'string') {
    content = children.replace(/⌘/g, 'Ctrl ');
  }

  return (
    <kbd
      className={cn(
        'inline-flex items-center rounded border border-border bg-surface-sunken px-1.5 py-0.5 font-mono text-caption text-muted-foreground shadow-sm',
        className,
      )}
    >
      {content}
    </kbd>
  );
}
