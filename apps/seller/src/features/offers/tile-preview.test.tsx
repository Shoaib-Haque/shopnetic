import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { renderSeller } from '@/test/render';
import type { CatalogCategoryOption } from './api';
import { readPhotoIsCutout } from './photo-background';
import { TilePreview } from './tile-preview';

vi.mock('./photo-background', () => ({ readPhotoIsCutout: vi.fn() }));

const categories = new Map<string, CatalogCategoryOption>(
  [
    { id: 'root', name: { en: 'Fashion' }, slug: 'fashion', parentId: null },
    { id: 'leaf', name: { en: 'Shirts' }, slug: 'shirts', parentId: 'root' },
    { id: 'green', name: { en: 'Garden' }, slug: 'garden', parentId: null, colorToken: 'sport' },
  ].map((c) => [c.id, c]),
);
const view = (patch: Partial<Parameters<typeof TilePreview>[0]> = {}) => (
  <TilePreview
    photoUrl="blob:one"
    title="Linen shirt"
    price="24.5"
    currency="USD"
    categoryId="leaf"
    categories={categories}
    {...patch}
  />
);
const colorOf = (testId: string): string =>
  screen.getByTestId(testId).querySelector('div')?.style.backgroundColor ?? '';

beforeEach(() => {
  vi.mocked(readPhotoIsCutout).mockReset().mockResolvedValue(true);
});
afterEach(cleanup);

describe('tile preview (plan/54 SR-P12)', () => {
  it('shows both looks with the department, title and price, and marks the one the photo gets', async () => {
    renderSeller(view());
    expect(screen.getAllByText('Linen shirt')).toHaveLength(2);
    expect(screen.getAllByText('Fashion')).toHaveLength(2);
    expect(screen.getAllByText('$24.50')).toHaveLength(2);
    expect(colorOf('tile-cutout')).toBe('rgb(248, 181, 203)');
    await waitFor(() => expect(screen.getByText('Your photo:')).toBeTruthy());
    expect(screen.getByTestId('tile-cutout').textContent).toContain('Your photo:');
    expect(screen.getByTestId('tile-photo').textContent).not.toContain('Your photo:');
  });

  it('marks the other look for a photo with its own background', async () => {
    vi.mocked(readPhotoIsCutout).mockResolvedValue(false);
    renderSeller(view());
    await waitFor(() =>
      expect(screen.getByTestId('tile-photo').textContent).toContain('Your photo:'),
    );
  });

  it('says so when the photo cannot be read, and marks nothing', async () => {
    vi.mocked(readPhotoIsCutout).mockResolvedValue(null);
    renderSeller(view());
    await waitFor(() => expect(screen.getByText(/could not tell/)).toBeTruthy());
    expect(screen.queryByText('Your photo:')).toBeNull();
  });

  it('takes the colour staff chose, and works before anything is filled in', () => {
    const { unmount } = renderSeller(view({ categoryId: 'green' }));
    expect(colorOf('tile-photo')).toBe('rgb(255, 145, 102)');
    unmount();
    renderSeller(view({ categoryId: '', title: ' ', price: 'abc' }));
    expect(screen.getAllByText('Product title')).toHaveLength(2);
    expect(screen.queryByText(/NaN/)).toBeNull();
  });

  it('forgets the answer of the photo before', async () => {
    let answer: (v: boolean) => void = () => undefined;
    vi.mocked(readPhotoIsCutout).mockImplementation((url) =>
      url === 'blob:one' ? Promise.resolve(true) : new Promise((r) => (answer = r)),
    );
    const { rerender } = renderSeller(view());
    await waitFor(() => expect(screen.getByText('Your photo:')).toBeTruthy());
    rerender(view({ photoUrl: 'blob:two' }));
    expect(screen.queryByText('Your photo:')).toBeNull();
    answer(false);
    await waitFor(() =>
      expect(screen.getByTestId('tile-photo').textContent).toContain('Your photo:'),
    );
  });
});
