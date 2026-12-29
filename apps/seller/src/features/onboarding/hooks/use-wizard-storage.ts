'use client';

import { useCallback } from 'react';
import {
  EMPTY_BUSINESS_ADDRESS,
  type BusinessAddressDraft,
} from '../../business-address/business-address';
import type { ShopPictureValue } from '../../shop/shop-picture-field';

export interface WizardFormData {
  legalName: string;
  type: 'individual' | 'business';
  country: string;
  /** plan/46 INV-D11 */
  businessAddress: BusinessAddressDraft;
  displayName: string;
  slug: string;
  description: string;
  logo: ShopPictureValue;
  banner: ShopPictureValue;
}

export const INITIAL_WIZARD_DATA: WizardFormData = {
  legalName: '',
  type: 'business',
  country: '',
  businessAddress: EMPTY_BUSINESS_ADDRESS,
  displayName: '',
  slug: '',
  description: '',
  logo: { url: null },
  banner: { url: null },
};

export function useWizardStorage(accountId: string) {
  const storageKey = `shopnetic_seller_onboarding_${accountId}`;

  const loadDraft = useCallback((): WizardFormData => {
    if (typeof window === 'undefined') return INITIAL_WIZARD_DATA;
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const draft: Partial<WizardFormData> = JSON.parse(saved);
        return {
          ...INITIAL_WIZARD_DATA,
          ...draft,
          businessAddress: { ...EMPTY_BUSINESS_ADDRESS, ...draft.businessAddress },
        };
      }
    } catch {
      // sessionStorage failure fallback
    }
    return INITIAL_WIZARD_DATA;
  }, [storageKey]);

  const saveDraft = useCallback(
    (data: Partial<WizardFormData>) => {
      if (typeof window === 'undefined') return;
      try {
        const current = loadDraft();
        const merged = { ...current, ...data };
        sessionStorage.setItem(storageKey, JSON.stringify(merged));
      } catch {
        // Ignore quota/access errors
      }
    },
    [storageKey, loadDraft],
  );

  const clearDraft = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      // Ignore
    }
  }, [storageKey]);

  return { loadDraft, saveDraft, clearDraft };
}
