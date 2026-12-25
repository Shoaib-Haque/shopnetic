import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderSeller } from '@/test/render';
import type { InviteProblem } from './invite-state';
import { InviteView } from './invite-view';

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const TOKEN = 'a-long-enough-invite-token';
const preview = {
  shopName: 'Apex Sellers',
  email: 'anna@shop.test',
  role: 'orders' as const,
  expiresAt: '2027-01-01T10:00:00.000Z',
};
const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const view = (over: { problem?: InviteProblem; signedInAs?: string | null } = {}) =>
  renderSeller(
    <InviteView
      locale="en"
      token={TOKEN}
      preview={over.problem && over.problem !== 'wrongAccount' ? null : preview}
      problem={over.problem ?? null}
      signedInAs={over.signedInAs === undefined ? preview.email : over.signedInAs}
      registerUrl="http://localhost:3000/en/register"
    />,
  );
const answer = (status: number, code?: string) =>
  new Response(JSON.stringify(code ? { error: { code } } : { data: { sellerId: 's' } }), {
    status,
  });

describe('InviteView', () => {
  it('signed out: the sign-in form has the invited address; the account link holds no token', () => {
    view({ signedInAs: null });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Join Apex Sellers');
    expect(screen.getByLabelText('Email address')).toHaveValue(preview.email);
    const link = screen.getByRole('link', { name: 'Create an account' });
    expect(link).toHaveAttribute('href', 'http://localhost:3000/en/register');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('accepts once and leaves the link out of the history', async () => {
    fetchMock.mockResolvedValue(answer(200));
    view();
    const button = screen.getByRole('button', { name: 'Accept invite' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/en/dashboard'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/seller/team-invites/accept',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ token: TOKEN }) }),
    );
  });

  it.each([
    ['INVITE_EXPIRED', 'This invite has expired'],
    ['INVITE_INVALID', 'This invite does not work'],
    ['INVITE_ALREADY_ACCEPTED', 'This invite was already used'],
    ['TEAM_INVITE_WRONG_ACCOUNT', 'This invite is for another account'],
    ['TEAM_ACCOUNT_HAS_SHOP', 'This account already has a shop'],
  ])('accept refused with %s', async (code, title) => {
    fetchMock.mockResolvedValue(answer(400, code));
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Accept invite' }));
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('a server error or no connection keeps the button for another try', async () => {
    fetchMock.mockResolvedValueOnce(answer(500, 'INTERNAL'));
    fetchMock.mockRejectedValueOnce(new TypeError('failed'));
    view();
    const button = screen.getByRole('button', { name: 'Accept invite' });
    fireEvent.click(button);
    expect(await screen.findByText(/Something went wrong/)).toBeInTheDocument();
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
  });

  it('wrong account: signs out and stays on the invite', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    view({ problem: 'wrongAccount', signedInAs: 'owner@shop.test' });
    expect(screen.getByText(/signed in as owner@shop.test/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Sign out/ }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(router.push).not.toHaveBeenCalled();
  });

  it('the invite could not be read: try again', () => {
    view({ problem: 'unavailable' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(router.refresh).toHaveBeenCalled();
  });
});
