import { cleanup, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '@/app/[locale]/login/page';
import { getCurrentActor } from './current-actor';

vi.mock('./current-actor', () => ({ getCurrentActor: vi.fn() }));
vi.mock('next-intl/server', () => ({ setRequestLocale: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));
vi.mock('./components/login-form', () => ({
  LoginForm: ({ returnTo }: { returnTo: string }) => <p>{returnTo}</p>,
}));

const open = (returnTo?: string | string[]) =>
  LoginPage({
    params: Promise.resolve({ locale: 'en' }),
    searchParams: Promise.resolve(returnTo === undefined ? {} : { returnTo }),
  });

describe('seller login return address', () => {
  beforeEach(cleanup);

  it.each([
    ['/en/orders?tab=new', '/en/orders?tab=new'],
    ['//evil.example', '/en'],
    ['/\\evil.example', '/en'],
    ['https://evil.example', '/en'],
    [undefined, '/en'],
  ])('%s leads to %s, signed in or not', async (raw, to) => {
    vi.mocked(getCurrentActor).mockResolvedValue(null);
    render(await open(raw));
    expect(screen.getByText(to)).toBeTruthy();
    vi.mocked(getCurrentActor).mockResolvedValue({ id: 'a', email: 'a@test', emailVerified: true });
    await expect(open(raw)).rejects.toThrow(`to ${to}`);
  });
});
