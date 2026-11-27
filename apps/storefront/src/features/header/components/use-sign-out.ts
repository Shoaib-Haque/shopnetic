'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { unsubscribeBrowserPush } from '@shopnetic/http-client';
import { postJson } from '@/features/auth/submit';
import { markSignedOut } from '@/features/auth/session-store';

/** Shared sign-out for the account menu, mobile drawer and account page. */
export function useSignOut(locale: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const signOut = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const pushEndpoint = await unsubscribeBrowserPush();
      await postJson('/api/auth/logout', pushEndpoint ? { pushEndpoint } : {});
    } finally {
      // Cookies are cleared server-side even if the API call failed; never leave the header "signed in".
      markSignedOut();
      setBusy(false);
      router.replace(`/${locale}`);
      router.refresh();
    }
  };
  return { signOut, busy };
}
