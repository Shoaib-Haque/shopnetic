'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { notePath } from '../nav-history';

/** plan/52 RC-T2: keeps the previous in-site page for the view source. Renders nothing. */
export function NavHistory() {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname) notePath(pathname);
  }, [pathname]);
  return null;
}
