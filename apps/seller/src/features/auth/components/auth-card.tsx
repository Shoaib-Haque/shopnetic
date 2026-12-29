'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/** The card of the sign-in pages: icon, heading, one line of text, then the content. */
export function AuthCard({
  icon: Icon,
  title,
  body,
  focusTitle = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  /** For a card that takes the place of a form: a screen reader starts at the news. */
  focusTitle?: boolean;
  children?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusTitle) heading.current?.focus();
  }, [focusTitle, title]);

  return (
    <div className="mx-auto w-full max-w-md px-4 py-12">
      <div className="space-y-6 rounded-xl border bg-card p-6 shadow-sm sm:p-8">
        <div className="space-y-2 text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Icon className="size-6" aria-hidden />
          </div>
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-2xl font-bold tracking-tight text-foreground outline-none"
          >
            {title}
          </h1>
          <p className="break-words text-sm text-muted-foreground">{body}</p>
        </div>
        {children}
      </div>
    </div>
  );
}
