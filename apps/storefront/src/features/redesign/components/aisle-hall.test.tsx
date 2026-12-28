import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import catalogMessages from '../../../../messages/en/catalog.json';
import { AisleHall, type AisleHallPanel } from './aisle-hall';

afterEach(cleanup);

const panel = (patch: Partial<AisleHallPanel>): AisleHallPanel => ({
  key: 'k',
  token: 'sport',
  name: 'Winter sale',
  headline: 'Winter sale',
  href: '/en/campaigns/winter',
  ctaLabel: 'Shop the event',
  heroProduct: null,
  secondaryImages: [],
  ...patch,
});
const mount = (isPhoto: boolean): HTMLImageElement | null => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={catalogMessages}>
      <AisleHall
        locale="en"
        panels={[
          panel({ campaignPicture: { url: 'http://x/tent.png', isPhoto } }),
          panel({
            key: 'b',
            name: 'Fashion',
            headline: 'Shoes',
            ctaLabel: 'Shop fashion',
            href: '/en/c/fashion',
          }),
        ]}
      />
    </NextIntlClientProvider>,
  );
  return container.querySelector('img');
};

describe('campaign panel in the hall (plan/54 SR-T10)', () => {
  it('is the first, open panel, with a link to the event and an early picture', () => {
    const img = mount(false);
    const [first, second] = screen.getAllByRole('button');
    expect(first?.getAttribute('aria-expanded')).toBe('true');
    expect(second?.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('link', { name: 'Shop the event' }).getAttribute('href')).toBe(
      '/en/campaigns/winter',
    );
    expect(img?.getAttribute('loading')).toBe('eager');
    expect(img?.className).toContain('p1');
  });

  it('lets a photo fill its side instead of standing on the colour', () => {
    expect(mount(true)?.className).toContain('cover');
  });
});
