import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderSeller } from '@/test/render';
import { ChangePasswordForm } from './components/change-password-form';
import { ForgotPasswordForm } from './components/forgot-password-form';
import { LoginForm } from './components/login-form';
import { ResetPasswordForm } from './components/reset-password-form';

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const fetchMock = vi.fn();
const answer = (status: number, code?: string) =>
  new Response(status === 204 ? null : JSON.stringify(code ? { error: { code } } : { data: {} }), {
    status,
  });
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState(null, '', '/en/reset-password');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('the sign-in form leads to the forgot page', () => {
  renderSeller(<LoginForm returnTo="/en" />);
  expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
    'href',
    '/en/forgot-password',
  );
});

describe('ForgotPasswordForm', () => {
  it('checks the address, then never says whether it has an account', async () => {
    renderSeller(<ForgotPasswordForm locale="en" />);
    press('Send the link');
    expect(await screen.findByText('Please enter a valid email address.')).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(answer(202));
    type('Email address', 'anna@shop.test');
    const button = screen.getByRole('button', { name: 'Send the link' });
    act(() => {
      button.click();
      button.click();
    });
    const title = await screen.findByRole('heading', { name: 'Check your email' });
    expect(title).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/If anna@shop.test has a Shopnetic account/)).toBeVisible();
    press('Send again or change address');
    expect(screen.getByLabelText('Email address')).toHaveValue('anna@shop.test');
  });

  it.each([
    [() => fetchMock.mockResolvedValue(answer(429, 'RATE_LIMITED')), /Too many tries/],
    [() => fetchMock.mockResolvedValue(answer(500, 'INTERNAL')), /Something went wrong/],
    [
      () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        fetchMock.mockRejectedValue(new TypeError('x'));
      },
      /You are offline/,
    ],
  ])('says what went wrong (%#)', async (arrange, text) => {
    arrange();
    renderSeller(<ForgotPasswordForm locale="en" />);
    type('Email address', 'anna@shop.test');
    press('Send the link');
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });
});

describe('ResetPasswordForm', () => {
  const open = (hash = '#token=a-long-enough-token') => {
    window.history.replaceState(null, '', `/en/reset-password${hash}`);
    renderSeller(<ResetPasswordForm locale="en" />);
  };

  it('changes the password and takes the token out of the address', async () => {
    fetchMock.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(answer(204));
    open();
    await screen.findByLabelText('New password');
    type('New password', 'long-enough-1');
    type('Repeat the new password', 'long-enough-2');
    press('Save the new password');
    expect(await screen.findByText('The two passwords are not the same.')).toBeVisible();
    type('Repeat the new password', 'long-enough-1');
    press('Save the new password');
    expect(await screen.findByRole('heading', { name: 'Your password was changed' })).toHaveFocus();
    expect(window.location.hash).toBe('');
    for (const [url] of fetchMock.mock.calls) expect(url).not.toContain('token');
    expect(router.refresh).toHaveBeenCalled();
  });

  it.each([
    ['PASSWORD_RESET_TOKEN_INVALID', 'This link does not work'],
    ['PASSWORD_RESET_TOKEN_ALREADY_USED', 'This link was already used'],
    ['PASSWORD_RESET_TOKEN_EXPIRED', 'This link is too old'],
  ])('%s: no form, a way to a new link', async (code, title) => {
    fetchMock.mockResolvedValue(answer(400, code));
    open();
    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    expect(screen.queryByLabelText('New password')).toBeNull();
    expect(screen.getByRole('link', { name: 'Get a new link' })).toBeVisible();
  });

  it('without a token it asks nobody', async () => {
    open('');
    expect(await screen.findByText('This link does not work')).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a check that failed is not a bad link: try again', async () => {
    fetchMock.mockResolvedValueOnce(answer(500, 'INTERNAL')).mockResolvedValueOnce(answer(200));
    open();
    expect(await screen.findByText('We could not check your link')).toBeVisible();
    press('Try again');
    expect(await screen.findByLabelText('New password')).toBeVisible();
  });

  it('another link opened in the same tab is checked too', async () => {
    fetchMock
      .mockResolvedValueOnce(answer(410, 'PASSWORD_RESET_TOKEN_EXPIRED'))
      .mockResolvedValueOnce(answer(200));
    open();
    await screen.findByText('This link is too old');
    window.location.hash = '#token=another-long-token';
    expect(await screen.findByLabelText('New password')).toBeVisible();
  });
});

describe('ChangePasswordForm', () => {
  const fill = (current: string, next: string) => {
    type('Current password', current);
    type('New password', next);
    type('Repeat the new password', next);
    press('Change password');
  };

  it('asks for a different, long enough password', async () => {
    renderSeller(<ChangePasswordForm locale="en" email="anna@shop.test" />);
    fill('old-password', 'old-password');
    expect(await screen.findByText(/different from the current one/)).toBeVisible();
    type('New password', 'short');
    expect(await screen.findByText('Use at least 8 characters.')).toBeVisible();
    type('New password', 'x'.repeat(129));
    expect(await screen.findByText('Use at most 128 characters.')).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a wrong current password shows at its field; success empties the form', async () => {
    fetchMock
      .mockResolvedValueOnce(answer(422, 'INVALID_CREDENTIALS'))
      .mockResolvedValueOnce(answer(204));
    renderSeller(<ChangePasswordForm locale="en" email="anna@shop.test" />);
    fill('wrong-password', 'new-password');
    expect(await screen.findByText('This is not your current password.')).toBeVisible();
    expect(screen.getByLabelText('Current password')).toHaveFocus();
    fill('old-password', 'new-password');
    expect(await screen.findByText(/Password changed/)).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText('Current password')).toHaveValue(''));
  });

  it('signed out meanwhile: a way back to sign in', async () => {
    fetchMock.mockResolvedValue(answer(401, 'UNAUTHENTICATED'));
    renderSeller(<ChangePasswordForm locale="en" email="anna@shop.test" />);
    fill('old-password', 'new-password');
    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/en/login?returnTo=/en/settings/security',
    );
  });
});
