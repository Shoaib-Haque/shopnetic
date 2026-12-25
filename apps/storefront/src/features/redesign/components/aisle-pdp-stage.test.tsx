import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import catalogMessages from '../../../../messages/en/catalog.json';
import commonMessages from '../../../../messages/en/common.json';

const image = (id: string) => ({
  id,
  kind: 'image' as const,
  url: `http://localhost:4000/uploads/${id}.webp`,
  posterUrl: null,
  variants: null,
  blurhash: null,
  altI18n: null,
});
vi.mock('@/features/catalog/pdp/pdp-selection', () => ({
  usePdpSelection: () => ({
    gallery: [image('one'), image('two')],
    locale: 'en',
    product: { slug: 'shoe' },
  }),
}));

import { AislePdpStage } from './aisle-pdp-stage';

afterEach(cleanup);

function mount() {
  render(
    <NextIntlClientProvider locale="en" messages={{ ...catalogMessages, ...commonMessages }}>
      <AislePdpStage title="Shoe" token="style" crumbs={[{ label: 'Home', href: '/en' }]} />
    </NextIntlClientProvider>,
  );
}

describe('AislePdpStage (plan/54 A18)', () => {
  it('opens the full-size viewer, moves one picture per arrow key, and closes with focus back', async () => {
    mount();
    const button = screen.getByRole('button', { name: 'View full size' });
    fireEvent.click(button);
    const viewer = await screen.findByRole('dialog');
    expect(viewer.textContent).toContain('Image 1 of 2');
    fireEvent.keyDown(viewer, { key: 'ArrowRight' });
    expect(viewer.textContent).toContain('Image 2 of 2');
    fireEvent.keyDown(viewer, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('shows the placeholder and no viewer button when the picture is broken', () => {
    mount();
    fireEvent.error(screen.getByAltText('Shoe — image 1 of 2'));
    expect(screen.queryByRole('button', { name: 'View full size' })).toBeNull();
    // The second picture still works.
    fireEvent.click(screen.getByRole('button', { name: 'Show image 2 of 2' }));
    expect(screen.getByRole('button', { name: 'View full size' })).toBeTruthy();
  });
});
