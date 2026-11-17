import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { serverEnv } from '@/config/server-env';
import '@shopnetic/ui/tokens.css';
import '@/styles/globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(serverEnv.NEXT_PUBLIC_SITE_URL),
};

/**
 * Root layout. `<html>`/`<body>` live in `[locale]/layout.tsx` so `lang` can be
 * set from the route locale (plan/24 section 8). This file only passes children through.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
