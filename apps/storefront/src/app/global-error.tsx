'use client';

/**
 * Last-resort error boundary (renders its own <html>/<body>). No providers or
 * stylesheet here, so inline styles mirror the EmptyState layout and tokens
 * (plan/40 section 5.10); copy matches common.errorTitle / errorBody / retry.
 */
const wrap = {
  minHeight: '100vh',
  margin: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '1rem',
  background: 'hsl(210 33% 98%)',
  color: 'hsl(222 47% 11%)',
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
} as const;
const card = {
  maxWidth: '28rem',
  width: '100%',
  textAlign: 'center',
  background: 'hsl(0 0% 100%)',
  borderRadius: '0.875rem',
  padding: '2rem 1.5rem',
  boxShadow: '0 1px 2px hsl(222 47% 11% / 0.06), 0 1px 3px hsl(222 47% 11% / 0.04)',
} as const;
const title = { fontSize: '1.125rem', fontWeight: 600, margin: '0 0 0.5rem' } as const;
const body = { fontSize: '0.875rem', color: 'hsl(215 16% 47%)', margin: '0 0 1.5rem' } as const;
const action = {
  display: 'inline-flex',
  alignItems: 'center',
  height: '2.75rem',
  padding: '0 1rem',
  borderRadius: '0.625rem',
  border: 0,
  background: 'hsl(199 62% 34%)',
  color: 'hsl(0 0% 100%)',
  fontSize: '0.875rem',
  fontWeight: 500,
  textDecoration: 'none',
  cursor: 'pointer',
} as const;

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body style={wrap}>
        <main role="alert" style={card}>
          <h1 style={title}>Something went wrong</h1>
          <p style={body}>Please try again in a moment.</p>
          <button type="button" onClick={reset} style={action}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
