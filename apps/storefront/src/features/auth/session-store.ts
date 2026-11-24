'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { sessionUserSchema, type SessionUser } from '@shopnetic/contracts';
import { z } from 'zod';

export type SessionState =
  | { status: 'loading' }
  | { status: 'anon' }
  | { status: 'user'; user: SessionUser };

const sessionBodySchema = z.object({
  data: z.object({ user: sessionUserSchema.nullable() }).optional(),
});

const LOADING: SessionState = { status: 'loading' };
let state: SessionState = LOADING;
let inFlight: Promise<void> | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function set(next: SessionState) {
  state = next;
  for (const l of listeners) l();
}

/**
 * Read the viewer's session once per page load (the header has several
 * islands that need it). A failed/offline read is treated as signed out —
 * the header never shows an error for this (plan Phase 10).
 */
export function loadSession(force = false): Promise<void> {
  if (inFlight) return inFlight;
  if (loaded && !force) return Promise.resolve();
  inFlight = fetch('/api/auth/session', { headers: { Accept: 'application/json' } })
    .then((r) => r.json())
    .then((body: unknown) => {
      const parsed = sessionBodySchema.safeParse(body);
      const user = parsed.success ? (parsed.data.data?.user ?? null) : null;
      set(user ? { status: 'user', user } : { status: 'anon' });
    })
    .catch(() => set({ status: 'anon' }))
    .finally(() => {
      loaded = true;
      inFlight = null;
    });
  return inFlight;
}

/** After sign-out: flip every subscribed island to signed-out immediately. */
export function markSignedOut(): void {
  loaded = true;
  set({ status: 'anon' });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const getSnapshot = () => state;
// The server never knows the viewer (pages stay cacheable) — always "loading" there.
const getServerSnapshot = (): SessionState => LOADING;

export function useSession(): SessionState {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  useEffect(() => {
    void loadSession();
  }, []);
  return snap;
}

/** Display name for "Hello, {name}": accounts have no name yet (owner decision 2026-11-18), so the email's local part. */
export function displayNameOf(user: SessionUser): string {
  return user.email.split('@')[0] || user.email;
}

/** Test seam. */
export function __resetSessionStoreForTests(): void {
  state = LOADING;
  inFlight = null;
  loaded = false;
  listeners.clear();
}

export function __setSessionForTests(next: SessionState): void {
  loaded = true;
  set(next);
}
