'use client';

import { useEffect, useSyncExternalStore } from 'react';
import {
  WISHLIST_MAX_ITEMS,
  localizedTextSchema,
  wishlistEnvelopeSchema,
  wishlistMergeEnvelopeSchema,
} from '@shopnetic/contracts';
import { z } from 'zod';
import { useSession } from '@/features/auth/session-store';
import { resolveAisleColor } from './aisle-palette';

/**
 * One wishlist for every heart, the header count and the wishlist page (plan/54 SR-D11, SR-T12).
 * - Guests: saved on the device.
 * - Signed in: saved on the account; the device keeps a copy marked with its owner, so hearts are
 *   filled at once. Guest items are merged into the account at sign-in, and the copy is removed at
 *   sign-out or when somebody else signs in.
 */
export const WISHLIST_STORAGE_KEY = 'sn-wishlist';

const entrySchema = z.object({
  productId: z.string(),
  slug: z.string().nullable(),
  title: z.string(),
  imageUrl: z.string().nullable(),
  priceMinor: z.number().nullable(),
  priceFrom: z.boolean().default(false),
  currency: z.string(),
  aisle: z.string(),
  departmentName: localizedTextSchema.nullable().optional(),
  imageIsCutout: z.boolean().nullable().optional(),
  inStock: z.boolean(),
  removed: z.boolean().default(false),
  addedAt: z.string(),
});
export type WishlistEntry = z.infer<typeof entrySchema>;
export type NewWishlistEntry = Omit<WishlistEntry, 'addedAt' | 'removed' | 'priceFrom'>;

const storedSchema = z.object({
  /** Account id, `null` for a guest's list. */
  owner: z.string().nullable(),
  items: z.array(entrySchema),
});
type Stored = z.infer<typeof storedSchema>;

export type WishlistStatus = 'loading' | 'guest' | 'ready' | 'error' | 'offline';
export interface WishlistState {
  items: readonly WishlistEntry[];
  status: WishlistStatus;
  /** Guest items left out at sign-in because the account's list is full. */
  overLimit: number;
}
export type WishlistResult = 'saved' | 'removed' | 'full' | 'offline' | 'error';

const INITIAL: WishlistState = { items: [], status: 'loading', overLimit: 0 };
let state: WishlistState = INITIAL;
let owner: string | null = null;
/** `undefined` until the session is known. */
let viewer: string | null | undefined;
let viewerWaiters: (() => void)[] = [];
let syncing: Promise<void> | null = null;
let started = false;
/** Products with a change on its way. */
const changing = new Set<string>();
/** Requests on their way; a read of the list waits for them. */
const sending = new Set<Promise<unknown>>();
const listeners = new Set<() => void>();

function set(patch: Partial<WishlistState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function readStored(): Stored {
  const empty: Stored = { owner: null, items: [] };
  try {
    const raw = window.localStorage.getItem(WISHLIST_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = storedSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : empty;
  } catch {
    return empty;
  }
}

function commit(items: readonly WishlistEntry[], nextOwner: string | null = owner): void {
  owner = nextOwner;
  set({ items });
  try {
    window.localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify({ owner, items }));
  } catch {
    // Storage full or private mode: the list still works until the page is closed.
  }
}

function start(): void {
  if (started) return;
  started = true;
  const stored = readStored();
  owner = stored.owner;
  set({ items: stored.items });
}

/** Another tab changed the list. A list of somebody else than this tab's viewer is left alone. */
function onStorage(e: StorageEvent): void {
  if (e.key !== WISHLIST_STORAGE_KEY && e.key !== null) return;
  const stored = readStored();
  if (stored.owner !== (viewer ?? null) && stored.items.length > 0) return;
  owner = stored.owner;
  set({ items: stored.items });
}

const failure = (): 'offline' | 'error' => (navigator.onLine ? 'error' : 'offline');

async function runSync(id: string): Promise<void> {
  // A heart tapped just before must reach the server first, or the answer would undo it.
  await Promise.allSettled(sending);
  if (viewer !== id) return;
  set({ status: 'loading' });
  try {
    const guestIds =
      owner === null ? state.items.slice(0, WISHLIST_MAX_ITEMS).map((x) => x.productId) : [];
    if (guestIds.length > 0) {
      const res = await fetch('/api/wishlist/merge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ productIds: guestIds }),
      });
      if (viewer !== id) return;
      const merged = wishlistMergeEnvelopeSchema.safeParse(await res.json().catch(() => null));
      if (!res.ok || !merged.success) return set({ status: 'error' });
      set({ overLimit: merged.data.data.overLimit });
      commit(state.items, id);
    }
    const res = await fetch('/api/wishlist', { cache: 'no-store' });
    const parsed = wishlistEnvelopeSchema.safeParse(await res.json().catch(() => null));
    if (viewer !== id) return;
    if (!res.ok || !parsed.success) return set({ status: 'error' });
    commit(
      parsed.data.data.items.map((it) => ({
        productId: it.productId,
        slug: it.slug,
        title: it.title,
        imageUrl: it.imageUrl,
        priceMinor: it.priceMinor,
        priceFrom: it.priceFrom,
        currency: it.currency,
        aisle: resolveAisleColor({
          colorToken: it.departmentColorToken,
          categoryPath: it.categoryPath,
        }),
        departmentName: it.departmentName ?? null,
        imageIsCutout: it.imageIsCutout ?? null,
        inStock: it.inStock,
        removed: it.removed,
        addedAt: it.createdAt,
      })),
      id,
    );
    set({ status: 'ready' });
  } catch {
    if (viewer === id) set({ status: failure() });
  }
}

