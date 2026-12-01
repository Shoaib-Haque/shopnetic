import { describe, expect, it } from 'vitest';
import authMessages from '../../../messages/en/auth.json';
import { authErrorKey } from './error-copy';

describe('authErrorKey', () => {
  it('suspended and banned buyers get their own sign-in message (plan/43 BM-D9)', () => {
    expect(authErrorKey('ACCOUNT_SUSPENDED')).toBe('errors.accountSuspended');
    expect(authErrorKey('ACCOUNT_BANNED')).toBe('errors.accountBanned');
    expect(authMessages.auth.errors.accountSuspended).toMatch(/suspended/);
    expect(authMessages.auth.errors.accountBanned).toMatch(/closed/);
  });

  it('unknown codes fall back to the generic message', () => {
    expect(authErrorKey('SOMETHING_NEW')).toBe('errors.generic');
    expect(authErrorKey(undefined)).toBe('errors.generic');
  });
});
