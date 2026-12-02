import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import authMessages from '../../../../messages/en/auth.json';
import { LoginForm } from './login-form';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('../session-store', () => ({ loadSession: vi.fn() }));
vi.mock('@/features/cart/cart-store', () => ({ cartStore: { refetchSummary: vi.fn() } }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const DUE = '2026-12-09T08:00:00.000Z';
const fetchMock = vi.fn<typeof fetch>();
const bodyOf = (n: number): unknown => JSON.parse(String(fetchMock.mock.calls[n]?.[1]?.body));

beforeEach(() => {
  fetchMock.mockReset();
  replace.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function signIn() {
  render(
    <NextIntlClientProvider locale="en" messages={authMessages} timeZone="UTC">
      <LoginForm locale="en" />
    </NextIntlClientProvider>,
  );
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: '12345678' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  });
}

const scheduled = () =>
  json({ error: { code: 'ACCOUNT_DELETION_SCHEDULED', status: 409, deletionDueAt: DUE } }, 409);

describe('Sign in during the deletion cool-off (plan/43 BM-D4)', () => {
  it('asks first; "keep" signs in with keepAccount', async () => {
    fetchMock.mockResolvedValueOnce(scheduled());
    await signIn();
    expect(await screen.findByText('Keep your account?')).toBeTruthy();
    expect(
      screen.getByText(
        'Your account is set to be deleted on December 9, 2026. Sign in and keep your account?',
      ),
    ).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(json({ data: { user: { id: 'u' } } }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign in and keep my account' }));
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/en'));
    expect(bodyOf(1)).toEqual({
      email: 'ana@example.test',
      password: '12345678',
      keepAccount: true,
    });
    expect(bodyOf(0)).toEqual({ email: 'ana@example.test', password: '12345678' });
  });

  it('"Go back" returns to the form and does not sign in', async () => {
    fetchMock.mockResolvedValueOnce(scheduled());
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: 'Go back' }));
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByText('Keep your account?')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it('a failure on "keep" stays on the question with a message', async () => {
    fetchMock.mockResolvedValueOnce(scheduled());
    await signIn();
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Sign in and keep my account' }));
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Keep your account?')).toBeTruthy();
  });
});