/** Reads the account's list again (page opened, "Try again"). Nothing to do for a guest. */
export function refreshWishlist(): Promise<void> {
  if (!viewer) return Promise.resolve();
  if (syncing) return syncing;
  const run = runSync(viewer).finally(() => {
    if (syncing === run) syncing = null;
  });
  syncing = run;
  return run;
}

/** Tells the store who is looking: an account id, or `null` for a guest. */
export function setWishlistViewer(id: string | null): void {
  start();
  if (viewer === id) return;
  viewer = id;
  syncing = null;
  if (owner !== null && owner !== id) commit([], null);
  if (id === null) set({ status: 'guest', overLimit: 0 });
  else void refreshWishlist();
  for (const done of viewerWaiters) done();
  viewerWaiters = [];
}

/** Until the session is known and the account's list is read. */
async function settled(): Promise<void> {
  if (viewer === undefined) await new Promise<void>((done) => viewerWaiters.push(done));
  if (syncing) await syncing;
}

type SendFailure = 'full' | 'offline' | 'error';

/** `null`: done. */
async function send(
  method: 'POST' | 'DELETE',
  url: string,
  body?: unknown,
): Promise<SendFailure | null> {
  let request: Promise<Response> | undefined;
  try {
    request = fetch(url, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    sending.add(request);
    const res = await request;
    if (res.ok) return null;
    return res.status === 422 ? 'full' : 'error';
  } catch {
    return failure();
  } finally {
    if (request) sending.delete(request);
  }
}

async function change(entry: NewWishlistEntry): Promise<WishlistResult> {
  if (viewer === undefined || syncing) await settled();
  const id = entry.productId;
  const index = state.items.findIndex((x) => x.productId === id);
  const saved = state.items[index];
  const without = () => state.items.filter((x) => x.productId !== id);
  if (saved) {
    commit(without());
    const failed = viewer
      ? await send('DELETE', `/api/wishlist?productId=${encodeURIComponent(id)}`)
      : null;
    if (!failed) return 'removed';
    const items = without();
    items.splice(index, 0, saved);
    commit(items);
    return failed === 'full' ? 'error' : failed;
  }
  if (state.items.length >= WISHLIST_MAX_ITEMS) return 'full';
  const added = { ...entry, priceFrom: false, removed: false, addedAt: new Date().toISOString() };
  commit([added, ...state.items]);
  const failed = viewer ? await send('POST', '/api/wishlist', { productId: id }) : null;
  if (!failed) return 'saved';
  commit(without());
  return failed;
}

/** Saves or removes one product. `null`: a change of the same product is still on its way. */
export async function toggleWishlist(entry: NewWishlistEntry): Promise<WishlistResult | null> {
  if (changing.has(entry.productId)) return null;
  changing.add(entry.productId);
  try {
    return await change(entry);
  } finally {
    changing.delete(entry.productId);
  }
}

/** Empties the list; `false` when the server did not (the items come back). */
export async function clearWishlist(): Promise<boolean> {
  if (viewer === undefined || syncing) await settled();
  const before = state.items;
  commit([]);
  if (!viewer || !(await send('DELETE', '/api/wishlist/all'))) {
    set({ overLimit: 0 });
    return true;
  }
  commit(before);
  return false;
}

function subscribe(l: () => void): () => void {
  start();
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}

export function useWishlist(): WishlistState {
  const session = useSession();
  const snap = useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL,
  );
  useEffect(() => {
    if (session.status === 'user') setWishlistViewer(session.user.id);
    else if (session.status === 'anon') setWishlistViewer(null);
  }, [session]);
  return snap;
}

/** Test seam. */
export function __resetWishlistForTests(): void {
  state = INITIAL;
  owner = null;
  viewer = undefined;
  viewerWaiters = [];
  syncing = null;
  started = false;
  changing.clear();
  sending.clear();
}
