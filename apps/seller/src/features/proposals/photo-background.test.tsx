import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { MediaBackground, Product } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { PhotoBackground } from './photo-background';

const product = { id: 'p1', slug: 'shoe', title: { en: 'Red shoe' } } as object as Product;
const removed: MediaBackground = {
  state: 'removed',
  originalUrl: 'https://cdn.test/a.jpg',
  cutoutUrl: 'https://cdn.test/a-cutout.webp',
};
const onChanged = vi.fn();
const view = (background: MediaBackground | null, canChange = true) =>
  renderSeller(
    <PhotoBackground
      product={product}
      photo={{ id: 'm1', url: 'x', width: 1, height: 1, background }}
      canChange={canChange}
      onChanged={onChanged}
    />,
  );
const chooseOriginal = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Compare photos' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Use this photo' }));
  return dialog;
};

beforeEach(() => {
  onChanged.mockReset();
  global.fetch = vi.fn();
});
afterEach(cleanup);

describe('photo background of a proposal (plan/54 SR9)', () => {
  it('shows both photos, marks the one in use, and switches', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      new Response(JSON.stringify({ data: { id: 'p1' } }), { status: 200 }),
    );
    view(removed);
    const dialog = chooseOriginal();
    expect(dialog.getByAltText('Without background')).toHaveAttribute('src', removed.cutoutUrl);
    expect(dialog.getByAltText('Your own photo')).toHaveAttribute('src', removed.originalUrl);
    expect(dialog.getByRole('button', { name: 'In use' })).toBeDisabled();
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith({ id: 'p1' }));
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/seller/products/proposed/p1/photos/m1/background',
      expect.objectContaining({ method: 'PUT', body: '{"show":"original"}' }),
    );
  });

  it.each([
    ['offline', () => Promise.reject(new TypeError('Failed to fetch')), /You are offline/],
    ['a server error', async () => new Response('{}', { status: 500 }), /Please try again/],
    ['a decided proposal', async () => new Response('{}', { status: 404 }), /was decided/],
  ])('says what is wrong: %s', async (_name, answer, text) => {
    vi.mocked(global.fetch).mockImplementation(answer);
    view(removed);
    const dialog = chooseOriginal();
    expect(await dialog.findByRole('alert')).toHaveTextContent(text);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('only tells the state while there is nothing to compare, or it is decided', () => {
    view({ ...removed, state: 'waiting', cutoutUrl: null });
    expect(screen.getByRole('status')).toHaveTextContent('Removing the photo background');
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    view(removed, false);
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    view(null);
    expect(screen.queryByTestId('photo-background')).toBeNull();
  });
});
