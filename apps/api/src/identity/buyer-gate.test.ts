import { describe, expect, it } from 'vitest';
import { Role } from '@shopnetic/auth';
import { hasSellerGrant, isBuyerBlocked, signInRefusal } from './buyer-gate.js';

describe('buyer gate (plan/43 BM-D7, BM-D9)', () => {
  it('blocks buying only when suspended or banned', () => {
    expect(isBuyerBlocked('active')).toBe(false);
    expect(isBuyerBlocked('suspended')).toBe(true);
    expect(isBuyerBlocked('banned')).toBe(true);
    expect(isBuyerBlocked('deletion_scheduled')).toBe(false);
  });

  it('refuses sign-in to a blocked buyer without a seller, with its own code', () => {
    expect(signInRefusal('active', false)).toBeNull();
    expect(signInRefusal('suspended', false)?.code).toBe('ACCOUNT_SUSPENDED');
    expect(signInRefusal('banned', false)?.code).toBe('ACCOUNT_BANNED');
    expect(signInRefusal('banned', false)?.status).toBe(403);
  });

  it('lets a blocked account that owns a seller sign in (seller portal keeps working)', () => {
    expect(signInRefusal('suspended', true)).toBeNull();
    expect(signInRefusal('banned', true)).toBeNull();
  });

  it('knows a seller by its SELLER grant', () => {
    expect(hasSellerGrant([{ role: Role.BUYER }])).toBe(false);
    expect(hasSellerGrant([{ role: Role.BUYER }, { role: Role.SELLER }])).toBe(true);
  });
});
