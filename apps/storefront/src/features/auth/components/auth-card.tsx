import type { ReactNode } from 'react';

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
    <main className="mx-auto flex w-full max-w-sm flex-col gap-4 px-3 py-10">
      <div className="flex flex-col gap-5 rounded-lg border bg-background p-6 shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {children}
      </div>
      {footer ? <div className="text-center text-sm text-muted-foreground">{footer}</div> : null}
    </main>
  );
}
