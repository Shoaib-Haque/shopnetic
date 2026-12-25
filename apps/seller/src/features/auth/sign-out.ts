import { unsubscribeBrowserPush } from '@shopnetic/http-client';

/** Ends the session and this browser's push. Throws when the server did not answer well. */
export async function signOutOfPortal(): Promise<void> {
  const pushEndpoint = await unsubscribeBrowserPush();
  const res = await fetch('/api/auth/logout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(pushEndpoint ? { pushEndpoint } : {}),
  });
  if (!res.ok) throw new Error('logout failed');
}
