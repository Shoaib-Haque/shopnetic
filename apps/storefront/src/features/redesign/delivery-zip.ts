'use client';

import { useEffect, useState } from 'react';
import { addressListResponseSchema } from '@shopnetic/contracts';
import { useSession } from '@/features/auth/session-store';

export const ZIP_COOKIE = 'sn_zip';
export const ZIP_EVENT = 'sn-zip-change';

export function readStoredZip(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)sn_zip=([^;]+)/);
  if (match && match[1]) return decodeURIComponent(match[1]);
  try {
    return window.localStorage.getItem(ZIP_COOKIE) ?? '';
  } catch {
    return '';
  }
}

export function saveZip(zip: string): void {
  if (typeof document === 'undefined') return;
  const clean = zip.trim().slice(0, 12);
  document.cookie = `${ZIP_COOKIE}=${encodeURIComponent(clean)}; path=/; max-age=${60 * 60 * 24 * 90}; samesite=lax`;
  try {
    window.localStorage.setItem(ZIP_COOKIE, clean);
  } catch {
    // Ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(ZIP_EVENT, { detail: { zip: clean } }));
}

/** The header, the product page and the cart ask at the same time; an address changes rarely. */
const ADDRESS_MAX_AGE_MS = 60_000;
let cached: { owner: string; at: number; zip: Promise<string> } | null = null;

async function fetchAddressZip(): Promise<string> {
  try {
    const res = await fetch('/api/addresses');
    const parsed = addressListResponseSchema.safeParse(await res.json());
    if (!res.ok || !parsed.success) return '';
    return parsed.data.data.find((address) => address.isDefault)?.postalCode ?? '';
  } catch {
    return '';
  }
}

function addressZip(owner: string): Promise<string> {
  if (!cached || cached.owner !== owner || Date.now() - cached.at > ADDRESS_MAX_AGE_MS) {
    cached = { owner, at: Date.now(), zip: fetchAddressZip() };
  }
  return cached.zip;
}

export interface DeliveryZip {
  /** Empty when unknown, and until the account is known. */
  zip: string;
  /** From the default address of the account: it wins over the ZIP on the device. */
  fromAddress: boolean;
}

const UNKNOWN: DeliveryZip = { zip: '', fromAddress: false };

/**
 * Where to deliver (plan/54 SR-D13, SR-T19): the default address of a signed-in buyer, else the ZIP
 * code saved on this device. The address never goes into the cookie.
 */
export function useDeliveryZip(): DeliveryZip {
  const session = useSession();
  const owner = session.status === 'user' ? session.user.id : null;
  const [state, setState] = useState<DeliveryZip>(UNKNOWN);

  useEffect(() => {
    if (session.status === 'loading') return;
    let active = true;
    let fromAddress = '';
    const show = () => {
      if (!active) return;
      setState(
        fromAddress
          ? { zip: fromAddress, fromAddress: true }
          : { zip: readStoredZip(), fromAddress: false },
      );
    };
    if (owner === null) {
      show();
    } else {
      void addressZip(owner).then((zip) => {
        fromAddress = zip;
        show();
      });
    }
    window.addEventListener(ZIP_EVENT, show);
    return () => {
      active = false;
      window.removeEventListener(ZIP_EVENT, show);
    };
  }, [session.status, owner]);

  return state;
}

/** Test seam. */
export function __resetDeliveryZipForTests(): void {
  cached = null;
}
