import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MEDIA_MAX_FILE_SIZE_BYTES, type Product } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { ProposeProductModal } from './propose-product-modal';

const CATEGORY = '11111111-1111-4111-8111-111111111111';
const PRODUCT = '22222222-2222-4222-8222-222222222222';
const SAVED = '33333333-3333-4333-8333-333333333333';

type Answer = { status: number; body?: unknown } | 'offline';
let uploadAnswer: () => Answer | Promise<Answer>;
let calls: { url: string; method: string; body: unknown }[];
let photoPx: { width: number; height: number };

function rejected(): Product {
  return {
    id: PRODUCT,
    categoryId: CATEGORY,
    brandId: null,
    title: { en: 'Old lamp' },
    description: null,
    slug: 'old-lamp',
    status: 'draft',
    basePriceMinor: '2000',
    currency: 'USD',
    spec: {},
    proposedBySellerId: 'seller',
    lastReviewNote: 'Blurry photo',
    taxCode: null,
    photos: [{ id: SAVED, url: 'http://media.test/saved.jpg', width: 1500, height: 1500 }],
    createdAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
  };
}

const photo = (name: string, type = 'image/jpeg'): File => new File(['x'], name, { type });
const choose = (...files: File[]): void => {
  fireEvent.change(screen.getByTestId('proposal-photo-input'), { target: { files } });
};
const tiles = (): HTMLElement[] => screen.queryAllByTestId('proposal-photo');
const sent = (path: string) => calls.filter((c) => c.url.endsWith(path));

beforeEach(() => {
  calls = [];
  photoPx = { width: 1600, height: 1200 };
  uploadAnswer = () => ({ status: 200 });
  let n = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const raw = init?.body;
      const body: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
      calls.push({ url, method: init?.method ?? 'GET', body });
      const json = (data: unknown): Response => Response.json({ data });
      if (url.endsWith('/catalog/categories')) {
        return json([{ id: CATEGORY, name: { en: 'Lamps' }, slug: 'lamps' }]);
      }
      if (url.endsWith('/catalog/brands')) return json([]);
      if (url.endsWith('/photo-upload-url')) {
        n += 1;
        return json({
          uploadUrl: `http://files.test/put-${n}`,
          fileKey: `product/s/${n}.jpg`,
          publicUrl: `http://media.test/${n}.jpg`,
        });
      }
      if (url.startsWith('http://files.test/')) {
        const answer = await uploadAnswer();
        if (answer === 'offline') throw new TypeError('Failed to fetch');
        return Response.json(answer.body ?? {}, { status: answer.status });
      }
      return json(rejected());
    }),
  );
  // jsdom opens no pictures.
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = photoPx.width;
      naturalHeight = photoPx.height;
      onload: (() => void) | null = null;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const openResubmit = () => {
  const onOpenChange = vi.fn();
  const view = renderSeller(
    <ProposeProductModal open onOpenChange={onOpenChange} product={rejected()} />,
  );
  return { ...view, onOpenChange };
};
const submit = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Resubmit for review' }));
};

