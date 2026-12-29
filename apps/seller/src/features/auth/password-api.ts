import { z } from 'zod';
import { postJson } from '@shopnetic/http-client';

const errorSchema = z.object({ error: z.object({ code: z.string() }) });

const LINK_PROBLEMS = ['linkInvalid', 'linkUsed', 'linkExpired'] as const;
export type LinkProblem = (typeof LINK_PROBLEMS)[number];

/** Keys under `auth.password.errors`. */
export type PasswordProblem =
  | LinkProblem
  | 'offline'
  | 'server'
  | 'rateLimited'
  | 'signedOut'
  | 'wrongCurrent'
  | 'breached'
  | 'check';

const BY_CODE: Partial<Record<string, PasswordProblem>> = {
  RATE_LIMITED: 'rateLimited',
  UNAUTHENTICATED: 'signedOut',
  INVALID_CREDENTIALS: 'wrongCurrent',
  PASSWORD_BREACHED: 'breached',
  VALIDATION_ERROR: 'check',
  PASSWORD_RESET_TOKEN_INVALID: 'linkInvalid',
  PASSWORD_RESET_TOKEN_ALREADY_USED: 'linkUsed',
  PASSWORD_RESET_TOKEN_EXPIRED: 'linkExpired',
};

export function isLinkProblem(problem: PasswordProblem): problem is LinkProblem {
  return LINK_PROBLEMS.some((p) => p === problem);
}

/** `null`: done. */
async function send(path: string, data: unknown): Promise<PasswordProblem | null> {
  const res = await postJson(`/api/auth/${path}`, data);
  if (res.ok) return null;
  if (res.status === 0) return navigator.onLine ? 'server' : 'offline';
  const parsed = errorSchema.safeParse(res.body);
  return (parsed.success ? BY_CODE[parsed.data.error.code] : undefined) ?? 'server';
}

export const requestResetLink = (email: string) => send('forgot-password', { email });
export const checkResetLink = (token: string) => send('reset-password/check', { token });
export const resetPassword = (token: string, newPassword: string) =>
  send('reset-password', { token, newPassword });
export const changePassword = (currentPassword: string, newPassword: string) =>
  send('change-password', { currentPassword, newPassword });
