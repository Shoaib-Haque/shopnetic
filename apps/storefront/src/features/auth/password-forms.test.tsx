import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Toaster } from '@shopnetic/ui';
import authMessages from '../../../messages/en/auth.json';
import { ChangePassword } from '@/features/account/change-password';
import { ForgotPasswordForm } from './components/forgot-password-form';
import { ResetPasswordForm } from './components/reset-password-form';
import { markSignedOut } from './session-store';

const router = { replace: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('./session-store', () => ({
  markSignedOut: vi.fn(),
  useSession: () => ({ status: 'user', user: { id: 'a', email: 'a@test', emailVerified: true } }),
}));

const fetchMock = vi.fn<typeof fetch>();
const answer = (status: number, code?: string) =>
  new Response(status === 204 ? null : JSON.stringify(code ? { error: { code } } : { data: {} }), {
    status,
  });
const show = (ui: ReactElement) =>
  render(
    <NextIntlClientProvider locale="en" messages={authMessages} timeZone="UTC">
      {ui}
      <Toaster />
    </NextIntlClientProvider>,
  );
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('forgot password', () => {
  it('gives the same news for every address, and says when nothing was sent', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('x')).mockResolvedValueOnce(answer(202));
    show(<ForgotPasswordForm />);
    type('Email', 'ana@example.test');
    press('Send the link');
    expect((await screen.findByRole('alert')).textContent).toContain("couldn't reach the server");
    const button = screen.getByRole('button', { name: 'Send the link' });
    act(() => {
      button.click();
      button.click();
    });
    const news = await screen.findByText(/If ana@example.test has a Shopnetic account/);
    expect(document.activeElement).toBe(news);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('reset password', () => {
  const open = (hash = '#token=a-long-enough-token') => {
    window.history.replaceState(null, '', `/en/reset-password${hash}`);
    show(<ResetPasswordForm locale="en" />);
  };

  it('changes the password, signs this browser out and drops the token', async () => {
    fetchMock.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(answer(204));
    open();
    await screen.findByLabelText('New password');
    type('New password', 'long-enough-1');
    type('Repeat the new password', 'long-enough-1');
    press('Save the new password');
    await screen.findByText(/Your password was changed/);
    expect(window.location.hash).toBe('');
    expect(markSignedOut).toHaveBeenCalled();
    for (const [url] of fetchMock.mock.calls) expect(String(url)).not.toContain('token');
  });

  it.each([
    ['PASSWORD_RESET_TOKEN_INVALID', /does not work/],
    ['PASSWORD_RESET_TOKEN_ALREADY_USED', /already used/],
    ['PASSWORD_RESET_TOKEN_EXPIRED', /too old/],
  ])('%s: no form, a way to a new link', async (code, text) => {
    fetchMock.mockResolvedValue(answer(400, code));
    open();
    await screen.findByText(text);
    expect(screen.queryByLabelText('New password')).toBeNull();
    expect(screen.getByRole('link', { name: 'Get a new link' })).toBeTruthy();
  });

  it('a check that failed is not a bad link: try again', async () => {
    fetchMock.mockResolvedValueOnce(answer(500, 'INTERNAL')).mockResolvedValueOnce(answer(200));
    open();
    await screen.findByText(/Something went wrong/);
    press('Try again');
    await screen.findByLabelText('New password');
  });
});

describe('change password', () => {
  const fill = (current: string, next: string) => {
    type('Current password', current);
    type('New password', next);
    type('Repeat the new password', next);
    press('Change password');
  };

  it('shows errors at their field and empties the form after success', async () => {
    fetchMock
      .mockResolvedValueOnce(answer(422, 'INVALID_CREDENTIALS'))
      .mockResolvedValueOnce(answer(204));
    show(<ChangePassword locale="en" />);
    fill('old-password', 'old-password');
    await screen.findByText(/different from the current one/);
    expect(fetchMock).not.toHaveBeenCalled();
    fill('wrong-password', 'new-password');
    await screen.findByText('This is not your current password.');
    fill('old-password', 'new-password');
    await screen.findByText(/Password changed/);
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>('Current password').value).toBe(''),
    );
  });

  it('signed out meanwhile: goes to sign-in', async () => {
    fetchMock.mockResolvedValue(answer(401, 'UNAUTHORIZED'));
    show(<ChangePassword locale="en" />);
    fill('old-password', 'new-password');
    await waitFor(() => expect(markSignedOut).toHaveBeenCalled());
  });
});
