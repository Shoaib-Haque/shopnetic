import { Role } from '@shopnetic/auth';
import type { BuyerStatus } from '@shopnetic/db';
import { AppError } from '../common/app-error.js';

/** plan/43 BM-D1: statuses that stop buying. */
const BLOCKED: readonly BuyerStatus[] = ['suspended', 'banned'];

export function isBuyerBlocked(status: BuyerStatus): boolean {
  return BLOCKED.includes(status);
}

/** The account owns a seller when it holds a SELLER grant (made at seller onboarding). */
export function hasSellerGrant(grants: readonly { role: string }[]): boolean {
  return grants.some((g) => g.role === Role.SELLER);
}

/**
 * plan/43 BM-D7, BM-D9: a blocked buyer without a seller cannot sign in at all; with a seller the
 * sign-in works (seller portal) and only buying is refused (`BUYER_BLOCKED`).
 */
export function signInRefusal(status: BuyerStatus, ownsSeller: boolean): AppError | null {
  if (!isBuyerBlocked(status) || ownsSeller) return null;
  return status === 'banned'
    ? new AppError('ACCOUNT_BANNED', 403, { detail: 'this account is closed' })
    : new AppError('ACCOUNT_SUSPENDED', 403, { detail: 'this account is suspended' });
}
