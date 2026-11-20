import type { ReactNode } from 'react';
import { Surface } from '@shopnetic/ui';

/**
 * Centered single-column card for sign-in / register / verify pages — the
 * familiar marketplace "account box" layout, so the forms don't float
 * left-aligned on a full-width page.
 */
export function AuthCard({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    // Centred raised surface, max 28rem, on the page canvas (plan/40 section 5.9).
    <main className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 py-10 md:py-16">
      <Surface variant="raised" className="flex flex-col gap-5 p-6 md:p-8">
        <h1 className="text-h2 text-foreground">{title}</h1>
        {children}
      </Surface>
      {footer ? (
        <div className="text-center text-body-sm text-muted-foreground">{footer}</div>
      ) : null}
    </main>
  );
}