describe('photos of a proposal (plan/54 SR-T18)', () => {
  it('sends saved and new photos in the order the seller put them', async () => {
    openResubmit();
    expect(tiles()).toHaveLength(1);
    choose(photo('a.jpg'), photo('b.jpg'));
    await waitFor(() => expect(screen.queryByText(/Uploading photo/)).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Move photo 1 later' }));
    submit();
    await waitFor(() => expect(sent(`/proposed/${PRODUCT}`)).toHaveLength(1));
    expect(sent(`/proposed/${PRODUCT}`)[0]?.body).toMatchObject({
      photos: [
        { fileKey: 'product/s/1.jpg', width: 1600, height: 1200 },
        { mediaId: SAVED },
        { fileKey: 'product/s/2.jpg' },
      ],
    });
    // Sent photos belong to the proposal now.
    expect(sent('/photo-upload-discard')).toHaveLength(0);
  });

  it('cannot be sent while a photo is still uploading', async () => {
    let finish: (a: Answer) => void = () => undefined;
    uploadAnswer = () => new Promise<Answer>((resolve) => (finish = resolve));
    openResubmit();
    choose(photo('slow.jpg'));
    expect(await screen.findByText('Uploading photo 2…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resubmit for review' })).toBeDisabled();
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    await act(async () => finish({ status: 200 }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Resubmit for review' })).toBeEnabled(),
    );
  });

  it('needs a photo and a price, because the product cannot go live without them (Q36)', async () => {
    openResubmit();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    submit();
    expect(await screen.findByText(/Add at least one photo/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Your price'), { target: { value: '' } });
    submit();
    expect(await screen.findByText(/Enter the price you want/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Your price'), { target: { value: '9999999' } });
    submit();
    expect(await screen.findByText('The price is too high.')).toBeInTheDocument();
    expect(sent(`/proposed/${PRODUCT}`)).toHaveLength(0);
  });

  it('warns about a small photo but lets it through', async () => {
    photoPx = { width: 1400, height: 600 };
    openResubmit();
    choose(photo('small.jpg'));
    expect(await screen.findByTestId('small-photo')).toHaveTextContent('1400 × 600 px is small');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Resubmit for review' })).toBeEnabled(),
    );
  });

  it('refuses a wrong type, a too large file and too many photos, by name', () => {
    openResubmit();
    choose(photo('notes.pdf', 'application/pdf'));
    expect(screen.getByRole('alert')).toHaveTextContent('“notes.pdf” was not added');
    const big = photo('big.jpg');
    Object.defineProperty(big, 'size', { value: MEDIA_MAX_FILE_SIZE_BYTES + 1 });
    choose(big);
    expect(screen.getByRole('alert')).toHaveTextContent('up to 50 MB');
    expect(tiles()).toHaveLength(1);
    choose(...Array.from({ length: 9 }, (_, i) => photo(`${i}.jpg`)));
    expect(tiles()).toHaveLength(8);
    expect(screen.getByRole('alert')).toHaveTextContent('up to 8 photos');
    expect(screen.getByRole('button', { name: '8 of 8 photos added' })).toBeDisabled();
  });

  it.each([
    ['offline', 'offline' as const, 'You seem to be offline', true],
    ['a server error', { status: 500 }, 'could not be uploaded', true],
    [
      'a file that is no photo',
      { status: 415, body: { error: { code: 'MEDIA_TYPE_INVALID' } } },
      'not a photo we can open',
      false,
    ],
    [
      'a forbidden photo',
      { status: 422, body: { error: { code: 'MEDIA_CONTENT_PROHIBITED' } } },
      'not allowed on Shopnetic',
      false,
    ],
  ])('explains %s and holds the proposal back', async (_, answer, text, canRetry) => {
    uploadAnswer = () => answer;
    openResubmit();
    choose(photo('a.jpg'));
    const tile = await waitFor(() => {
      const last = tiles()[1];
      if (!last) throw new Error('no tile');
      expect(within(last).getByRole('alert')).toHaveTextContent(text);
      return last;
    });
    submit();
    expect(await screen.findByText(/One photo was not uploaded/)).toBeInTheDocument();
    expect(sent(`/proposed/${PRODUCT}`)).toHaveLength(0);

    const again = within(tile).queryByRole('button', { name: 'Try again' });
    expect(Boolean(again)).toBe(canRetry);
    if (!again) return;
    uploadAnswer = () => ({ status: 200 });
    fireEvent.click(again);
    await waitFor(() => expect(within(tile).queryByRole('alert')).toBeNull());
  });

  it('deletes uploads that were taken out or left behind', async () => {
    const { rerender } = openResubmit();
    choose(photo('a.jpg'), photo('b.jpg'));
    await waitFor(() => expect(screen.queryByText(/Uploading photo/)).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo 2' }));
    expect(sent('/photo-upload-discard').map((c) => c.body)).toEqual([
      { fileKey: 'product/s/1.jpg' },
    ]);
    rerender(<ProposeProductModal open={false} onOpenChange={vi.fn()} product={null} />);
    expect(sent('/photo-upload-discard').map((c) => c.body)).toContainEqual({
      fileKey: 'product/s/2.jpg',
    });
  });
});
