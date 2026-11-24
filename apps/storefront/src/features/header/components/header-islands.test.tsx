import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import common from '../../../../messages/en/common.json';

vi.mock('next/navigation', () => ({
  usePathname: () => '/en/p/classic-cotton-tee',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { CartButton } from './cart-button';
import { AccountMenu } from './account-menu';
import { MobileNav } from './mobile-nav';

const wrap = (ui: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={common}>
      {ui}
    </NextIntlClientProvider>,
  );

describe('CartButton', () => {
  it('before Phase 12: non-interactive "coming soon", no badge', () => {
    const html = wrap(<CartButton />);
    expect(html).toContain('Cart — coming soon');
    expect(html).not.toContain('<a');
  });
  it('wired: link with a polite live count; badge hidden at 0, capped at 99+', () => {
    expect(wrap(<CartButton href="/en/cart" count={0} />)).toContain('Cart, empty');
    const five = wrap(<CartButton href="/en/cart" count={5} />);
    expect(five).toContain('href="/en/cart"');
    expect(five).toContain('aria-live="polite"');
    expect(five).toContain('5 items, Cart');
    expect(wrap(<CartButton href="/en/cart" count={150} />)).toContain('99+ items, Cart');
  });
});

describe('AccountMenu (server render)', () => {
  it('renders the fixed-size loading placeholder — never a signed-in/out guess on the server', () => {
    const html = wrap(<AccountMenu locale="en" />);
    expect(html).toContain('animate-pulse');
    expect(html).not.toContain('Hello, sign in');
  });
});

describe('MobileNav (server render)', () => {
  it('renders only the labelled hamburger trigger until opened', () => {
    const html = wrap(
      <MobileNav
        locale="en"
        categories={[{ slug: 'fashion', name: 'Fashion' }]}
        sellerAppUrl="http://s"
      />,
    );
    expect(html).toContain('aria-label="Open menu"');
    expect(html).not.toContain('Fashion');
  });
});
