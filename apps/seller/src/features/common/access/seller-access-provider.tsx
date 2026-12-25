'use client';

import { createContext, useCallback, useContext, type ReactNode } from 'react';
import type { SellerAccess } from '@shopnetic/contracts';
import { canOpenArea, sellerCan, type SellerArea, type SellerNeed } from './seller-areas';

const SellerAccessContext = createContext<SellerAccess | undefined>(undefined);

export function SellerAccessProvider({
  access,
  children,
}: {
  access: SellerAccess | undefined;
  children: ReactNode;
}) {
  return <SellerAccessContext.Provider value={access}>{children}</SellerAccessContext.Provider>;
}

/** "Can this person do X?" Outside a provider the answer is yes (the owner). */
export function useSellerCan(): (need: SellerNeed) => boolean {
  const access = useContext(SellerAccessContext);
  return useCallback((need) => sellerCan(access, need), [access]);
}

export function useCanOpenArea(): (area: SellerArea) => boolean {
  const access = useContext(SellerAccessContext);
  return useCallback((area) => canOpenArea(access, area), [access]);
}
